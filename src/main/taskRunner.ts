/**
 * taskRunner.ts — 独立的后台任务执行引擎
 *
 * 设计原则：
 * - 任务与对话完全隔离，互不影响
 * - 每个任务有唯一 ID，支持并发（多任务同时跑，各自推进度）
 * - 通过 BrowserWindow.webContents.send 实时推送步骤进度到渲染进程
 * - 任务步骤：plan → 逐步工具调用 → 最终 AI 总结 → 可选生成报告
 */

import { BrowserWindow, app } from "electron";
import { join } from "path";
import * as fs from "fs";
import { v4 as uuidv4 } from "uuid";
import { executeTool, type ToolExecutionOptions } from "./runtime/ToolExecutor";
import { runWithSignal } from "./runtime/async";
import { requestApproval } from "./runtime/toolApprovals";
import { atomicWriteJson, readJsonWithBackup } from "./runtime/persistence";
import { writeAppLog } from "./runtime/logger";
import { getDefaultArtifactDir } from "./tools/policy";
import {
  invokeOpenAICompatibleChat,
  type CompatibleMessage,
  OPENAI_COMPATIBLE_TOOLS,
} from "./openaiCompatible";
import { getAgentProvider, getAgentModel } from "./agent";
import { isRestorePending } from './storage';
import { isShutdownPending } from './runtime/shutdown';
import { getAgentProfile } from './storage';
import { withToolPermissions, filterAllowedTools, describeAllowedTools } from './runtime/toolPermissions';
import { artifactPathFromToolResult, resolveArtifactRequirements, verifyTaskArtifacts, type ArtifactRequirements, type TaskVerification } from './runtime/artifactValidation';

import { resolveTaskStrategy, describeTaskStrategy, collectTaskEvidence, evaluateTaskEvidence, TaskEvidenceError, TaskInputError, type TaskStrategy, type TaskEvidence } from './runtime/taskStrategy';

// ─── 类型 ─────────────────────────────────────────────────────────────────────

export type TaskStatus =
  | "pending"
  | "running"
  | "paused"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled";

export type TaskStep = {
  id: string;
  type: "plan" | "tool_call" | "tool_result" | "thinking" | "output" | "error";
  label: string; // 简短描述，用于 UI 列表
  content: string; // 详细内容
  timestamp: number;
};

export type Task = {
  id: string;
  agentProfileId?: string | null;
  title: string;
  prompt: string;
  status: TaskStatus;
  steps: TaskStep[];
  result: string; // 最终输出（Markdown）
  outputFiles: string[]; // 生成的文件路径
  artifactRequirements?: ArtifactRequirements;
  verification?: TaskVerification;
  strategy?: TaskStrategy;
  evidence?: TaskEvidence[];
  evidenceIssues?: string[];
  inputRequest?: string;
  persistenceError?: string;
  checkpoint?: {
    node: string;
    round: number;
    toolCallCount: number;
    updatedAt: number;
    canResume: boolean;
  };
  createdAt: number;
  updatedAt: number;
};

// ─── 任务持久化 ────────────────────────────────────────────────────────────────

const tasks = new Map<string, Task>();

function getTasksFile(): string {
  const dir = join(app.getPath("userData"), "ai-agent");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return join(dir, "tasks.json");
}

let taskWrites: Promise<void> = Promise.resolve();
let taskWriteRequested = false;
let taskWriteActive = false;
const activeRuns = new Map<string, AbortController>();

function saveTasks(): void {
  if (isRestorePending()) return;
  taskWriteRequested = true;
  if (taskWriteActive) return;
  taskWriteActive = true;
  taskWrites = taskWrites.catch(() => undefined).then(async () => {
    try {
      while (taskWriteRequested) {
        taskWriteRequested = false;
        const data = [...tasks.values()].map(({ persistenceError, ...task }) => task);
        await atomicWriteJson(getTasksFile(), JSON.stringify(data, null, 2));
        for (const task of tasks.values()) {
          if (task.persistenceError) { delete task.persistenceError; pushUpdate(task); }
        }
      }
    } catch (error) {
      const message = `任务保存失败：${error instanceof Error ? error.message : String(error)}`;
      writeAppLog('error', 'tasks', message);
      for (const task of tasks.values()) { task.persistenceError = message; pushUpdate(task); }
      throw error;
    } finally { taskWriteActive = false; }
  });
  // IPC callers keep their normal result; failures also appear on task snapshots.
  void taskWrites.catch(() => undefined);
}

