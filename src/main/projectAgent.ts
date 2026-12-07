import * as fs from 'node:fs';
import * as path from 'node:path';
import { ChatOllama } from '@langchain/ollama';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { allTools } from './tools';
import { executeTool, type ToolApprovalRequest } from './runtime/ToolExecutor';
import { filterAllowedTools } from './runtime/toolPermissions';
import { currentProjectRoot } from './runtime/projectContext';
import { OPENAI_COMPATIBLE_TOOLS, buildCompatibleUserContent, invokeOpenAICompatibleChat, type CompatibleMessage, type CompatibleToolCall, type ImageAttachment } from './openaiCompatible';
import type { ChatMessage } from './agent';
import type { ModelProvider, OnlineProviderSettings } from './storage';

const FILE_TOOLS = new Set(['list_directory', 'read_file', 'read_json', 'read_csv', 'file_exists', 'path_stat', 'search_files', 'search_file_content', 'write_file', 'write_json', 'append_file', 'replace_in_file', 'replace_regex_in_file', 'insert_into_file', 'create_directory', 'copy_file', 'copy_directory', 'move_file', 'move_directory', 'delete_file']);
const EDIT_TOOLS = new Set(['write_file', 'write_json', 'append_file', 'replace_in_file', 'replace_regex_in_file', 'insert_into_file', 'create_directory', 'copy_file', 'copy_directory', 'move_file', 'move_directory', 'delete_file']);

export function isProjectEditRequest(message: string, history: ChatMessage[] = []): boolean {
  const text = message.trim();
  if (/^(继续|接着|继续处理|继续修改|重试|再试一次|continue|retry)[。！!\s]*$/i.test(text)) {
    const previous = [...history].reverse().find(item => item.role === 'user' && item.content.trim() !== text);
    return previous ? isProjectEditRequest(previous.content) : false;
  }
  if (/^(不要|不用|别|无需|先别|仅解释|只解释|如何|怎么|怎样|为什么|解释|介绍|what\b|how\b|why\b)/i.test(text)) return false;
  return /(修改|改为|改成|改到|改一下|修复|调整|设置|设为|增加|添加|新增|实现|开发|编写|重构|美化|优化|删除|移除|替换|去掉|创建|新建|没有居中|没居中|不生效|报错|有问题|不一致|fix\b|implement\b|change\b|update\b|add\b|remove\b|refactor\b|create\b|set\b)/i.test(text);
}

const PROJECT_PROMPT = `当前为项目编程会话。用户要求修改、设置、实现或修复功能时，直接操作当前项目代码，不能只复述需求、给教程或输出未写入文件的代码。
先读取项目目录、AGENTS.md、相关配置及实现文件，找到真实位置后再修改。进入子目录时检查适用的 AGENTS.md；保留用户已有改动。
文件路径必须来自目录列表或搜索结果，不要猜测文件名、组件目录或扩展名。读取遇到 ENOENT 时根据系统提供的文件搜索结果继续定位；候选不唯一时读取候选确认实现，不得随意选择并覆盖。
编辑 UI 时先定位实际 JSX 元素、CSS 选择器或窗口配置；import 中的组件名不是渲染节点，不能在导入声明里添加属性。replace_in_file 应提供包含上下文的唯一匹配片段，不能仅用 Input 等组件名替换。
replace_in_file 的必填参数是 filePath、searchText、replaceText。lineNumber、position、text 属于 insert_into_file，不能传给替换工具；仅添加“设置宽度”的注释不算实现界面需求。参数错误时修正参数，不要原样重试。
尺寸如 400x、400px、400 像素是界面需求，不能误作算式或调用计算器代替代码修改。代码里的天气、URL、时间等词也不是通用查询指令。
修改后回读文件核对，说明改动的文件、实际效果和验证范围。没有终端工具时不能声称运行了构建或测试。
只有文件工具成功执行才能报告已修改；工具失败、权限拒绝或用户取消时明确说明未完成。只读问题只需检查和回答，不强行修改文件。`;

