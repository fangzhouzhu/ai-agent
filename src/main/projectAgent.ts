import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { ChatOllama } from '@langchain/ollama';
import { HumanMessage, SystemMessage, AIMessage } from '@langchain/core/messages';
import { currentProjectRoot, currentProjectChanges } from './runtime/projectContext';
import { assertWorkspaceAccess } from './runtime/workspaces';
import { isToolAllowed } from './runtime/toolPermissions';
import { runProjectCommand } from './runtime/projectCommandRunner';
import { buildCompatibleUserContent, invokeOpenAICompatibleChat, type CompatibleMessage, type ImageAttachment } from './openaiCompatible';
import { executeTool, type ToolApprovalRequest } from './runtime/ToolExecutor';
import { runWithSignal } from './runtime/async';
import type { ChatMessage } from './agent';
import type { ModelProvider, OnlineProviderSettings } from './storage';
import type { ProjectCommandResult } from '../shared/projectCommands';

export function isProjectEditRequest(message: string, history: ChatMessage[] = []): boolean {
  const text = message.trim();
  if (/^(继续|接着|继续处理|继续修改|重试|再试一次|continue|retry)[。！!\s]*$/i.test(text)) {
    const previous = [...history].reverse().find(item => item.role === 'user' && item.content.trim() !== text);
    return previous ? isProjectEditRequest(previous.content) : false;
  }
  if (/^(不要|不用|别|无需|先别|仅解释|只解释|如何|怎么|怎样|为什么|解释|介绍|what\b|how\b|why\b)/i.test(text)) return false;
  if (/(?:固定|统一)(?:为|成|到)?\s*\d+(?:\.\d+)?\s*(?:px\b|rem\b|em\b|%|像素)/i.test(text)) return true;
  return /(修改|改为|改成|改到|改一下|改下|调到|调成|写一个|写一段|修复|调整|设置|设为|增加|添加|新增|实现|开发|编写|重构|美化|优化|删除|移除|替换|去掉|创建|新建|没有居中|没居中|不生效|报错|有问题|不一致|fix\b|implement\b|change\b|update\b|add\b|remove\b|refactor\b|create\b|set\b)/i.test(text);
}

const COMMAND_PROMPT = `你是当前项目的编程代理。使用命令检查、修改和验证项目，不生成或运行临时 JavaScript、Python 或其他脚本。
每轮执行前可写一行面向用户的简短工作说明，说明下一步做什么。随后输出一个完整的独立命令代码块。检查和验证使用 powershell（Windows）或 sh（其他平台）代码块，系统会在项目根目录运行命令并返回真实结果。Windows 上优先用 rg、Get-Content -Encoding utf8、git 和 npm.cmd。只读请求不修改文件。
修改现有文件用 project-edit 代码块，内容为 JSON 对象 {"filePath":"相对路径","searchText":"唯一的原文及必要上下文","replaceText":"替换文本"}。新建文件用 project-write 代码块，内容为 JSON 对象 {"filePath":"相对路径","content":"完整内容"}。这两条项目命令会生成可预览和撤销的改动记录。不要用终端绕过文件编辑命令。
简单的单文件任务优先交付精简、可用的版本，一次用 project-write 写入。如果下面已提供目录和 AGENTS.md，且足够确定新文件的位置，直接写入，无需再次列目录。只有预计无法在一轮内输出或输出被截断时才分段，每轮输出一个 project-write-part 代码块，内容为 JSON 对象 {"filePath":"相对路径","index":1,"content":"这一段的原文","final":false}。每段建议 1000 到 3000 字符，同一文件从 1 开始连续编号。每段在行尾或其他自然边界断开，content 中保留应有的换行。系统按原文无分隔拼接。最后一段设 final 为 true，系统才创建文件。已收到的段不要重复发送。
包含 3D 场景、动画或较长内嵌代码的网页请从第一段开始用 project-write-part，按页面结构、场景初始化、交互和渲染等自然边界分段。
先读相关代码，根据真实结果安排下一步。按用户要求和 AGENTS.md 核对改动。失败时修正命令，遇到用户拒绝时停止。任务完成时直接用中文总结改动和实际运行的检查。`;