export async function flushTaskWrites(): Promise<void> { await taskWrites; }
export async function retryTaskSave(): Promise<void> { saveTasks(); await flushTaskWrites(); }
export function hasActiveTasks(): boolean { return activeRuns.size > 0; }
export async function stopTasksForQuit(): Promise<void> {
  for (const id of activeRuns.keys()) cancelTask(id);
  while (activeRuns.size > 0) await new Promise(resolve => setTimeout(resolve, 0));
  if (!isRestorePending()) await retryTaskSave();
}

function taskSignal(task: Task): AbortSignal {
  const signal = activeRuns.get(task.id)?.signal;
  if (!signal || task.status === 'cancelled') throw new Error('任务已停止');
  signal.throwIfAborted();
  return signal;
}

async function confirmTaskTool(task: Task, request: Parameters<typeof requestApproval>[0]): Promise<boolean> {
  const signal = taskSignal(task);
  const webContents = getWebContents();
  if (!webContents) throw new Error('没有可用的工具确认窗口');
  task.status = 'waiting_for_approval';
  pushUpdate(task); saveTasks();
  try {
    return await requestApproval(request, { webContents, conversationId: `task:${task.id}`, signal });
  } finally {
    if (task.status === 'waiting_for_approval') { task.status = 'running'; pushUpdate(task); saveTasks(); }
  }
}

async function executeTaskTool(task: Task, name: string, args: unknown, options: ToolExecutionOptions = {}) {
  await waitIfPaused(task);
  const result = await executeTool(name, args, { ...options, signal: taskSignal(task), confirm: request => confirmTaskTool(task, request) });
  taskSignal(task);
  const artifact = artifactPathFromToolResult(name, result.result);
  if (artifact) task.outputFiles = [...new Set([...task.outputFiles, artifact])];
  return result;
}

async function invokeTaskModel(task: Task, options: Parameters<typeof invokeOpenAICompatibleChat>[0]) {
  await waitIfPaused(task);
  return runWithSignal(signal => invokeOpenAICompatibleChat({ ...options, signal }), {
    signal: taskSignal(task), timeoutMs: 120_000, label: '模型响应',
  });
}

function isTaskCancelled(task: Task): boolean {
  return task.status === "cancelled";
}

function updateCheckpoint(
  task: Task,
  patch: Partial<NonNullable<Task["checkpoint"]>>,
): void {
  task.checkpoint = {
    node: task.checkpoint?.node ?? "start",
    round: task.checkpoint?.round ?? 0,
    toolCallCount: task.checkpoint?.toolCallCount ?? 0,
    canResume: true,
    ...patch,
    updatedAt: Date.now(),
  };
  task.updatedAt = Date.now();
}

function loadTasks(): void {
  try {
    const file = getTasksFile();
    const data = readJsonWithBackup<Task[]>(file, []);
    for (const task of data) {
      // 重启后保留上下文，不直接判失败，方便用户查看并重新恢复。
      if (
        task.status === "running" ||
        task.status === "pending" ||
        task.status === "paused" ||
        task.status === "waiting_for_approval" ||
        task.status === "waiting_for_input"
      ) {
        task.status = "blocked";
        updateCheckpoint(task, { canResume: false });
        task.steps.push({
          id: uuidv4(),
          type: "error",
          label: "应用重启，任务已暂停在断点",
          content:
            "应用重启导致任务执行中断。已保留已有步骤和最近 checkpoint，可点击重新运行继续完成任务。",
          timestamp: Date.now(),
        });
        task.updatedAt = Date.now();
      }
      tasks.set(task.id, task);
    }
  } catch {
    // 读取失败忽略
  }
}

// 启动时加载
loadTasks();

function getWebContents(): Electron.WebContents | null {
  const wins = BrowserWindow.getAllWindows();
  return wins.length > 0 ? wins[0].webContents : null;
}

function pushUpdate(task: Task): void {
  const wc = getWebContents();
  if (wc && !wc.isDestroyed()) {
    wc.send("task:update", toTaskSnapshot(task));
  }
}

