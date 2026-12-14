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
先读相关代码，根据真实结果安排下一步。按用户要求和 AGENTS.md 核对改动。失败时修正命令，遇到用户拒绝时停止。任务完成时直接用中文总结改动和实际运行的检查。`;

export function parseProjectCommand(text: string) {
  const content = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  const blocks = [...content.matchAll(/(?:^|\n)\u0060\u0060\u0060(bash|sh|powershell|pwsh|shell|project-edit|project-write)[ \t]*\r?\n([\s\S]*?)\r?\n\u0060\u0060\u0060(?=\s|$)/gi)];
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
  const messages: CompatibleMessage[] = [
    { role: 'system', content: `${options.systemPrompt}\n\n${COMMAND_PROMPT}\n终端：${process.platform === 'win32' ? 'Windows PowerShell' : 'POSIX sh'}\n当前项目：${root}\n${projectContext(root)}` },
    ...options.history.slice(-8).map(item => ({ role: item.role, content: item.content })),
    { role: 'user', content: buildCompatibleUserContent(options.message, options.attachments) },
  ];
  const llm = options.provider === 'ollama' ? new ChatOllama({ model: options.model, baseUrl: 'http://localhost:11434' }) : null;
  let corrections = 0, failures = 0, budget = 4096, reason = '', completedCommands = 0, completedTerminal = false;
  const failedCommands = new Set<string>();
  const finish = (text: string) => { options.onToken(text); return text; };
  for (let round = 0; round < 10; round++) {
    options.signal?.throwIfAborted();
    const response = llm ? await (async () => {
      const result = await llm.invoke(messages.map(item => item.role === 'system' ? new SystemMessage(item.content as string) : item.role === 'assistant' ? new AIMessage(item.content as string) : new HumanMessage({ content: item.content ?? '' })), { signal: options.signal });
      return { content: typeof result.content === 'string' ? result.content : '', finishReason: undefined as string | undefined };
    })() : await invokeOpenAICompatibleChat({ settings: options.settings, model: options.model, messages, maxTokens: budget, preserveMessages: true, signal: options.signal });
    options.signal?.throwIfAborted();
    messages.push({ role: 'assistant', content: response.content });
    let action: ReturnType<typeof parseProjectCommand> = null;
    try { action = parseProjectCommand(response.content); } catch (error) { reason = (error as Error).message; }
    if (response.finishReason === 'length') { budget = 8192; reason = '模型命令输出被截断。'; action = null; }
    if (!action) {
      const answer = response.content.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
      const plainAnswer = answer && response.finishReason !== 'length' && !/\u0060\u0060\u0060|<\/?(?:bash|sh|powershell|pwsh|shell|javascript|js|node|nodejs|typescript|ts)\b/i.test(answer);
      if (plainAnswer && (!editing || (currentProjectChanges()?.size ?? 0) > 0)) return finish(answer);
      if (plainAnswer && completedTerminal && /目录|文件夹/.test(options.message)) return finish(answer);
      if (plainAnswer && completedCommands > 0 && /无需修改|不需要修改|无需更改|没有必要修改/.test(answer)) return finish(`本轮未记录文件改动。\n${answer}`);
      if (++corrections > 2) break;
      messages.push({ role: 'user', content: `${reason || '尚未记录文件改动。'} 请按要求输出一个完整的终端或项目编辑命令。` });
      continue;
    }
    const { kind, command, note } = action;
    const fileTool = kind === 'project-edit' ? 'replace_in_file' : kind === 'project-write' ? 'write_file' : null;
    const key = createHash('sha256').update(`${kind}\n${command}`).digest('hex');
    if (failedCommands.has(key)) { reason = '模型重复生成相同的失败命令，已停止重复执行。'; break; }
    options.onToolCall('run_project_command', { command: fileTool ? `${kind} ${command}` : command, note });
    let result: ProjectCommandResult;
    const started = Date.now();
    try {
      if (fileTool) {
        if (!editing) throw new Error('只读请求不能编辑文件。');
        const args = JSON.parse(command);
        if (fileTool === 'write_file' && typeof args.filePath === 'string' && fs.existsSync(assertWorkspaceAccess(args.filePath))) throw new Error('文件已经存在，请用 project-edit。');
        const call = await executeTool(fileTool, args, { signal: options.signal, confirm: options.confirmTool });
        const status = call.result.startsWith('已取消') ? 'cancelled' : /^(文件写入成功|文件内容替换成功)：/.test(call.result) ? 'completed' : 'failed';
        result = { status, output: call.result, durationMs: call.durationMs };
      } else {
        result = await runProjectCommand(command, { signal: options.signal, confirm: options.confirmTool });
        if (result.status === 'completed') completedTerminal = true;
      }
    }
    catch (error) { result = { status: options.signal?.aborted ? 'cancelled' : 'failed', output: '', error: (error as Error).message, durationMs: Date.now() - started }; }
    options.onToolResult('run_project_command', JSON.stringify(result));
    options.signal?.throwIfAborted();
    if (result.status === 'cancelled') return finish('命令执行已取消。');
    messages.push({ role: 'user', content: `终端实际执行结果：\n状态：${result.status}\nstdout / stderr：\n${result.output || '（无输出）'}\n${result.error ? `错误：${result.error}\n` : ''}本条命令耗时：${result.durationMs} ms；当前实际改动文件数：${currentProjectChanges()?.size ?? 0}。继续处理尚未完成的步骤；已完成时用中文说明改动和真实验证结果。` });
    if (result.status === 'failed') {
      failedCommands.add(key); reason = result.error || '命令执行失败。';
      if (++failures >= 3) break;
    } else { completedCommands++; corrections = 0; reason = ''; }
  }
  const changed = currentProjectChanges()?.size ?? 0;
  return finish(`${changed ? `本轮已改动 ${changed} 个文件，任务尚未完整完成。` : '本轮尚未产生项目文件改动。'}${reason || '模型未生成有效的终端命令，或已达到执行轮数限制。'}请查看命令输出和实际文件差异。`);
}