export function parseProjectCommand(text: string) {
  const content = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  const blocks = [...content.matchAll(/(?:^|\n)\u0060\u0060\u0060(bash|sh|powershell|pwsh|shell|project-edit|project-write|project-write-part)[ \t]*\r?\n([\s\S]*?)\r?\n\u0060\u0060\u0060(?=\s|$)/gi)];
  if (blocks.length > 1) throw new Error('每轮只输出一个完整的终端命令。');
  if (blocks.length) {
    const block = blocks[0];
    if (!block[2].trim() || content.slice((block.index ?? 0) + block[0].length).trim()) return null;
    return { kind: block[1].toLowerCase(), command: block[2].trim(), note: content.slice(0, block.index).trim().split('\n')[0].slice(0, 200) };
  }
  const taggedBlocks = [...content.matchAll(/<(bash|sh|powershell|pwsh|shell)>([\s\S]*?)<\/\1>/gi)];
  if (taggedBlocks.length > 1) throw new Error('每轮只输出一个完整的终端命令。');
  const tagged = taggedBlocks[0];
  return tagged?.[0] === content && tagged[2].trim() ? { kind: tagged[1].toLowerCase(), command: tagged[2].trim(), note: '' } : null;
}

const MAX_WRITE_PARTS = 16;
const MAX_WRITE_BYTES = 64 * 1024;
const MODEL_ROUND_TIMEOUT_MS = 90_000;
type ProjectDraft = { filePath: string; parts: string[]; bytes: number };

