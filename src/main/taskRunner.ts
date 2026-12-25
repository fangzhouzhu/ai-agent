import { answerView } from '../shared/answerView'
import { answerPrompt } from './prompts/agentPrompts';
import { deckIntent, slideCount } from '../shared/artifactRequirements';
import { literalAnswer, parsePlan } from './runtime/taskRequirements';
import { connection } from './runtime/modelGateway';
import { dataRoot } from './runtime/dataLocation'
import type { ApprovalScope } from '../shared/approvalMode';
import { withApprovalScope } from './runtime/approvalMode';
import { createTaskScheduler } from './runtime/taskScheduler';
import { AgentRuntime } from './runtime/agentRuntime';
import { runWorkflow, newWorkflow, WorkflowBlockedError, type WorkflowState } from './runtime/taskWorkflow';
import type { TaskAttempt, TaskWorkflowView } from '../shared/taskWorkflow';
/**
 * taskRunner.ts — 独立的后台任务执行引擎
 *
 * 设计原则：
 * - 任务与对话完全隔离，互不影响
 * - 每个任务有唯一 ID，支持并发（多任务同时跑，各自推进度）
 * - 通过 BrowserWindow.webContents.send 实时推送步骤进度到渲染进程
 * - 任务步骤：plan → 逐步工具调用 → 最终 AI 总结 → 可选生成报告
 */

import { BrowserWindow, Notification, app } from "electron";
import { join } from "path";
import * as fs from "fs";
import { v4 as uuidv4 } from "uuid";
import { executeTool, type ToolExecutionOptions } from "./runtime/ToolExecutor";

import { requestApproval } from "./runtime/toolApprovals";
import { atomicWriteJson, readJsonWithBackup } from "./runtime/persistence";
import { writeAppLog } from "./runtime/logger";
import { getDefaultArtifactDir } from "./tools/policy";
import {
  invokeOpenAICompatibleChat,
  type CompatibleMessage,
  type CompatibleToolCall,
  OPENAI_COMPATIBLE_TOOLS,
} from "./openaiCompatible";
import { enabledProfileModels } from '../shared/modelAvailability';
import { taskModelReference, type ConversationModel } from '../shared/conversationModel';
import { withConversationModel, getAgentProvider, getAgentModel, getModelSettingsSnapshot } from "./agent";
import { isRestorePending } from './storage';
import { isShutdownPending } from './runtime/shutdown';
import { getAgentProfile } from './storage';
import { withToolPermissions, filterAllowedTools, describeAllowedTools } from './runtime/toolPermissions';
import { artifactPathFromToolResult, resolveArtifactRequirements, verifyTaskArtifacts, type ArtifactRequirements, type TaskVerification } from './runtime/artifactValidation';

import { resolveTaskStrategy, describeTaskStrategy, collectTaskEvidence, evaluateTaskEvidence, TaskEvidenceError, type TaskStrategy, type TaskEvidence } from './runtime/taskStrategy';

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
  answerView?: import('../shared/answerView').AnswerView;
  id: string;
  scheduleId?: string;
  modelSelection?: ConversationModel;
  approvalScope?: ApprovalScope;
  agentProfileId?: string | null;
  title: string;
  prompt: string;
  draftPrompt?: string;
  draftModelSelection?: ConversationModel | null;
  status: TaskStatus;
  steps: TaskStep[];
  attempts?: TaskAttempt[];
  result: string; // 最终输出（Markdown）
  outputFiles: string[]; // 生成的文件路径
  artifactRequirements?: ArtifactRequirements;
  verification?: TaskVerification;
  strategy?: TaskStrategy;
  evidence?: TaskEvidence[];
  evidenceIssues?: string[];
  inputRequest?: string;
  workflow?: TaskWorkflowView;
  _workflow?: WorkflowState;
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
  const dir = dataRoot();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return join(dir, "tasks.json");
}

let taskWrites: Promise<void> = Promise.resolve();
let taskWriteRequested = false;
let taskWriteActive = false;
const activeRuns = new Map<string, AbortController>();
const taskScheduler = createTaskScheduler(2);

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
  for (const id of activeRuns.keys()) {
    const task = tasks.get(id);
    if (!task || !cancelTask(id)) continue;
    // Distinguish application shutdown from an explicit stop on the next launch.
    updateCheckpoint(task, { node: 'shutdown', canResume: Boolean(task._workflow && !task._workflow.pending?.mutating) });
  }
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
    return await requestApproval(request, { webContents, conversationId: `task:${task.id}`, signal, source: { title: task.prompt.slice(0, 80), runId: task._workflow?.runId ?? task.id } });
  } finally {
    if (task.status === 'waiting_for_approval') { task.status = 'running'; pushUpdate(task); saveTasks(); }
  }
}