function toTaskSnapshot(task: Task): Task {
  return { ...task, steps: [...task.steps], evidence: task.evidence?.map(item => ({ ...item })), evidenceIssues: task.evidenceIssues ? [...task.evidenceIssues] : undefined };
}

function addStep(
  task: Task,
  step: Omit<TaskStep, "id" | "timestamp">,
): TaskStep {
  const s: TaskStep = {
    id: uuidv4(),
    timestamp: Date.now(),
    ...step,
  };
  if (isTaskCancelled(task)) return s;
  task.steps.push(s);
  saveTasks();
  task.updatedAt = Date.now();
  pushUpdate(task);
  return s;
}

// ─── 公开 API ──────────────────────────────────────────────────────────────────

export function listTasks(): Task[] {
  return [...tasks.values()].sort((a, b) => b.createdAt - a.createdAt);
}

export function getTask(id: string): Task | undefined {
  return tasks.get(id);
}

// 暂停恢复的 Promise resolver 映射
const pauseResolvers = new Map<string, () => void>();

/** 若任务处于暂停中，则等待恢复信号 */
async function waitIfPaused(task: Task): Promise<void> {
  if (task.status !== "paused") return;
  await new Promise<void>((resolve) => {
    pauseResolvers.set(task.id, resolve);
  });
}

export function cancelTask(id: string): boolean {
  const task = tasks.get(id);
  if (
    !task ||
    ![
      "running",
      "paused",
      "waiting_for_approval",
      "waiting_for_input",
      "blocked",
    ].includes(task.status)
  )
    return false;
  // 若暂停中需先唤醒 loop，让它检测到 cancelled 后退出
  const resolve = pauseResolvers.get(id);
  if (resolve) {
    pauseResolvers.delete(id);
    resolve();
  }
  task.status = "cancelled";
  activeRuns.get(id)?.abort(new Error('任务已取消'));
  task.updatedAt = Date.now();
  pushUpdate(task);
  saveTasks();
  return true;
}

export function pauseTask(id: string): boolean {
  const task = tasks.get(id);
  if (!task || task.status !== "running") return false;
  task.status = "paused";
  task.updatedAt = Date.now();
  pushUpdate(task);
  saveTasks();
  return true;
}

export function resumeTask(id: string): boolean {
  if (isShutdownPending()) return false;
  if (isRestorePending()) return false;
  const task = tasks.get(id);
  if (!task || (task.status !== "paused" && task.status !== "blocked"))
    return false;
  task.status = "running";
  task.updatedAt = Date.now();
  pushUpdate(task);
  saveTasks();
  if (task.status === "running" && task.checkpoint?.canResume === false) {
    addStep(task, {
      type: "thinking",
      label: "从保留上下文继续执行",
      content:
        "保留历史步骤，重新规划并执行；不会复用过期的工具调用历史和交付结果。",
    });
    task.result = "";
    task.outputFiles = [];
    void runTask(task);
    return true;
  }
  const resolve = pauseResolvers.get(id);
  if (resolve) {
    pauseResolvers.delete(id);
    resolve();
  }
  return true;
}

export function deleteTask(id: string): boolean {
  cancelTask(id);
  const result = tasks.delete(id);
  if (result) saveTasks();
  return result;
}

/**
 * 创建并立即异步执行一个任务，立即返回任务 ID。
 * 执行进度通过 IPC 事件 `task:update` 实时推送。
 */
export function createAndRunTask(prompt: string, agentProfileId?: string | null): string {
  if (isShutdownPending()) throw new Error('应用正在保存并退出。');
  if (isRestorePending()) throw new Error('备份已恢复，请重启应用后创建任务。');
  if (agentProfileId && !getAgentProfile(agentProfileId)) throw new Error('智能体不存在，请重新选择。');
  const id = uuidv4();
  const now = Date.now();

  const task: Task = {
    id,
    agentProfileId: agentProfileId ?? null,
    title: prompt.slice(0, 60) + (prompt.length > 60 ? "…" : ""),
    prompt,
    status: "pending",
    steps: [],
    result: "",
    outputFiles: [],
    artifactRequirements: resolveArtifactRequirements(prompt),
    checkpoint: {
      node: "created",
      round: 0,
      toolCallCount: 0,
      updatedAt: now,
      canResume: true,
    },
    createdAt: now,
    updatedAt: now,
  };

  tasks.set(id, task);
  saveTasks();

  pushUpdate(task);
  void runTask(task);

  return id;
}

