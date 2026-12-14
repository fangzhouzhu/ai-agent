import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { ChatOllama } from '@langchain/ollama';
import { HumanMessage, SystemMessage, AIMessage } from '@langchain/core/messages';
import { currentProjectRoot, currentProjectChanges } from './runtime/projectContext';
import { assertWorkspaceAccess } from './runtime/workspaces';
import { isToolAllowed } from './runtime/toolPermissions';
import { runProjectScript } from './runtime/projectScriptRunner';
import { buildCompatibleUserContent, invokeOpenAICompatibleChat, type CompatibleMessage, type ImageAttachment } from './openaiCompatible';
import type { ToolApprovalRequest } from './runtime/ToolExecutor';
import type { ChatMessage } from './agent';
import type { ModelProvider, OnlineProviderSettings } from './storage';
import type { ProjectScriptResult } from '../shared/projectScripts';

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

const SCRIPT_PROMPT = `你在当前代码项目中执行编程任务。使用普通文本对话生成 Node.js 脚本，不使用 Function Calling 或工具调用 JSON。
每次需要读取、搜索或修改文件时，只输出一个语言标注为 javascript 的完整 Markdown 代码块，代码块闭合后系统会执行，并把真实输出作为下一条消息交还给你。已信任且具有写入授权的项目会自动执行，无需重复确认。每轮只输出一个脚本，不要提前声称执行成功。任务确实完成后才输出简洁中文总结，不再输出脚本。
脚本可使用 require('fs')、require('fs/promises') 和 require('path')；也支持 import 与顶层 await。可用同步或 promises 文件方法：readFile、writeFile、appendFile、readdir、stat、mkdir、unlink、rename、copyFile，同步方法名加 Sync；existsSync 可用。只支持 UTF-8 文本，readFileSync(path,'utf8') 返回字符串；readdirSync(dir,{withFileTypes:true}) 返回有 isDirectory/isFile 方法的条目。
console.log 输出供你查看，最多保留约64KiB；不要输出整个大型文件，先搜索并显示相关行与上下文。单个文件限1MiB。递归搜索跳过 .git、node_modules、dist、out、build 和隐藏目录；不要猜测不存在的路径。
process.cwd() 是当前项目根目录。文件读写通过受控接口执行，保留目录授权、JS/TS语法检查和改动卡片；不支持 shell、child_process、外部命令或第三方模块，不能声称运行过构建或测试。
先理解 AGENTS.md 和实际实现，再定位 JSX、样式或窗口配置。400x 等尺寸按400px需求理解，不做数学计算。不能在 import 中给组件添加属性，不能仅添加注释就说完成。替换前检查目标片段存在并匹配预期位置，修改后回读核对。
脚本失败时依据真实错误修正，不要原样重复运行；用户拒绝执行时停止。只读分析问题不修改文件。`;