export async function chatWithProjectAgent(options: {
  history: ChatMessage[]; message: string; systemPrompt: string;
  provider: ModelProvider; model: string; settings: OnlineProviderSettings;
  attachments: ImageAttachment[]; signal?: AbortSignal;
  onToken: (token: string) => void;
  onToolCall: (name: string, args: unknown) => void;
  onToolResult: (name: string, result: string) => void;
  confirmTool?: (request: ToolApprovalRequest) => Promise<boolean>;
}): Promise<string> {
  const { signal, onToken, onToolCall, onToolResult } = options;
  const root = currentProjectRoot();
  if (!root) throw new Error('项目编程缺少当前项目目录。');
  const editing = isProjectEditRequest(options.message, options.history);
  const permitted = filterAllowedTools(allTools, tool => tool.name).filter(tool => !editing || FILE_TOOLS.has(tool.name));
  const names = new Set(permitted.map(tool => tool.name));
  const compatibleTools = OPENAI_COMPATIBLE_TOOLS.filter(tool => names.has(tool.function.name));
  const llm = options.provider === 'ollama' ? new ChatOllama({ model: options.model, baseUrl: 'http://localhost:11434' }) : null;
  const bound = llm && (permitted.length ? llm.bindTools(permitted) : llm);
  const messages: CompatibleMessage[] = [
    { role: 'system', content: `${options.systemPrompt}\n\n${PROJECT_PROMPT}\n当前项目：${root}` },
    ...options.history.map(item => ({ role: item.role, content: item.content })),
    { role: 'user', content: buildCompatibleUserContent(options.message, options.attachments) },
  ];
  const changes: string[] = [];
  let lastFailure = '';
  let cancelled = false;
  let stoppedForFailures = '';
  let failureCount = 0;
  const failedCalls = new Map<string, string>();
  const failedTargets = new Map<string, number>();
  const missingPaths = new Set<string>();
  const recoveredPaths = new Set<string>();
  const searchedKeywords = new Set<string>();
  const run = async (name: string, args: Record<string, unknown>): Promise<string> => {
    signal?.throwIfAborted();
    if (stoppedForFailures) return `已停止工具执行：${stoppedForFailures}`;
    const normalizedPath = (value: string) => process.platform === 'win32' ? path.resolve(root, value).toLowerCase() : path.resolve(root, value);
    const signature = `${name}:${JSON.stringify(Object.fromEntries(Object.keys(args).sort().map(key => [key, ['filePath', 'dirPath', 'targetPath'].includes(key) && typeof args[key] === 'string' ? normalizedPath(args[key] as string) : args[key]])))}`;
    const target = args.filePath ?? args.dirPath ?? args.targetPath;
    const targetKey = `${name}:${typeof target === 'string' ? normalizedPath(target) : ''}`;
    const previousFailure = failedCalls.get(signature);
    if (previousFailure) {
      stoppedForFailures = `模型重复提交相同的失败请求，已拦截并停止重试。${previousFailure}`;
      return `已拦截重复失败请求：${previousFailure}。请勿原样重试。`;
    }
    onToolCall(name, args);
    let result: string;
    let failed = false;
    try {
      if (!names.has(name)) throw new Error(`当前项目任务不可使用工具：${name}。请使用项目文件工具完成需求。`);
      result = (await executeTool(name, args, { signal, confirm: options.confirmTool })).result;
    } catch (error) {
      signal?.throwIfAborted();
      result = `工具执行失败：${(error as Error).message}`;
      failed = true;
    }
    onToolResult(name, result);
    if (/^(已取消|用户取消)/.test(result)) cancelled = true;
    const firstLine = result.split('\n')[0];
    failed ||= /^(错误|拒绝|未授权|不允许|禁止|error\b|failed\b)|^[^:：]{0,32}失败[:：]|^文件中未找到/.test(firstLine);
    if (failed) {
      lastFailure = firstLine;
      failedCalls.set(signature, firstLine);
      failureCount++;
      const attempts = (failedTargets.get(targetKey) ?? 0) + 1;
      failedTargets.set(targetKey, attempts);
      if (attempts >= 3 || failureCount >= 6) stoppedForFailures = `工具请求反复失败，已停止本轮执行，避免继续无效重试。${firstLine}`;
    } else if (!cancelled) {
      failedTargets.delete(targetKey);
      // A successful filesystem mutation can make an earlier missing path or
      // failed match valid. New work must not be blocked by stale failures.
      if (EDIT_TOOLS.has(name) && /成功/.test(firstLine)) { failedCalls.clear(); failedTargets.clear(); }
    }
    if (cancelled) lastFailure = firstLine;
    if (['read_file', 'read_json', 'read_csv', 'path_stat', 'list_directory'].includes(name) && /\bENOENT\b|no such file|文件不存在|路径不存在/i.test(result)) {
      const target = args.filePath ?? args.dirPath;
      if (typeof target === 'string') missingPaths.add(target);
    }
    if (['read_file', 'read_json', 'read_csv'].includes(name) && /读取成功/.test(result.split('\n')[0]) && /\bENOENT\b|no such file|文件不存在|路径不存在/i.test(lastFailure)) lastFailure = '';
    return result;
  };
  const recoverMissingPaths = async () => {
    if (!names.has('search_files')) return;
    for (const target of missingPaths) {
      missingPaths.delete(target);
      if (recoveredPaths.has(target) || recoveredPaths.size >= 6) continue;
      recoveredPaths.add(target);
      const segments = target.replace(/\\/g, '/').split('/').filter(Boolean);
      const filename = segments.at(-1) ?? '';
      const stem = filename.replace(/\.[^.]+$/, '');
      const parent = segments.at(-2) ?? '';
      const keywords = [...new Set([stem, parent])].filter(value => value.length >= 2 && !/^(src|renderer|components|pages|app|index|main|project)$/i.test(value));
      let searched = false;
      for (const keyword of keywords.slice(0, 2)) {
        if (searchedKeywords.has(keyword.toLowerCase())) continue;
        searchedKeywords.add(keyword.toLowerCase());
        const args = { dirPath: '.', keyword };
        const id = `project_locate_${searchedKeywords.size}`;
        messages.push({ role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: 'search_files', arguments: JSON.stringify(args) } }] });
        messages.push({ role: 'tool', tool_call_id: id, content: await run('search_files', args) });
        searched = true;
      }
      if (searched) messages.push({ role: 'system', content: `读取路径 ${target} 不存在。上面是对当前项目执行的真实文件搜索结果；继续读取搜索命中的实际路径，不要重复猜测或把文件不存在当作权限不足。找不到时用 list_directory 或 search_file_content 继续定位。` });
    }
  };
  // Ground every project turn in the actual project, without general-purpose keyword pre-routing.
  const bootstrap: Array<{ name: string; args: Record<string, unknown> }> = [{ name: 'list_directory', args: { dirPath: '.' } }];
  if (fs.existsSync(path.join(root, 'AGENTS.md'))) bootstrap.push({ name: 'read_file', args: { filePath: 'AGENTS.md' } });
  for (let i = 0; i < bootstrap.length; i++) {
    const { name, args } = bootstrap[i];
    const id = `project_context_${i}`;
    messages.push({ role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
    messages.push({ role: 'tool', tool_call_id: id, content: await run(name, args) });
  }
  await recoverMissingPaths();
  let correctionCount = 0;
  let generationBudget = 4096;
  let stoppedForLength = false;
  for (let round = 0; round < 24; round++) {
    signal?.throwIfAborted();
    let response: { content: string; toolCalls: CompatibleToolCall[]; finishReason?: string };
    if (bound) {
      const nativeMessages = messages.map(item => {
        if (item.role === 'system') return new SystemMessage(item.content as string);
        if (item.role === 'tool') return new ToolMessage({ content: item.content as string, tool_call_id: item.tool_call_id! });
        if (item.role === 'assistant') return new AIMessage({ content: item.content as string || '', tool_calls: item.tool_calls?.map(call => ({ id: call.id, name: call.function.name, args: JSON.parse(call.function.arguments), type: 'tool_call' as const })) });
        return new HumanMessage({ content: item.content ?? '' });
      });
      const result = await bound.invoke(nativeMessages, { signal });
      response = { content: typeof result.content === 'string' ? result.content : '', toolCalls: (result.tool_calls ?? []).map((call, index) => ({ id: call.id || `project_${round}_${index}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })) };
    } else {
      response = await invokeOpenAICompatibleChat({ settings: options.settings, model: options.model, messages, tools: compatibleTools, maxTokens: generationBudget, signal });
    }
    signal?.throwIfAborted();
    stoppedForLength = response.finishReason === 'length';
    if (!response.toolCalls.length) {
      if ((editing && !changes.length) || stoppedForLength) {
        if (correctionCount >= 2) break;
        correctionCount++;
        if (stoppedForLength) generationBudget = 8192;
        messages.push({ role: 'assistant', content: response.content || '' }, { role: 'user', content: stoppedForLength
          ? '上一轮输出达到长度上限，尚未完整完成任务。请继续执行，缩短说明；编辑时优先用 replace_in_file 进行小范围替换，避免输出整个文件。不要重做已经成功的修改。'
          : '当前只完成了读取，尚未执行任何成功的项目文件修改。这不是任务完成状态。请根据已读取的代码，使用 search_file_content 定位目标组件及其样式，读取相关实现，再用 replace_in_file 落实需求。每次只做一个小步骤；不能用复述、计算或示例代替修改。如果确实无法继续，请说明具体原因。' });
        continue;
      }
      const text = response.content?.trim() || (changes.length ? `已执行文件修改：${changes.join('、')}。请检查修改结果；尚未运行构建或测试。` : '已检查项目，模型未提供回答。');
      onToken(text);
      return text;
    }
    messages.push({ role: 'assistant', content: response.content || '', tool_calls: response.toolCalls });
    const readback: string[] = [];
    for (const call of response.toolCalls) {
      let result: string;
      try {
        const args = JSON.parse(call.function.arguments);
        if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('参数必须为 JSON 对象');
        result = await run(call.function.name, args);
        if (EDIT_TOOLS.has(call.function.name) && /成功/.test(result.split('\n')[0]) && !/失败|取消|拒绝/.test(result.split('\n')[0])) {
          const target = args.filePath ?? args.destinationPath ?? args.dirPath ?? args.path;
          changes.push(typeof target === 'string' ? target : call.function.name);
          if (typeof args.filePath === 'string' && call.function.name !== 'delete_file' && names.has('read_file')) readback.push(args.filePath);
        }
      } catch (error) {
        signal?.throwIfAborted();
        result = `工具参数无效：${(error as Error).message}`;
        lastFailure = result;
        failureCount++;
        const key = `${call.function.name}:invalid-json`;
        const attempts = (failedTargets.get(key) ?? 0) + 1;
        failedTargets.set(key, attempts);
        if (attempts >= 3 || failureCount >= 6) stoppedForFailures = `模型反复提交无效工具参数，已停止本轮执行。${result}`;
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: result });
    }
    for (const [index, filePath] of [...new Set(readback)].entries()) {
      const id = `project_verify_${round}_${index}`;
      messages.push({ role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ filePath }) } }] });
      messages.push({ role: 'tool', tool_call_id: id, content: await run('read_file', { filePath }) });
    }
    await recoverMissingPaths();
    if (cancelled || stoppedForFailures) break;
  }
  const text = changes.length
    ? `本轮已执行部分文件修改：${[...new Set(changes)].join('、')}，但任务尚未完整完成。${stoppedForFailures || lastFailure || (stoppedForLength ? '模型输出仍达到长度上限。' : '已达到工具执行轮数上限。')} 尚未运行构建或测试。`
    : `本轮未修改项目文件。${stoppedForFailures || lastFailure || (stoppedForLength ? '模型输出达到长度上限，未生成完整的文件编辑操作。' : '模型在读取阶段停止，未调用有效的写入或替换工具；任务尚未完成。')} 请使用具备可靠文件工具调用能力的模型重试，或补充具体修改位置。`;
  onToken(text);
  return text;
}