// Keep only complete lines from a truncated new-file string. Never repair or
// execute a partial shell command, edit, or JSON escape.
function recoverWritePrefix(text: string): ProjectDraft | undefined {
  const clean = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  const match = /^(?:[^\n]*\n)?\u0060{3}project-write\s*\{\s*"filePath"\s*:\s*("(?:[^"\\]|\\.)*")\s*,\s*"content"\s*:\s*"((?:[^"\\]|\\.)*)\\?$/i.exec(clean);
  if (!match) return;
  try {
    const filePath = assertWorkspaceAccess(JSON.parse(match[1]), 'write');
    if (fs.existsSync(filePath)) return;
    const end = match[2].lastIndexOf('\\n');
    if (end < 0) return;
    const prefix: string = JSON.parse('"' + match[2].slice(0, end + 2) + '"');
    const bytes = Buffer.byteLength(prefix);
    if (!prefix.endsWith('\n') || bytes >= MAX_WRITE_BYTES) return;
    return { filePath, parts: [prefix], bytes };
  } catch {
    return;
  }
}

function stageProjectPart(command: string, draft?: ProjectDraft) {
  const part = JSON.parse(command);
  if (!part || typeof part.filePath !== 'string' || typeof part.content !== 'string' || !part.content.length || typeof part.final !== 'boolean') {
    throw new Error('分段需要 filePath、index、非空 content 和布尔值 final。');
  }
  const filePath = assertWorkspaceAccess(part.filePath, 'write');
  if (fs.existsSync(filePath)) throw new Error('目标文件已存在，请使用 project-edit。');
  if (draft && draft.filePath !== filePath) throw new Error('请先完成当前文件的所有分段。');
  const index = (draft?.parts.length ?? 0) + 1;
  if (part.index !== index) throw new Error(`下一段编号应为 ${index}，请勿重复已接收的内容。`);
  const partBytes = Buffer.byteLength(part.content);
  const bytes = (draft?.bytes ?? 0) + partBytes;
  if (partBytes > 8192) throw new Error('单段不能超过 8 KiB，请缩短本段并保留相同编号。');
  if (bytes > MAX_WRITE_BYTES || (index >= MAX_WRITE_PARTS && !part.final)) throw new Error('已达到单个文件的分段写入上限。');
  return { draft: { filePath, parts: [...(draft?.parts ?? []), part.content as string], bytes }, final: part.final as boolean };
}

function projectContext(root: string): string {
  const parts: string[] = [];
  if (isToolAllowed('list_directory')) {
    const target = assertWorkspaceAccess(root);
    parts.push('项目根目录：\n' + fs.readdirSync(target, { withFileTypes: true }).slice(0, 100).map(entry => `${entry.isDirectory() ? '[dir]' : '[file]'} ${entry.name}`).join('\n'));
  }
  const instructions = path.join(root, 'AGENTS.md');
  if (isToolAllowed('read_file') && fs.existsSync(instructions)) {
    const checked = assertWorkspaceAccess(instructions);
    if (fs.statSync(checked).size <= 64_000) parts.push('项目 AGENTS.md：\n' + fs.readFileSync(checked, 'utf8'));
  }
  return parts.join('\n\n');
}

// A new standalone page in an empty project needs no shell or encoded file command.
function canCreateIndexPage(root: string, message: string) {
  if (!/(创建|新建|生成|写一个|做一个|create\b|build\b)/i.test(message) || !/\bhtml\b/i.test(message)) return false;
  if (/[\\/]|\.html?\b|目录|文件夹|命名|保存到|只(?:要|给|输出|展示)|不(?:要|用|需)|多个|分别|测试|运行|部署|提交|推送|\b(?:test|run|commit|push)\b/i.test(message)) return false;
  if (!['list_directory', 'write_file', 'read_file'].every(isToolAllowed)) return false;
  return fs.readdirSync(assertWorkspaceAccess(root)).every(name => name === '.git');
}

const PAGE_PROMPT = '在空项目中创建独立的 index.html。直接返回完整的 HTML 文档，从 <!doctype html> 开始，到 </html> 结束。可使用一个 html 代码块。应用会自动保存并回读。无需命令、JSON、分析或说明。保证代码精简可用。';

function readPage(text: string) {
  const visible = text.replace(/^\s*<think>[\s\S]*?<\/think>/i, '').trim();
  const fenced = /(?:^|\n)\u0060{3}html[ \t]*\r?\n([\s\S]*?)(?:\r?\n\u0060{3}(?=\s|$)|$)/i.exec(visible);
  return (fenced?.[1] ?? visible).trim();
}

export async function chatWithProjectAgent(options: {
  history: ChatMessage[]; message: string; systemPrompt: string;
  provider: ModelProvider; model: string; settings: OnlineProviderSettings;
  attachments: ImageAttachment[]; signal?: AbortSignal;
  onToken: (token: string) => void;
  onToolCall: (name: string, args: unknown) => void;
  onToolResult: (name: string, result: string) => void;
  confirmTool?: (request: ToolApprovalRequest) => Promise<boolean>;
}): Promise<string> {
  const root = currentProjectRoot();
  if (!root) throw new Error('项目编程缺少当前项目目录。');
  const editing = isProjectEditRequest(options.message, options.history);
  const page = editing && canCreateIndexPage(root, options.message);
  let pagePrefix = '';
  const messages: CompatibleMessage[] = [
    { role: 'system', content: page ? `${options.systemPrompt}\n\n${PAGE_PROMPT}` : `${options.systemPrompt}\n\n${COMMAND_PROMPT}\n终端：${process.platform === 'win32' ? 'Windows PowerShell' : 'POSIX sh'}\n当前项目：${root}\n${projectContext(root)}` },
    ...options.history.slice(-8).map(item => ({ role: item.role, content: item.content })),
    { role: 'user', content: buildCompatibleUserContent(options.message, options.attachments) },
  ];
  const llm = options.provider === 'ollama' ? new ChatOllama({ model: options.model, baseUrl: 'http://localhost:11434' }) : null;
  let corrections = 0, failures = 0, budget = page ? 8192 : 4096, reason = '', completedCommands = 0, completedTerminal = false;
  let draft: ProjectDraft | undefined;
  let acceptedParts = 0;
  const nextPart = () => draft ? `继续为 ${draft.filePath} 生成第 ${draft.parts.length + 1} 段。` : '新建长文件请从 project-write-part 第 1 段开始。';
  const failedCommands = new Set<string>();
  const finish = (text: string) => { options.onToken(text); return text; };
  for (let round = 0; round < 10 + acceptedParts; round++) {
    options.signal?.throwIfAborted();
    const startedAt = Date.now();
    const phase = page ? (pagePrefix ? '续写 index.html' : '生成 index.html') : draft ? `生成文件第 ${draft.parts.length + 1} 段` : '等待模型首个响应';
    options.onToolCall('project_model_round', { phase, startedAt });
    let lastUpdate = 0;
    const idle = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const resetIdle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => idle.abort(new Error('模型连续 90 秒没有返回新内容')), MODEL_ROUND_TIMEOUT_MS);
    };
    const report = (label: string) => options.onToolCall('project_model_progress', { startedAt, phase: label });
    const onProjectProgress = (characters: number) => {
      resetIdle();
      const now = Date.now();
      if (now - lastUpdate < 500) return;
      lastUpdate = now;
      const label = draft || page ? phase : '模型正在生成';
      report(characters ? label + ' · 已收到 ' + characters + ' 个字符' : '模型正在处理请求');
    };
    resetIdle();
    let response: { content: string; finishReason?: unknown };
    try {
      response = await runWithSignal(async signal => {
        if (!llm) return invokeOpenAICompatibleChat({
          settings: options.settings, model: options.model, messages, maxTokens: budget, preserveMessages: true, signal,
          onProjectProgress,
          onRetry: notice => report('连接重试中 · 第 ' + (notice.attempt + 1) + ' 次请求'),
        });
        const result = await llm.invoke(messages.map(item => item.role === 'system' ? new SystemMessage(item.content as string) : item.role === 'assistant' ? new AIMessage(item.content as string) : new HumanMessage({ content: item.content ?? '' })), { signal });
        return { content: typeof result.content === 'string' ? result.content : '', finishReason: result.response_metadata?.done_reason };
      }, {
        signal: options.signal ? AbortSignal.any([options.signal, idle.signal]) : idle.signal,
        timeoutMs: llm ? MODEL_ROUND_TIMEOUT_MS : 300_000, label: '本轮模型响应',
      });
    } catch (error) {
      const cancelled = options.signal?.aborted;
      const detail = error instanceof Error ? error.message : String(error);
      options.onToolResult('project_model_round', JSON.stringify({ status: cancelled ? 'cancelled' : 'failed', output: '', durationMs: Date.now() - startedAt }));
      options.signal?.throwIfAborted();
      reason = `${detail}。${draft ? '未收齐的文件没有写入。' : ''}`;
      draft = undefined;
      break;
    } finally {
      clearTimeout(timer);
    }
    options.onToolResult('project_model_round', JSON.stringify({ status: 'completed', output: '', durationMs: Date.now() - startedAt }));
    options.signal?.throwIfAborted();
    let action: ReturnType<typeof parseProjectCommand> = null;
    const truncated = response.finishReason === 'length';
    if (page) {
      const fragment = readPage(response.content);
      const startsPage = /^(?:<!doctype\s+html\s*>\s*)?<html\b/i.test(fragment);
      const html = startsPage ? fragment : pagePrefix + fragment;
      if (!truncated && /^(?:<!doctype\s+html\s*>\s*)?<html\b/i.test(html) && /<body\b[^>]*>[\s\S]*<\/body>\s*<\/html>$/i.test(html)) {
        action = { kind: 'project-write', command: JSON.stringify({ filePath: 'index.html', content: html }), note: '保存并回读 index.html' };
      } else {
        reason = '未收到完整的 HTML 文档，已停止写入。';
        if (++corrections > 3 || Buffer.byteLength(html) > MAX_WRITE_BYTES) break;
        const end = html.lastIndexOf('\n');
        if (truncated && (startsPage || pagePrefix) && end >= 0) pagePrefix = html.slice(0, end + 1);
        if (pagePrefix) {
          messages.push({ role: 'assistant', content: pagePrefix });
          messages.push({ role: 'user', content: '上文已保留到最后一个完整行。只输出紧接着的剩余 HTML 源码，保留缩进，不重复前文，不加代码围栏，写到 </html>。' });
        } else {
          messages.push({ role: 'user', content: PAGE_PROMPT + '请缩短实现，确保本次输出完整。' });
        }
        continue;
      }
    } else {
      try { action = parseProjectCommand(response.content); } catch (error) { reason = (error as Error).message; }
    }
    if (truncated) {
      budget = 8192;
      if (!draft && editing && isToolAllowed('write_file')) {
        draft = recoverWritePrefix(response.content);
        if (draft) {
          messages.push({ role: 'assistant', content: '\u0060\u0060\u0060project-write-part\n' + JSON.stringify({
            filePath: path.relative(root, draft.filePath), index: 1, content: draft.parts[0], final: false,
          }) + '\n\u0060\u0060\u0060' });
        }
      }
      reason = draft ? '模型输出截断，当前文件的分段尚未收齐。' : '模型命令输出被截断。';
      action = null;
    }
    if (action?.kind === 'project-write-part') {
      try {
        if (!editing || !isToolAllowed('write_file')) throw new Error('当前请求或智能体没有写入权限。');
        const part = stageProjectPart(action.command, draft);
        if (part.final) {
          messages.push({ role: 'assistant', content: response.content });
          action = { ...action, kind: 'project-write', command: JSON.stringify({ filePath: part.draft.filePath, content: part.draft.parts.join('') }) };
          draft = undefined;
        } else {
          draft = part.draft;
          // Give valid chunks time to finish without allowing unlimited model rounds.
          acceptedParts = Math.min(acceptedParts + 1, MAX_WRITE_PARTS);
          corrections = 0;
          reason = '';
          messages.push({ role: 'assistant', content: response.content });
          messages.push({ role: 'user', content: `已接收第 ${draft.parts.length} 段，文件尚未写入。${nextPart()}只输出下一段，不要重新发送完整文件。` });
          continue;
        }
      } catch (error) {
        reason = (error as Error).message;
        action = null;
      }
    } else if (draft && action) {
      reason = '当前文件仍在分段生成中。';
      action = null;
    } else if (action) {
      messages.push({ role: 'assistant', content: response.content });
    }
    if (!action) {
      const answer = response.content.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
      const plainAnswer = !draft && answer && !truncated && !/\u0060\u0060\u0060|<\/?(?:bash|sh|powershell|pwsh|shell|javascript|js|node|nodejs|typescript|ts)\b/i.test(answer);
      if (plainAnswer && (!editing || (currentProjectChanges()?.size ?? 0) > 0)) return finish(answer);
      if (plainAnswer && completedTerminal && /目录|文件夹/.test(options.message)) return finish(answer);
      if (plainAnswer && completedCommands > 0 && /无需修改|不需要修改|无需更改|没有必要修改/.test(answer)) return finish(`本轮未记录文件改动。\n${answer}`);
      if (++corrections > 2) break;
      const retry = draft
        ? nextPart() + ' 已保留上文完整行。只输出一个 project-write-part 代码块，接着上一段末尾续写，控制在 1000 到 2000 字符。'
        : truncated && editing
        ? `${nextPart()}每段控制在 1000 到 2000 字符。若是在修改现有文件，请用较短的 project-edit 分次替换。`
        : '请按要求输出一个完整的终端或项目编辑命令。';
      messages.push({ role: 'user', content: `${reason || '尚未记录文件改动。'} ${retry}` });
      continue;
    }
    const { kind, command, note } = action;
    const fileTool = kind === 'project-edit' ? 'replace_in_file' : kind === 'project-write' ? 'write_file' : null;
    const key = createHash('sha256').update(`${kind}\n${command}`).digest('hex');
    if (failedCommands.has(key)) { reason = '模型重复生成相同的失败命令，已停止重复执行。'; break; }
    options.onToolCall('run_project_command', { command: page ? 'project-write index.html' : fileTool ? `${kind} ${command}` : command, note });
    let result: ProjectCommandResult;
    const started = Date.now();
    try {
      if (fileTool) {
        if (!editing) throw new Error('只读请求不能编辑文件。');
        const args = JSON.parse(command);
        const writing = fileTool === 'write_file';
        const call = await executeTool(fileTool, writing ? { ...args, createOnly: true } : args, { signal: options.signal, confirm: options.confirmTool });
        const status = call.result.startsWith('已取消') ? 'cancelled' : /^(文件写入成功|文件内容替换成功)：/.test(call.result) ? 'completed' : 'failed';
        result = { status, output: call.result, durationMs: call.durationMs };
        if (writing && status === 'completed' && isToolAllowed('read_file')) {
          try {
            const filePath = assertWorkspaceAccess(args.filePath);
            const matches = fs.readFileSync(filePath).equals(Buffer.from(args.content, 'utf8'));
            result.output += matches ? '\n已回读，文件内容与生成内容一致。' : '\n回读内容与生成内容不一致，请检查文件。';
            if (!matches) result.status = 'failed';
          } catch (error) {
            result.status = 'failed';
            result.error = `文件已写入，但回读失败：${(error as Error).message}`;
          }
          result.durationMs = Date.now() - started;
        }
      } else {
        result = await runProjectCommand(command, { signal: options.signal, confirm: options.confirmTool });
        if (result.status === 'completed') completedTerminal = true;
      }
    }
    catch (error) { result = { status: options.signal?.aborted ? 'cancelled' : 'failed', output: '', error: (error as Error).message, durationMs: Date.now() - started }; }
    options.onToolResult('run_project_command', JSON.stringify(result));
    options.signal?.throwIfAborted();
    if (result.status === 'cancelled') return finish('命令执行已取消。');
    if (page) return finish(result.status === 'completed' ? '已创建 index.html，并回读确认文件内容一致。' : result.error || result.output);
    const modelOutput = result.output.length > 12_000 ? `${result.output.slice(0, 8000)}\n…（中段省略，可缩小命令范围）…\n${result.output.slice(-4000)}` : result.output;
    messages.push({ role: 'user', content: `终端实际执行结果：\n状态：${result.status}\nstdout / stderr：\n${modelOutput || '（无输出）'}\n${result.error ? `错误：${result.error}\n` : ''}本条命令耗时：${result.durationMs} ms；当前实际改动文件数：${currentProjectChanges()?.size ?? 0}。继续处理尚未完成的步骤；已完成时用中文说明改动和真实验证结果。` });
    if (result.status === 'failed') {
      failedCommands.add(key); reason = result.error || '命令执行失败。';
      if (++failures >= 3) break;
    } else { completedCommands++; corrections = 0; reason = ''; }
  }
  const changed = currentProjectChanges()?.size ?? 0;
  return finish(`${changed ? `本轮已改动 ${changed} 个文件，任务尚未完整完成。` : '本轮尚未产生项目文件改动。'}${reason || '模型未生成有效的终端命令，或已达到执行轮数限制。'}${draft ? '未收齐的文件没有写入。' : ''}`);
}