export function extractProjectScript(text: string): string | null {
  const content = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  const blocks = [...content.matchAll(/(?:^|\n)\u0060\u0060\u0060(?:javascript|js|node|nodejs|cjs|typescript|ts)[ \t]*\r?\n([\s\S]*?)\r?\n\u0060\u0060\u0060(?=\s|$)/gi)];
  if (blocks.length > 1) throw new Error('每轮只输出一个完整的 Node.js 脚本。');
  if (blocks.length) return blocks[0][1].trim() || null;
  const taggedBlocks = [...content.matchAll(/<(javascript|js|node|nodejs|cjs|typescript|ts)>([\s\S]*?)<\/\1>/gi)];
  if (taggedBlocks.length > 1) throw new Error('每轮只输出一个完整的 Node.js 脚本。');
  const tagged = taggedBlocks[0];
  return tagged?.[0] === content ? tagged[2].trim() || null : null;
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
    { role: 'system', content: `${options.systemPrompt}\n\n${SCRIPT_PROMPT}\n当前项目：${root}\n${projectContext(root)}` },
    ...options.history.slice(-8).map(item => ({ role: item.role, content: item.content })),
    { role: 'user', content: buildCompatibleUserContent(options.message, options.attachments) },
  ];
  const llm = options.provider === 'ollama' ? new ChatOllama({ model: options.model, baseUrl: 'http://localhost:11434' }) : null;
  let corrections = 0, failures = 0, budget = 4096, reason = '', completedScripts = 0, fileActions = 0;
  const directoryTask = /(创建|新建|移动|重命名).*(目录|文件夹)|\bcreate\b.*\b(?:directory|folder)\b/i.test(options.message);
  const failedScripts = new Set<string>();
  const finish = (text: string) => { options.onToken(text); return text; };
  for (let round = 0; round < 10; round++) {
    options.signal?.throwIfAborted();
    const response = llm ? await (async () => {
      const result = await llm.invoke(messages.map(item => item.role === 'system' ? new SystemMessage(item.content as string) : item.role === 'assistant' ? new AIMessage(item.content as string) : new HumanMessage({ content: item.content ?? '' })), { signal: options.signal });
      return { content: typeof result.content === 'string' ? result.content : '', finishReason: undefined as string | undefined };
    })() : await invokeOpenAICompatibleChat({ settings: options.settings, model: options.model, messages, maxTokens: budget, preserveMessages: true, signal: options.signal });
    options.signal?.throwIfAborted();
    messages.push({ role: 'assistant', content: response.content });
    let script: string | null = null;
    try { script = extractProjectScript(response.content); } catch (error) { reason = (error as Error).message; }
    if (response.finishReason === 'length') { budget = 8192; reason = '模型脚本输出被截断，未执行不完整脚本。'; script = null; }
    if (!script) {
      const answer = response.content.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
      const plainAnswer = answer && response.finishReason !== 'length' && !/\u0060\u0060\u0060|<\/?(?:javascript|js|node|nodejs|cjs|typescript|ts)\b/i.test(answer);
      if (plainAnswer && (!editing || (currentProjectChanges()?.size ?? 0) > 0 || (directoryTask && fileActions > 0))) return finish(answer);
      if (plainAnswer && completedScripts > 0 && /无需修改|不需要修改|无需更改|没有必要修改/.test(answer)) return finish(`本轮未修改项目文件。\n${answer}`);
      if (++corrections > 2) break;
      messages.push({ role: 'user', content: `${reason || '尚未产生实际文件改动。'} 请只输出一个完整的 javascript 脚本代码块，使用 fs 读取实际代码并落实需求；本轮不用函数调用，也不用 PowerShell。` });
      continue;
    }
    const key = createHash('sha256').update(script.trim()).digest('hex');
    if (failedScripts.has(key)) { reason = '模型重复生成相同的失败脚本，已停止重复执行。'; break; }
    options.onToolCall('run_project_script', { language: 'javascript', script });
    let result: ProjectScriptResult;
    try { result = await runProjectScript(script, { signal: options.signal, confirm: options.confirmTool, readOnly: !editing }); }
    catch (error) { result = { status: options.signal?.aborted ? 'cancelled' : 'failed', output: '', error: (error as Error).message, durationMs: 0 }; }
    options.onToolResult('run_project_script', JSON.stringify(result));
    fileActions += result.fileActions ?? 0;
    options.signal?.throwIfAborted();
    if (result.status === 'cancelled') return finish(`脚本执行已取消。${(currentProjectChanges()?.size ?? 0) > 0 ? '此前的文件改动可在下方查看和撤销。' : fileActions > 0 ? '此前已执行文件操作，请检查脚本输出。' : '本轮未修改项目文件。'}`);
    messages.push({ role: 'user', content: `系统实际执行结果：\n状态：${result.status}\n输出：\n${result.output || '（无输出）'}\n${result.error ? `错误：${result.error}\n` : ''}当前实际改动文件数：${currentProjectChanges()?.size ?? 0}。继续处理尚未完成的步骤；已完成时用中文说明修改和验证范围。` });
    if (result.status === 'failed') {
      failedScripts.add(key); reason = result.error || '脚本执行失败。';
      if (++failures >= 3) break;
    } else { completedScripts++; corrections = 0; reason = ''; }
  }
  const changed = currentProjectChanges()?.size ?? 0;
  return finish(`${changed ? `本轮已改动 ${changed} 个文件，任务尚未完整完成。` : '本轮尚未产生项目文件改动。'}${reason || '模型未生成有效的执行脚本，或已达到执行轮数限制。'}请查看脚本输出和实际文件差异。`);
}