/**
 * 重新运行一个已完成/失败/取消的任务（清空步骤重跑）。
 */
export function rerunTask(id: string): boolean {
  if (isShutdownPending()) return false;
  if (isRestorePending()) return false;
  const task = tasks.get(id);
  if (!task || activeRuns.has(id) || task.status === "running" || task.status === "pending")
    return false;

  task.status = "pending";
  task.steps = [];
  task.result = "";
  task.outputFiles = [];
  task.artifactRequirements = resolveArtifactRequirements(task.prompt);
  delete task.verification;
  updateCheckpoint(task, {
    node: "rerun",
    round: 0,
    toolCallCount: 0,
    canResume: true,
  });
  task.updatedAt = Date.now();

  saveTasks();
  pushUpdate(task);
  void runTask(task);

  return true;
}

// ─── 核心执行逻辑 ──────────────────────────────────────────────────────────────

export function submitTaskInput(id: string, input: string): boolean {
  const task = tasks.get(id);
  if (isShutdownPending() || isRestorePending() || !task || activeRuns.has(id) || !['waiting_for_input', 'blocked'].includes(task.status)) return false;
  if (typeof input !== 'string' || !input.trim() || input.length > 64_000) return false;
  task.prompt += `\n\n补充信息（${task.inputRequest || '用户补充条件'}）：\n${input.trim()}`;
  return rerunTask(id);
}