async function executeTaskTool(task: Task, name: string, args: unknown, options: ToolExecutionOptions = {}) {
  await waitIfPaused(task);
  const result = await executeTool(name, args, { ...options, signal: options.signal ?? taskSignal(task), confirm: request => confirmTaskTool(task, request) });
  taskSignal(task);
  const artifact = artifactPathFromToolResult(name, result.result);
  if (artifact) task.outputFiles = [...new Set([...task.outputFiles, artifact])];
  return result;
}

async function invokeTaskModel(task: Task, options: Parameters<typeof invokeOpenAICompatibleChat>[0]) {
  await waitIfPaused(task);
  try {
    return await invokeOpenAICompatibleChat(options);
  } catch (error) {
    writeAppLog('error', 'task-model', '模型阶段请求失败', { taskId: task.id, phase: task._workflow?.phase, code: (error as { code?: string })?.code, detail: error instanceof Error ? error.message : String(error) });
    throw error;
  }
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
        (task.status === 'cancelled' && task.checkpoint?.node === 'shutdown') ||
        task.status === "running" ||
        task.status === "pending" ||
        task.status === "paused" ||
        task.status === "waiting_for_approval" ||
        task.status === "waiting_for_input"
      ) {
        task.status = "blocked";
        if (task._workflow) task.workflow = workflowView(task._workflow);
        updateCheckpoint(task, { node: 'interrupted', canResume: Boolean(task.workflow?.recoverable && task._workflow?.version === 2) });
        task.steps.push({
          id: uuidv4(),
          type: "error",
          label: "应用重启，任务已暂停在断点",
          content:
            "应用重启中断了执行。新版工作流可从已保存阶段继续；未确认完成的写入需要先人工核对。",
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
  const { _workflow, ...publicTask } = task;
  return { ...publicTask, steps: [...task.steps], attempts: task.attempts?.map(attempt => ({ ...attempt })), evidence: task.evidence?.map(item => ({ ...item })), evidenceIssues: task.evidenceIssues ? [...task.evidenceIssues] : undefined };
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
  return [...tasks.values()].sort((a, b) => b.createdAt - a.createdAt).map(toTaskSnapshot);
}

export function hasScheduleInProgress(scheduleId: string): boolean {
  for (const task of tasks.values()) {
    if (task.scheduleId === scheduleId && (activeRuns.has(task.id) || !['completed', 'cancelled', 'failed'].includes(task.status))) return true;
  }
  return false;
}

export function getTask(id: string): Task | undefined {
  const task = tasks.get(id);
  return task ? toTaskSnapshot(task) : undefined;
}

// 暂停恢复的 Promise resolver 映射
const pauseResolvers = new Map<string, () => void>();
const slots = new Map<string, () => void>();

async function acquireSlot(task: Task) {
  const signal = taskSignal(task);
  const release = await taskScheduler.acquire(signal);
  slots.set(task.id, release);
  signal.throwIfAborted();
  task.status = 'running';
  pushUpdate(task); saveTasks();
}

function releaseSlot(id: string) {
  slots.get(id)?.();
  slots.delete(id);
}

/** 若任务处于暂停中，则等待恢复信号 */
async function waitIfPaused(task: Task): Promise<void> {
  if (task.status !== "paused") return;
  // Yield only at a safe boundary after an in-flight tool or model finishes.
  releaseSlot(task.id);
  await new Promise<void>((resolve) => {
    pauseResolvers.set(task.id, resolve);
  });
  await acquireSlot(task);
}

export function cancelTask(id: string): boolean {
  const task = tasks.get(id);
  if (
    !task ||
    ![
      "pending",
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
  if (!task || activeRuns.has(id) && task.status !== 'paused') return false;
  if (task.draftPrompt) return false;
  if (task.status === 'paused') {
    task.status = pauseResolvers.has(id) ? 'pending' : 'running';
    pauseResolvers.get(id)?.(); pauseResolvers.delete(id);
    saveTasks(); pushUpdate(task); return true;
  }
  if (!['blocked', 'failed'].includes(task.status) || !task.workflow?.recoverable) return false;
  if (task._workflow?.phase === 'checking' && task.workflow.failure?.code === 'EVIDENCE_INSUFFICIENT') {
    task._workflow.repairs = 0;
    task._workflow.phase = 'working';
  }
  task.status = 'running';
  void runTask(task);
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
export function createAndRunTask(prompt: string, agentProfileId?: string | null, scheduleId?: string, approvalScope: ApprovalScope = 'task', modelSelection?: ConversationModel): string {
  if (isShutdownPending()) throw new Error('应用正在保存并退出。');
  if (isRestorePending()) throw new Error('备份已恢复，请重启应用后创建任务。');
  if (agentProfileId && !getAgentProfile(agentProfileId)) throw new Error('智能体不存在，请重新选择。');
  const id = uuidv4();
  const now = Date.now();

  const task: Task = {
    id, scheduleId, approvalScope, modelSelection: taskModelReference(modelSelection),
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

// Keep the previous run intact until the saved revision is explicitly started.
export async function editTask(id: string, prompt: string, run: boolean, selection?: ConversationModel | null): Promise<boolean> {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 100_000 || typeof run !== 'boolean')
    throw new Error('请填写任务要求，最多 100000 个字符。');
  const task = tasks.get(id);
  if (isShutdownPending() || isRestorePending() || !task || activeRuns.has(id) ||
      !['completed', 'failed', 'cancelled', 'blocked', 'waiting_for_input'].includes(task.status)) return false;
  const previous = task.draftPrompt;
  const previousModel = task.draftModelSelection;
  // null explicitly clears a pin. Omitted selections preserve existing drafts.
  if (selection !== undefined) task.draftModelSelection = taskModelReference(selection) ?? null;
  const updatedAt = task.updatedAt;
  task.draftPrompt = prompt.trim();
  task.updatedAt = Date.now();
  saveTasks();
  try {
    await flushTaskWrites();
  } catch (error) {
    task.draftPrompt = previous;
    task.draftModelSelection = previousModel;
    task.updatedAt = updatedAt;
    pushUpdate(task);
    throw error;
  }
  if (tasks.get(id) !== task || task.draftPrompt !== prompt.trim()) return false;
  pushUpdate(task);
  return !run || rerunTask(id);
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

  if (task.draftPrompt) {
    task.prompt = task.draftPrompt;
    task.title = task.prompt.slice(0, 60) + (task.prompt.length > 60 ? "…" : "");
    if (task.draftModelSelection !== undefined) task.modelSelection = task.draftModelSelection ?? undefined;
    delete task.draftModelSelection;
    delete task.draftPrompt;
  }
  task.status = "pending";
  delete task._workflow;
  delete task.workflow;
  task.steps = [];
  delete task.attempts;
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
  if (isShutdownPending() || isRestorePending() || !task || task.draftPrompt || activeRuns.has(id) || !['waiting_for_input', 'blocked'].includes(task.status)) return false;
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
法律适用地区、医疗个体条件、金融市场等关键事实不明时，可以先完成不依赖这些信息的部分。创建后自主完成，不要求用户补充输入。可合理选择的范围需明确说明假设；无法推断的个人事实不得编造，完成可执行部分并列出限制。不得假设所有用户都在同一地区。
研究步骤：拆解问题 -> 搜索线索 -> 抓取原文 -> 核对时间/范围/冲突 -> 形成带引用的结论。
研究时把宽泛查询拆成具体对象、事件或机构，找不到原文就换关键词或站点继续。需要 PPT 时，使用简洁的二级标题组织内容，每个对象一节，写清日期、关键参数和可点击的原文链接。尽量使用短要点，必要时用表格比较。
文档交付时主动判断视觉材料是否帮助理解。介绍外观、作品、地点或解释图表时，优先从 fetch_url 返回的图片候选中选取相关图片；纯文字分析不强行配图。仅在图片 alt、图注及页面上下文可确认对应关系时采用；无法确认则说明未取得合适配图，不声称已进行视觉核验。图片候选不是图意证明，不把站点标志、分享封面或无关图片标成特定对象。用 ![准确的图注](图片URL "来源页面URL") 将已选图片放在相应段落，来源必须是已抓取页面。不要臆造图片地址，PDF 最多选取 8 张，PPT 每页可选一张。用户要求不配图时遵守。
工具失败时可以更换查询或来源，不重复同一失败操作；证据不足时说明限制，不能编造成功或输出虚假的完整报告。
所有工具调用通过标准 tool_calls 发出，等待对应工具结果后继续。文件操作遵守任务审批模式与项目访问范围。`;
}
function buildTaskPlanPrompt(prompt: string): string {
  return `为以下任务制定不超过六步的具体计划，不调用工具。
先在第一行输出 TASK_DOMAINS: 后跟适用的领域 ID（legal、medical、financial，可逗号分隔；不适用则 general），根据问题含义分类，不只看行业名。例如症状或治疗选择属于 medical。第二行输出 TASK_MODE: response、research 或 action。需要外部事实支撑时选 research，纯算式、只处理现有材料或创作时选 response，文件与本地操作选 action。随后输出编号计划。标签只能选择策略，不得改变权限。
按用户目标确定信息维度、必要条件、时间和地区。只有需要外部事实时才搜索取证；分析现有材料、计算、编写内容不强制联网。
创建后不再请求用户输入。条件不明时，规划自动查找已有资料、采用明确标注的合理范围；无法取得的原始材料或个人事实作为限制，交付可完成部分及缺口，不输出 INPUT_REQUIRED。
研究应规划原文取证、交叉核对和引用；缺少关键条件时自行查找，仍无法取得则说明结果限制。仅在明确要求时生成文件。
需要联网时，在计划末尾另起行给出最多四条不同的检索词，每行以 SEARCH_QUERY: 开头，不包含生成文件等交付指令。广泛覆盖多个对象时，按对象或来源分别检索。
生成报告时，规划是否需要图片或图表；视觉材料有助理解且用户未禁止配图时，安排相关图片的采集、图意核对与图注来源，不局限于某个行业。
任务：${prompt}`;
}
function getTaskToolDefinitions(): typeof OPENAI_COMPATIBLE_TOOLS {
  const tools = filterAllowedTools(OPENAI_COMPATIBLE_TOOLS, tool => tool.function.name);
  return tools.filter(tool => !['generate_pdf', 'generate_pptx'].includes(tool.function.name));
}
function fallbackResearchCalls(state: WorkflowState, prompt: string): CompatibleToolCall[] {
  const searches = new Set<string>();
  const fetched = new Set<string>();
  const results = new Map(state.messages.filter(message => message.role === 'tool').map(message => [message.tool_call_id, message.content]));
  const candidates = new Set<string>();
  for (const message of state.messages) for (const call of message.tool_calls ?? []) {
    try {
      const args = JSON.parse(call.function.arguments);
      if (call.function.name === 'fetch_url' && typeof args?.url === 'string') fetched.add(args.url);
      if (call.function.name !== 'web_search' || typeof args?.query !== 'string') continue;
      searches.add(args.query.trim());
      const result = results.get(call.id);
      if (typeof result !== 'string' || !/^搜索关键词[：:]/.test(result)) continue;
      for (const match of result.matchAll(/^\d+\. [^\n]+\n(https?:\/\/[^\s]+)$/gm)) candidates.add(match[1]);
    } catch { /* Ignore malformed model tool arguments. */ }
  }
  const call = (name: string, args: Record<string, unknown>): CompatibleToolCall => ({
    id: `research-${uuidv4()}`, type: 'function', function: { name, arguments: JSON.stringify(args) },
  });
  // Try alternative queries as well as individual result pages when coverage is still insufficient.
  const queries = [...state.plan.matchAll(/^SEARCH_QUERY:[ \t]*(\S[^\r\n]*)/gm)].slice(0, 4).map(match => match[1].trim().slice(0, 160));
  const topic = prompt.split(/[，,。；;\n]/).map(clause => resolveArtifactRequirements(clause).requireFile
    ? clause.split(/(?:并)?(?:生成|制作|导出|交付|保存|给我|输出|整理成)/)[0] : clause).join(' ');
  queries.push(topic.replace(/^(?:请|帮我|整理|收集|研究|调查|调研)+/, '').trim().slice(0, 160));
  const query = queries.find(value => value && !searches.has(value));
  const pages = [...candidates].filter(url => !fetched.has(url)).slice(0, 3).map(url => call('fetch_url', { url, publicOnly: true }));
  if (pages.length) return pages;
  return query ? [call('web_search', { query, maxResults: 5 })] : [];
}
function sanitizeArtifactBaseName(input: string): string {
  return input.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '任务报告';
}
async function ensureTaskArtifacts(task: Task, evidence: TaskEvidence[]): Promise<void> {
  const requirements = task.artifactRequirements ?? resolveArtifactRequirements(task.prompt);
  if (!requirements.requireFile || !task.result.trim()) return;
  const title = task.title;
  const sources = evidence.length ? '\n\n## 来源\n' + evidence.map(item => `- [${item.title}](${item.url})`).join('\n') : '';
  const content = `# ${title}\n\n${task.result}${sources}`;
  const base = join(getDefaultArtifactDir(), `${sanitizeArtifactBaseName(title)}-${task.id.slice(0, 8)}-${task._workflow?.runId?.slice(0, 8) || "legacy"}`);
  for (const format of requirements.formats) {
    if (task.outputFiles.some(file => file.toLowerCase().endsWith(`.${format}`))) continue;
    let tool: string, args: Record<string, unknown>;
    if (format === 'md') { tool = 'write_file'; args = { filePath: `${base}.md`, content }; }
    else if (format === 'pdf') { tool = 'generate_pdf'; args = { filePath: `${base}.pdf`, title, content }; }
    else if (format === 'pptx') {
      tool = 'generate_pptx';
      // Preserve all result text instead of truncating it to a fixed number of slides.
      const sections = `${task.result}${sources}`.split(/\n(?=#{1,2}\s)/).filter(Boolean);
      const slides = sections.flatMap(section => {
        const lines = section.split('\n');
        const heading = /^#{1,2}\s/.test(lines[0]) ? lines.shift()!.replace(/^#+\s*/, '') : '概览';
        const body = lines.join('\n').trim();
        return body ? [{ title: heading, content: body }] : [];
      });
      args = { filePath: `${base}.pptx`, title, slides: slides.length ? slides : [{ title: '概览', content: task.result }] };
    } else continue; // Other formats must be produced by an applicable tool, then verified.
    await waitIfPaused(task);
    taskSignal(task);
    addStep(task, { type: 'tool_call', label: `生成请求的 ${format.toUpperCase()} 文件`, content: JSON.stringify(args, null, 2) });
    const receiptId = `deliver:${format}`;
    const state = task._workflow;
    if (!state) throw new Error('缺少交付检查点。');
    const runtime = new AgentRuntime(state, taskSignal(task));
    const outcome = await runtime.dispatch({
      id: receiptId, type: 'function', function: { name: tool, arguments: JSON.stringify(args) },
    }, 'external', (input, signal) => executeTaskTool(task, tool, input, { signal }), {
      // Delivery has one slot per required format, independent of the research budget.
      cached: () => state.receipts[receiptId],
      before: async () => {
        state.pending = { id: receiptId, name: tool, mutating: true };
        await saveWorkflow(task, state);
      },
      classify: value => value.status ?? 'completed',
    });
    const result = outcome.executed ? outcome.value.result : outcome.message;
    state.receipts[receiptId] = result;
    delete state.pending;
    await saveWorkflow(task, state);
    if (outcome.status === 'cancelled') throw new WorkflowBlockedError('工具调用已取消。', 'TOOL_CANCELLED');
    addStep(task, { type: 'tool_result', label: `${tool} 返回结果`, content: result });
    if (!artifactPathFromToolResult(tool, result)) throw new Error(`文件生成未成功：${result}`);
  }
}


async function runTask(task: Task): Promise<void> {
  if (activeRuns.has(task.id)) return;
  const controller = new AbortController();
  activeRuns.set(task.id, controller);
  task.status = "pending";
  task.answerView = answerView(task.prompt);
  if (deckIntent(task.prompt) && !task.artifactRequirements?.requireFile && !task._workflow?.pending && !task.outputFiles.length) {
    task.artifactRequirements = resolveArtifactRequirements(task.prompt);
    task.strategy = resolveTaskStrategy(task.prompt);
  }
  task.artifactRequirements ??= resolveArtifactRequirements(task.prompt);
  if (!task._workflow) {
    task.strategy = resolveTaskStrategy(task.prompt);
    task.evidence = [];
    task.evidenceIssues = [];
  }
  delete task.inputRequest;
  delete task.verification;
  // Workflow IDs survive checkpoint recovery. Record each dispatch separately.
  const attempt: TaskAttempt = { firstStep: task.steps.length, startedAt: Date.now(), resumed: !!task._workflow };
  (task.attempts ??= []).push(attempt);
  updateCheckpoint(task, { node: "queued", canResume: true });
  pushUpdate(task);
  saveTasks();

  try {
    await acquireSlot(task);
    const agent = task.agentProfileId ? getAgentProfile(task.agentProfileId) : null;
    if (task.agentProfileId && !agent) throw new Error('任务智能体已被删除，请重新创建任务。');
    await withConversationModel(task.modelSelection, () => withApprovalScope(task.approvalScope ?? 'task', () => withToolPermissions(undefined, async () => {
      const provider = getAgentProvider();
      const model = getAgentModel();

      const literal = literalAnswer(task.prompt);
      if (literal !== undefined && !task._workflow) {
        task.result = literal;
        addStep(task, { type: 'output', label: '按原文输出', content: literal });
      } else {
        await runTaskWithOpenAI(task, model, provider, attempt);
      }
    })));

    taskSignal(task);
    updateCheckpoint(task, { node: 'verifying', canResume: true });
    if (task._workflow) { task._workflow.phase = 'verifying'; await saveWorkflow(task, task._workflow); }
    task.verification = await verifyTaskArtifacts({ ...task, artifactRequirements: task.artifactRequirements }, taskSignal(task));
    taskSignal(task);
    if (!task.verification.passed) {
      throw new Error(`成果验收未通过：${task.verification.checks.filter(check => !check.ok).map(check => `${check.path ? check.path + '：' : ''}${check.message}`).join('；')}`);
    }
    if (task.evidenceIssues?.length) {
      task.verification.passed = false;
      task.verification.checks.push(...task.evidenceIssues.map(message => ({ ok: false, message })));
    }
    addStep(task, { type: 'thinking', label: task.verification.passed ? '成果验收通过' : '部分完成，仍有待核对事项', content: task.verification.checks.map(check => `${check.path ? check.path + '：' : ''}${check.message}`).join('\n') });
    if (task._workflow) { task._workflow.phase = 'done'; await saveWorkflow(task, task._workflow); }
    task.status = "completed";
    updateCheckpoint(task, { node: "completed", canResume: false });
  } catch (err: any) {
    if (!isTaskCancelled(task)) {
      task.status = err?.code === 'TOOL_CANCELLED' ? 'cancelled' : err instanceof TaskEvidenceError || err instanceof WorkflowBlockedError ? 'blocked' : 'failed';
      if (task._workflow) {
        const budgetExhausted = err instanceof WorkflowBlockedError && err.code === 'EVIDENCE_INSUFFICIENT';
        const recoverable = task.status !== "cancelled" && !task._workflow.pending?.mutating && !budgetExhausted;
        task.workflow = { ...workflowView(task._workflow), recoverable, failure: { phase: task._workflow.phase, code: err?.code || 'TASK_STAGE_FAILED', message: err?.message || String(err), recoverable } };
        if ((budgetExhausted || !task.result.trim()) && task._workflow.draft.trim()) task.result = task._workflow.draft;
      }
      updateCheckpoint(task, { node: task.status, canResume: !!task.workflow?.recoverable });
      addStep(task, { type: 'error', label: task.status === 'cancelled' ? '工具调用已取消' : err instanceof TaskEvidenceError || err instanceof WorkflowBlockedError ? '需要继续处理' : '任务执行失败', content: err?.message || String(err) });
    }
  } finally {
    attempt.endedAt = Date.now();
    releaseSlot(task.id);
    if (activeRuns.get(task.id) === controller) activeRuns.delete(task.id);
    saveTasks();
    pushUpdate(task);
    if (task.scheduleId && !isShutdownPending() && Notification?.isSupported()) {
      const body = task.status === 'completed' ? '任务已完成，可在资料空间查看。' : '任务未完成，请在任务中心查看。';
      try { new Notification({ title: 'Sage 定时任务', body }).show(); }
      catch (error) { writeAppLog('warn', 'schedules', '无法显示任务通知', String(error)); }
    }
  }
}

// ─── OpenAI-compatible 执行路径（推荐，支持 Function Calling）────────────────

function workflowView(state: WorkflowState): TaskWorkflowView {
  return { version: 2, phase: state.phase, calls: state.calls, searches: state.searches, round: state.round, recoverable: !state.pending?.mutating, updatedAt: Date.now() };
}
async function saveWorkflow(task: Task, state: WorkflowState): Promise<void> {
  taskSignal(task);
  task._workflow = state;
  task.workflow = workflowView(state);
  updateCheckpoint(task, { node: state.phase, round: state.round, toolCallCount: state.calls, canResume: !state.pending?.mutating });
  saveTasks();
  await flushTaskWrites();
  taskSignal(task);
  pushUpdate(task);
}
async function runTaskWithOpenAI(task: Task, model: string, provider: import("./storage").ModelProvider, attempt: TaskAttempt): Promise<void> {
  const { getOnlineSettings } = await import('./agent');
  const settings = connection(provider, getOnlineSettings());
  const { onlineProfiles, activeOnlineProfileId } = getModelSettingsSnapshot();
  const activeProfile = onlineProfiles?.find(p => p.id === activeOnlineProfileId);
  if (task.modelSelection?.provider === 'openai-compatible' && (!activeProfile || !enabledProfileModels(activeProfile).includes(model)))
    throw new Error('所选模型已从配置中移除，请编辑任务或定时计划重新选择。');
  if (provider === 'ollama') attempt.modelSelection = { provider, model };
  else if (activeOnlineProfileId) attempt.modelSelection = { provider, model, profileId: activeOnlineProfileId };
  const { modelThinkingLevel } = await import('../shared/modelAvailability');
  const thinkingLevel = provider === "ollama" ? undefined : modelThinkingLevel(activeProfile, model);
  const state = task._workflow ?? newWorkflow();
  task._workflow = state;
  const evidence = task.evidence ?? (task.evidence = []);
  const presentation = deckIntent(task.prompt);
  const deliverDeck = async (context?: string) => {
    if (task.outputFiles.some(file=>file.endsWith('.pptx'))) return;
    const { produce } = await import('./runtime/presentation/engine');
    state.phase = context ? 'delivering' : 'working';
    state.deck ??= { slides: [] };
    const output = await produce({
      prompt: task.prompt, model: { settings, model, thinkingLevel }, signal: taskSignal(task),
      context, checkpoint: state.deck, save: async () => { await saveWorkflow(task,state); await waitIfPaused(task); },
      progress: label => addStep(task, { type:'thinking', label, content: '' }),
      web: async (name,args) => {
        await waitIfPaused(task);
        const receipt = await executeTaskTool(task,name,args);
        if (receipt.status==='cancelled') throw new WorkflowBlockedError('已取消工具调用。','TOOL_CANCELLED');
        return receipt.result;
      },
      deliver: async (args,signal) => {
        state.phase = 'delivering';
        await waitIfPaused(task);
        await saveWorkflow(task,state);
        const receipt = await executeTaskTool(task,'generate_pptx',args,{
          signal, timeoutMs:300000, beforeInvoke:async()=>{
            state.pending = { id:'deliver:pptx',name:'generate_pptx',mutating:true };
            await saveWorkflow(task,state);
          },
        });
        delete state.pending;
        await saveWorkflow(task,state);
        if (receipt.status === 'cancelled') throw new WorkflowBlockedError('工具调用已取消。','TOOL_CANCELLED');
        return receipt.result;
      },
    });
    task.result = state.draft = context || output.summary;
    task.evidenceIssues = output.warnings;
    addStep(task,{type:'output',label:'演示文稿',content:task.result});
  };
  if (presentation && !task.strategy?.evidenceRequired && !state.pending) return deliverDeck();
  const result = await runWorkflow(state, {
    signal: taskSignal(task),
    system: () => [buildTaskSystemPrompt(task.prompt, task.strategy), answerPrompt(task.prompt, model)].filter(Boolean).join('\n'),
    planPrompt: buildTaskPlanPrompt(task.prompt),
    originalPrompt: task.prompt,
    needsEvidence: () => !!task.strategy?.evidenceRequired,
    model: (messages, tools, maxTokens, signal, onActivity) => invokeTaskModel(task, { signal, onActivity, onContent: () => {}, settings, model, messages, maxTokens, preserveMessages: true,
      thinkingLevel,
      tools: tools ? getTaskToolDefinitions() : undefined,
      onRetry: notice => {
        addStep(task, { type: 'thinking', label: '连接恢复中', content: `${state.phase}：${notice.reason}；${notice.delayMs}ms 后重试（${notice.attempt}/${notice.limit}），服务：${notice.endpoint}` });
        writeAppLog('warn', 'task-model', '模型请求准备重试', { taskId: task.id, phase: state.phase, ...notice });
      },
    }),
    acceptPlan: raw => {
      const { domains, mode, plan } = parsePlan(raw);
      task.strategy = resolveTaskStrategy(task.prompt, new Date(), domains, mode);
      const question = /^INPUT_REQUIRED:\s*([\s\S]+)/i.exec(plan)?.[1];
      if (question) {
        addStep(task, { type: 'thinking', label: '自动处理信息缺口', content: question });
        return '1. 检查任务中已有资料与可访问来源。\n2. 自行检索可获得的信息，明确范围和假设，不编造缺失材料。\n3. 完成可执行部分，无法完成的部分列出限制，不要求用户输入。';
      }
      addStep(task, { type: 'thinking', label: '目标与处理方式', content: describeTaskStrategy(task.strategy) });
      return plan;
    },
    limits: () => (task.strategy ?? resolveTaskStrategy(task.prompt)).budget,
    execute: (name, args, signal) => executeTaskTool(task, name, args, { signal }),
    validateTool: (name, args) => {
      if (!['write_file', 'append_file', 'write_json', 'insert_into_file', 'replace_in_file', 'replace_regex_in_file'].includes(name)) return null;
      const issues = evaluateTaskEvidence(task.strategy!, evidence, typeof args.content === 'string' ? args.content : undefined);
      return issues.length ? `尚不能写入最终内容：${issues.join('；')}` : null;
    },
    recordTool: (name, _args, result) => {
      if (name !== 'fetch_url') return;
      const item = collectTaskEvidence(result, task.strategy!);
      if (item && !evidence.some(existing => existing.url === item.url)) evidence.push(item);
    },
    check: answer => {
      const question = /^INPUT_REQUIRED:\s*([\s\S]+)/i.exec(answer.trim())?.[1];
      if (question) {
        task.evidenceIssues = ['缺少原始材料或必要条件：' + question];
        return task.evidenceIssues;
      }
      const issues = evaluateTaskEvidence(task.strategy!, evidence, answer);
      task.evidenceIssues = issues;
      return issues;
    },
    collect: workflow => task.artifactRequirements?.requireFile && evaluateTaskEvidence(task.strategy!, evidence).length
      ? fallbackResearchCalls(workflow, task.prompt) : [],
    canDeliver: answer => task.artifactRequirements?.requireFile && task.strategy?.evidenceRequired
      ? task.evidenceIssues?.length ? task.evidenceIssues : evaluateTaskEvidence(task.strategy, evidence, answer) : [],
    limitedResult: issues => `## 任务结果与限制\n\n自动补查与核对已结束，本次仅交付可确认的资料和缺口，不提供未经核实的结论。\n\n### 未解决事项\n${issues.map(issue => `- ${issue}`).join('\n')}\n\n### 已取得的原文资料\n${evidence.length ? evidence.map(item => `- [${item.title}](${item.url})（已抓取正文，发布日期及适用条件仍需核对）`).join('\n') : '未取得可供核对的原文资料。'}\n\n未核实草稿未纳入结论。本次结果覆盖范围有限，无需补充输入。`,
    deliver: async answer => {
      task.result = answer;
      if (presentation && slideCount(task.prompt)) await deliverDeck(answer);
      else await ensureTaskArtifacts(task, evidence);
    },
    save: state => saveWorkflow(task, state),
    event: (type, label, content) => addStep(task, { type, label, content }),
    ready: async () => { await waitIfPaused(task); taskSignal(task); },
  });
  task.result = result;
  if (!task.result.trim() && task.outputFiles.length === 0) throw new WorkflowBlockedError('已有工作已保存，但尚未形成可交付结果。可以继续整理。', 'NO_DELIVERABLE');
  addStep(task, { type: 'output', label: '任务成果', content: result });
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