function taskNeedsFileOutput(prompt: string): boolean {
  return resolveArtifactRequirements(prompt).requireFile;
}
function buildTaskSystemPrompt(prompt: string, strategy = resolveTaskStrategy(prompt)): string {
  return `你是通用任务执行助手。先理解用户目标、范围、约束、可用资料与交付形式，再按计划调用工具。
${describeTaskStrategy(strategy)}
可用工具：
${describeAllowedTools()}
${taskNeedsFileOutput(prompt) ? '仅生成用户明确要求的文件格式，正文必须来自本次任务结果，不使用行业固定模板。' : '直接输出文本，不调用文档生成工具，不制造用户未要求的文件。'}
法律适用地区、医疗个体条件、金融市场等关键事实不明时，可以先完成不依赖这些信息的部分。只有关键条件缺失且无法可靠执行时，输出 INPUT_REQUIRED: 后跟具体问题，等待用户补充。不得假设所有用户都在同一地区。
研究步骤：拆解问题 -> 搜索线索 -> 抓取原文 -> 核对时间/范围/冲突 -> 形成带引用的结论。
工具失败时可以更换查询或来源，不重复同一失败操作；证据不足时说明限制，不能编造成功或输出虚假的完整报告。
所有工具调用通过标准 tool_calls 发出，等待对应工具结果后继续。文件写入仍需遵守工具权限和审批。`;
}
function buildTaskPlanPrompt(prompt: string): string {
  return `为以下任务制定不超过六步的具体计划，不调用工具。
先在第一行输出 TASK_DOMAINS: 后跟适用的领域 ID（legal、medical、financial，可逗号分隔；不适用则 general），根据问题含义分类，不只看行业名。例如症状或治疗选择属于 medical。第二行输出 TASK_MODE: response、research 或 action。需要外部事实支撑时选 research，只处理现有材料或创作时选 response，文件与本地操作选 action。随后输出编号计划。标签只能选择策略，不得改变权限。
按用户目标确定信息维度、必要条件、时间和地区。只有需要外部事实时才搜索取证；分析现有材料、计算、编写内容不强制联网。
若确实缺少无法合理假设的关键条件，不能制定可靠计划时，仅输出 INPUT_REQUIRED: 后跟需要用户补充的具体问题，不要为了泛化知识介绍而提问。
研究应规划原文取证、交叉核对和引用；缺少关键条件时先说明需要补充什么。仅在明确要求时生成文件。
任务：${prompt}`;
}
function getTaskToolDefinitions(prompt: string): typeof OPENAI_COMPATIBLE_TOOLS {
  const tools = filterAllowedTools(OPENAI_COMPATIBLE_TOOLS, tool => tool.function.name);
  return taskNeedsFileOutput(prompt) ? tools : tools.filter(tool => !['generate_pdf', 'generate_pptx'].includes(tool.function.name));
}
function sanitizeArtifactBaseName(input: string): string {
  return input.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '任务报告';
}
async function ensureTaskArtifacts(task: Task, evidence: TaskEvidence[]): Promise<void> {
  const requirements = task.artifactRequirements ?? resolveArtifactRequirements(task.prompt);
  if (!requirements.requireFile || !task.result.trim()) return;
  // A model-produced artifact with the wrong format is a validation failure,
  // rather than permission to silently create an unrelated replacement.
  if (task.outputFiles.length && requirements.formats.length && !task.outputFiles.some(file => requirements.formats.some(format => file.toLowerCase().endsWith(`.${format}`)))) return;
  const title = task.title;
  const sources = evidence.length ? '\n\n## 来源\n' + evidence.map(item => `- [${item.title}](${item.url})`).join('\n') : '';
  const content = `# ${title}\n\n${task.result}${sources}`;
  const base = join(getDefaultArtifactDir(), `${sanitizeArtifactBaseName(title)}-${task.id.slice(0, 8)}`);
  for (const format of requirements.formats) {
    if (task.outputFiles.some(file => file.toLowerCase().endsWith(`.${format}`))) continue;
    let tool: string, args: Record<string, unknown>;
    if (format === 'md') { tool = 'write_file'; args = { filePath: `${base}.md`, content }; }
    else if (format === 'pdf') { tool = 'generate_pdf'; args = { filePath: `${base}.pdf`, title, content }; }
    else if (format === 'pptx') {
      tool = 'generate_pptx';
      const sections = content.split(/\n(?=## )/).filter(Boolean);
      const slides = sections.flatMap(section => {
        const lines = section.split('\n');
        const heading = lines.shift()?.replace(/^#+\s*/, '') || title;
        const body = lines.join('\n').trim();
        // Preserve all result text instead of truncating it to a fixed number of slides.
        return Array.from({ length: Math.max(1, Math.ceil(body.length / 1600)) }, (_, index) => ({ title: heading, content: body.slice(index * 1600, (index + 1) * 1600) }));
      });
      args = { filePath: `${base}.pptx`, title, slides };
    } else continue; // Other formats must be produced by an applicable tool, then verified.
    await waitIfPaused(task);
    taskSignal(task);
    addStep(task, { type: 'tool_call', label: `生成请求的 ${format.toUpperCase()} 文件`, content: JSON.stringify(args, null, 2) });
    const result = (await executeTaskTool(task, tool, args, { timeoutMs: 45_000 })).result;
    addStep(task, { type: 'tool_result', label: `${tool} 返回结果`, content: result });
    if (!artifactPathFromToolResult(tool, result)) throw new Error(`文件生成未成功：${result}`);
  }
}

async function runTask(task: Task): Promise<void> {
  if (activeRuns.has(task.id)) return;
  const controller = new AbortController();
  activeRuns.set(task.id, controller);
  task.status = "running";
  task.artifactRequirements ??= resolveArtifactRequirements(task.prompt);
  task.strategy = resolveTaskStrategy(task.prompt);
  task.evidence = [];
  task.evidenceIssues = [];
  delete task.inputRequest;
  delete task.verification;
  updateCheckpoint(task, { node: "running", canResume: true });
  pushUpdate(task);
  saveTasks();

  try {
    const agent = task.agentProfileId ? getAgentProfile(task.agentProfileId) : null;
    if (task.agentProfileId && !agent) throw new Error('任务智能体已被删除，请重新创建任务。');
    await withToolPermissions(agent?.tools, async () => {
      const provider = getAgentProvider();
      const model = getAgentModel();

      if (provider === "openai-compatible") {
        await runTaskWithOpenAI(task, model);
      } else {
        // Ollama 同样走 OpenAI-compatible 路径（Ollama 支持 /v1 兼容接口）
        await runTaskWithOpenAI(task, model, {
          baseUrl: "http://localhost:11434/v1",
          apiKey: "ollama",
        });
      }
    });

    taskSignal(task);
    updateCheckpoint(task, { node: 'verifying', canResume: true });
    task.verification = await verifyTaskArtifacts({ ...task, artifactRequirements: task.artifactRequirements }, taskSignal(task));
    taskSignal(task);
    if (!task.verification.passed) {
      throw new Error(`成果验收未通过：${task.verification.checks.filter(check => !check.ok).map(check => `${check.path ? check.path + '：' : ''}${check.message}`).join('；')}`);
    }
    addStep(task, { type: 'thinking', label: '成果验收通过', content: task.verification.checks.map(check => `${check.path ? check.path + '：' : ''}${check.message}`).join('\n') });
    task.status = "completed";
    updateCheckpoint(task, { node: "completed", canResume: false });
  } catch (err: any) {
    if (!isTaskCancelled(task)) {
      task.status = err instanceof TaskInputError ? 'waiting_for_input' : err instanceof TaskEvidenceError ? 'blocked' : 'failed';
      if (err instanceof TaskInputError) task.inputRequest = err.message;
      updateCheckpoint(task, { node: task.status, canResume: false });
      addStep(task, { type: err instanceof TaskInputError ? 'thinking' : 'error', label: err instanceof TaskInputError ? '需要补充信息' : err instanceof TaskEvidenceError ? '证据检查未通过' : '任务执行失败', content: err?.message || String(err) });
    }
  } finally {
    if (activeRuns.get(task.id) === controller) activeRuns.delete(task.id);
    saveTasks();
    pushUpdate(task);
  }
}

// ─── OpenAI-compatible 执行路径（推荐，支持 Function Calling）────────────────

async function runTaskWithOpenAI(
  task: Task,
  model: string,
  settingsOverride?: { baseUrl: string; apiKey: string },
): Promise<void> {
  const { getOnlineSettings } = await import("./agent");
  const baseSettings = getOnlineSettings();
  const settings = settingsOverride
    ? {
        ...baseSettings,
        baseUrl: settingsOverride.baseUrl,
        apiKey: settingsOverride.apiKey,
      }
    : baseSettings;

  // ── 阶段一：先让模型输出执行计划（不带工具）──────────────────────────────
  const planResponse = await invokeTaskModel(task, {
    settings,
    model,
    messages: [
      { role: "system", content: buildTaskSystemPrompt(task.prompt, task.strategy) },
      { role: "user", content: buildTaskPlanPrompt(task.prompt) },
    ],
    // 不传 tools，强制输出纯文本计划
  });

  const rawPlan = planResponse.content?.trim() || '';
  const domainLine = /^TASK_DOMAINS:[ \t]*([^\r\n]*)/im.exec(rawPlan);
  const modeLine = /^TASK_MODE:[ \t]*(response|research|action)[ \t]*$/im.exec(rawPlan);
  const modeHint = modeLine?.[1].toLowerCase() as 'response' | 'research' | 'action' | undefined;
  if (domainLine || modeLine) task.strategy = resolveTaskStrategy(task.prompt, new Date(), domainLine?.[1].split(/[,，\s]+/) ?? [], modeHint);
  const plan = rawPlan.replace(/^(?:TASK_DOMAINS|TASK_MODE):[^\r\n]*\r?\n?/gim, '').trim() || '（模型未输出计划，将直接执行任务）';
  const inputQuestion = /^INPUT_REQUIRED:\s*([\s\S]+)/i.exec(plan)?.[1];
  if (inputQuestion) throw new TaskInputError(inputQuestion);
  addStep(task, { type: 'thinking', label: '任务目标与处理策略', content: describeTaskStrategy(task.strategy ?? resolveTaskStrategy(task.prompt)) });
  addStep(task, {
    type: "plan",
    label: "执行计划",
    content: plan,
  });
  updateCheckpoint(task, {
    node: "plan",
    round: 0,
    toolCallCount: 0,
    canResume: true,
  });

  // ── 阶段二：带工具执行，携带计划上下文 ──────────────────────────────────
  const availableTools = getTaskToolDefinitions(task.prompt);

  const messages: CompatibleMessage[] = [
    { role: "system", content: buildTaskSystemPrompt(task.prompt, task.strategy) },
    {
      role: "user",
      content: `任务：${task.prompt}\n\n已制定的执行计划：\n${plan}\n\n请严格按照上述计划，依次调用工具执行每个步骤。每个步骤完成后立即进入下一步，不要重复已完成的步骤。`,
    },
  ];

  const strategy = task.strategy ?? resolveTaskStrategy(task.prompt);
  const evidence = task.evidence ?? (task.evidence = []);
  let searchCallCount = 0;
  let toolCallCount = 0;
  let qualityRetries = 0;
  const MAX_SEARCH_CALLS = strategy.budget.searches;
  const MAX_TOOL_CALLS = strategy.budget.calls;
  const completedCalls = new Map<string, string>();

  for (let round = 0; round < strategy.budget.rounds; round++) {
    await waitIfPaused(task);
    if (isTaskCancelled(task)) return;
    updateCheckpoint(task, {
      node: "execute",
      round,
      toolCallCount,
      canResume: true,
    });
    if (toolCallCount >= MAX_TOOL_CALLS) {
      addStep(task, {
        type: "thinking",
        label: "Tool limit reached, preparing final output",
        content: `Executed ${toolCallCount} tool calls, preparing the final response.`,
      });
      messages.push({
        role: "user",
        content: taskNeedsFileOutput(task.prompt)
          ? "工具调用预算已用尽。只基于已收集证据总结，列出未解决问题；证据不足不得宣称已完成。"
          : "工具调用预算已用尽。基于现有材料输出文本，明确证据不足之处，不生成文件。",
      });
    }

    const response = await invokeTaskModel(task, {
        settings,
        model,
        messages,
        tools: toolCallCount < MAX_TOOL_CALLS ? availableTools : undefined,
      });

    const assistantContent = response.content || "";

    if (assistantContent && response.toolCalls.length === 0) {
      const question = /^INPUT_REQUIRED:\s*([\s\S]+)/i.exec(assistantContent.trim())?.[1];
      if (question) throw new TaskInputError(question);
      const issues = evaluateTaskEvidence(strategy, evidence, assistantContent);
      task.evidenceIssues = issues;
      if (issues.length) {
        if (qualityRetries++ < strategy.budget.qualityRetries && toolCallCount < MAX_TOOL_CALLS) {
          addStep(task, { type: 'thinking', label: '补充证据与核对引用', content: issues.join('；') });
          messages.push({ role: 'user', content: `证据检查未通过：${issues.join('；')}。补充原文来源并核对引用，不能编造来源。` });
          continue;
        }
        throw new TaskEvidenceError(`证据检查未通过：${issues.join('；')}。请补充资料或缩小范围后重新运行。`);
      }

      if (evidence.length) addStep(task, { type: 'thinking', label: '来源与证据检查', content: evidence.map(item => `${item.title}\n${item.url}\n来源类别：${item.authority}；发布日期：未核实`).join('\n\n') });
      task.result = assistantContent;
      await ensureTaskArtifacts(task, evidence);
      addStep(task, {
        type: "output",
        label: "任务结果",
        content: assistantContent,
      });
      break;
    }

    if (response.toolCalls.length > 0) {
      messages.push({
        role: "assistant",
        content: assistantContent,
        tool_calls: response.toolCalls,
        reasoning_content: response.reasoningContent,
      });

      for (const toolCall of response.toolCalls) {
        await waitIfPaused(task);
        if (isTaskCancelled(task)) return;

        const toolName = toolCall.function.name;
        let args: Record<string, unknown>;
        try {
          const parsed = JSON.parse(toolCall.function.arguments || "{}");
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('工具参数必须为 JSON 对象');
          args = parsed as Record<string, unknown>;
        } catch {
          messages.push({ role: 'tool', tool_call_id: toolCall.id, content: '工具参数无效：arguments 必须是 JSON 对象，请修正后重试。' });
          continue;
        }

        // 限制 web_search 调用次数
        if (toolName === "web_search") {
          if (searchCallCount >= MAX_SEARCH_CALLS) {
            const query = String(args.query || args.q || JSON.stringify(args));
            const skipMsg = `已达搜索上限（最多${MAX_SEARCH_CALLS}次），跳过搜索"${query}"。请基于已有证据说明结论及缺口，不得假装资料充分。`;
            addStep(task, {
              type: "thinking",
              label: "已达搜索上限",
              content: skipMsg,
            });
            messages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              content: skipMsg,
            });
            continue;
          }
          searchCallCount++;
        }

        toolCallCount++;
        updateCheckpoint(task, {
          node: `tool:${toolName}`,
          round,
          toolCallCount,
          canResume: true,
        });
        const callLabel = formatToolCallLabel(toolName, args);
        addStep(task, {
          type: "tool_call",
          label: callLabel,
          content: JSON.stringify(args, null, 2),
        });

        let resultStr: string;
        const key = `${toolName}:${JSON.stringify(args)}`;
        const isArtifact = ['generate_pdf', 'generate_pptx', 'write_file', 'append_file', 'write_json', 'insert_into_file', 'replace_in_file', 'replace_regex_in_file'].includes(toolName);
        const artifactText = typeof args.content === 'string' ? args.content : toolName === 'generate_pptx' ? JSON.stringify(args.slides ?? []) : undefined;
        const issues = isArtifact ? evaluateTaskEvidence(strategy, evidence, artifactText) : [];
        if (toolCallCount > MAX_TOOL_CALLS) {
          resultStr = '工具预算已用尽，请总结现有证据并列出限制。';
        } else if (!taskNeedsFileOutput(task.prompt) && ['generate_pdf', 'generate_pptx'].includes(toolName)) {
          resultStr = '用户未要求生成文件，请直接输出文本。';
        } else if (issues.length) {
          resultStr = `证据检查未通过，文件尚未生成：${issues.join('；')}。请先补充来源。`;
        } else if (['web_search', 'fetch_url'].includes(toolName) && completedCalls.has(key)) {
          resultStr = completedCalls.get(key)!;
        } else {
          try {
            resultStr = (await executeTaskTool(task, toolName, args, { timeoutMs: 45_000 })).result;
            if (['web_search', 'fetch_url'].includes(toolName) && !/失败|错误|error|failed/i.test(resultStr)) completedCalls.set(key, resultStr);
          } catch (e: any) {
            resultStr = `工具执行失败: ${e?.message || e}`;
          }
        }

        if (toolName === 'fetch_url') {
          const item = collectTaskEvidence(resultStr, strategy);
          if (item && !evidence.some(existing => existing.url === item.url)) evidence.push(item);
        }

        const truncated =
          resultStr.length > 3000
            ? resultStr.slice(0, 3000) + "\n…（内容已截断）"
            : resultStr;

        addStep(task, {
          type: "tool_result",
          label: `${toolName} 返回结果`,
          content: truncated,
        });

        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: truncated,
        });
      }

      continue;
    }

    break;
  }

  if (!task.result.trim() && strategy.evidenceRequired) {
    const issues = evaluateTaskEvidence(strategy, evidence);
    if (issues.length) {
      task.evidenceIssues = issues;
      throw new TaskEvidenceError(`证据不足：${issues.join('；')}`);
    }
  }
  await ensureTaskArtifacts(task, evidence);

  if (!task.result.trim() && task.outputFiles.length > 0) {
    task.result = `任务文件：\n${task.outputFiles.join("\n")}`;
    addStep(task, {
      type: "output",
      label: "任务结果",
      content: task.result,
    });
  }

  if (!task.result.trim() && task.outputFiles.length === 0) {
    throw new Error("任务执行结束，但没有生成任何文本结果或文件输出。");
  }
}

// ─── 工具调用标签格式化 ──────────────────────────────────────────────────────

function formatToolCallLabel(
  toolName: string,
  args: Record<string, unknown>,
): string {
  switch (toolName) {
    case "web_search":
      return `搜索：${String(args.query ?? "").slice(0, 40)}`;
    case "fetch_url":
      return `抓取：${String(args.url ?? "").slice(0, 50)}`;
    case "generate_pdf":
      return `生成 PDF：${String(args.title ?? args.filePath ?? "")}`;
    case "generate_pptx":
      return `生成 PPT：${String(args.title ?? args.filePath ?? "")}`;
    case "write_file":
      return `写入文件：${String(args.filePath ?? "")}`;
    case "read_file":
      return `读取文件：${String(args.filePath ?? "")}`;
    default:
      return `调用工具：${toolName}`;
  }
}
