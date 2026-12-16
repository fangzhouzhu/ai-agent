import * as fs from 'node:fs';
import { OPENAI_COMPATIBLE_TOOLS, type CompatibleToolDefinition } from '../openaiCompatible';
import { executeTool, type ToolExecutionOptions } from './ToolExecutor';
import { isToolAllowed } from './toolPermissions';
import { assertWorkspaceAccess } from './workspaces';
import { runProjectCommand } from './projectCommandRunner';
import { checkHtmlScripts } from './codeValidation';
import type { ProjectCommandResult } from '../../shared/projectCommands';

const reads = new Set(['list_directory', 'read_file', 'search_files', 'search_file_content']);
const edits = new Set(['write_file', 'replace_in_file', 'create_directory']);
const terminal: CompatibleToolDefinition = {
  type: 'function',
  function: {
    name: 'run_project_command',
    description: '在项目根目录执行单条原生 Shell、git、rg 或项目检查命令。HTML 脚本校验使用 check_html。不要用终端写文件或运行临时脚本。',
    parameters: {
      type: 'object',
      properties: { command: { type: 'string' }, purpose: { type: 'string', enum: ['verify'], description: '仅对验证本轮文件改动的命令设置 verify。' } },
      required: ['command'],
      additionalProperties: false,
    },
  },
};

export function projectTools(editing: boolean, allowTerminal: boolean) {
  const tools = OPENAI_COMPATIBLE_TOOLS.filter(({ function: { name } }) =>
    isToolAllowed(name) && (reads.has(name) || (editing && edits.has(name)))).map(tool => {
    if (tool.function.name !== 'read_file') return tool;
    const { parameters } = tool.function;
    return { ...tool, function: { ...tool.function, description: '按行读取文件，offset 从 1 开始，limit 为行数。长文件会提示下一行。', parameters: {
      ...parameters, properties: {
        ...parameters.properties,
        offset: { type: 'integer', minimum: 1 },
        limit: { type: 'integer', minimum: 1, maximum: 1000 },
      },
    } } };
  });
  if (isToolAllowed('read_file')) tools.push({
    type: 'function',
    function: {
      name: 'check_html',
      description: '静态检查 HTML 文件中的内嵌 JavaScript 和模块语法，跳过 importmap 和外部资源。',
      parameters: { type: 'object', properties: { filePath: { type: 'string' } }, required: ['filePath'], additionalProperties: false },
    },
  });
  const write = tools.find(tool => tool.function.name === 'write_file');
  if (write && isToolAllowed('read_file')) tools.push({ ...write, function: { ...write.function, name: 'rewrite_file', description: '整份重写已有文本文件，保留修改前后的快照。仅在确实需要重写且已了解现有内容时使用。' } });
  if (allowTerminal && isToolAllowed(terminal.function.name)) tools.push(terminal);
  return tools;
}

// Some models still propose Node syntax checks despite the HTML tool. Extract
// only the literal target and never evaluate the supplied script.
export function htmlCheckTarget(command: string): string | undefined {
  const node = /^\s*node(?:\.exe)?\s+(-e|--eval|-c|--check)\s+([\s\S]+)$/i.exec(command);
  if (!node) return;
  const [, option, body] = node;
  if (option === '-c' || option === '--check') {
    const target = /^(?:["']([^"'\r\n]+\.html?)["']|([^\s"';&|]+\.html?))\s*$/i.exec(body);
    return target?.[1] ?? target?.[2];
  }
  if (!/\b(?:Function|Script|checkSyntax|SourceTextModule)\s*\(|\bsyntax\b|<script\b/i.test(body)) return;
  const file = /\breadFileSync\s*\(\s*(['"])([^'"\r\n]+\.html?)\1/i.exec(body.replace(/\\"/g, '"'));
  return file?.[2].replace(/\\\\/g, '\\');
}

export function describeProjectCall(name: string, args: Record<string, unknown>) {
  if (name === 'run_project_command') return String(args.command ?? '');
  if (name === 'read_file' && (args.offset || args.limit)) return `read_file ${args.filePath} offset=${args.offset ?? 1} limit=${args.limit ?? 400}`;
  return [name, args.filePath ?? args.dirPath, args.keyword].filter(Boolean).join(' ');
}

export async function executeProjectCall(name: string, args: Record<string, unknown>, options: ToolExecutionOptions): Promise<ProjectCommandResult> {
  if (name === 'check_html') {
    const started = Date.now();
    if (typeof args.filePath !== 'string' || !/\.html?$/i.test(args.filePath)) throw new Error('请指定 HTML 文件。');
    const { result } = await executeTool('read_file', { filePath: args.filePath }, options);
    if (result.startsWith('已取消')) return { status: 'cancelled', output: result, durationMs: Date.now() - started };
    const content = /^文件读取成功[^\n]*\n\x60{3}\n([\s\S]*)\n\x60{3}$/.exec(result);
    if (!content) throw new Error(result);
    const output = checkHtmlScripts(args.filePath, content[1]);
    return { status: 'completed', output, durationMs: Date.now() - started };
  }
  if (name === 'run_project_command') {
    if (typeof args.command !== 'string') throw new Error('缺少终端命令。');
    return runProjectCommand(args.command, options);
  }
  if (name === 'read_file') args = { offset: 1, ...args };
  const rewriting = name === 'rewrite_file';
  if (!rewriting && !reads.has(name) && !edits.has(name)) throw new Error('当前项目不支持此工具。');
  const writing = name === 'write_file' || rewriting;
  const call = writing
    ? await executeTool('write_file', { ...args, createOnly: !rewriting, existingOnly: rewriting }, options)
    : await executeTool(name, args, options);
  const output = call.result;
  const durationMs = call.durationMs;
  if (output.startsWith('已取消')) return { status: 'cancelled', output, durationMs };
  if (/^[^\n]*失败：/.test(output) || ((writing || edits.has(name)) && !/^(文件写入成功|文件内容替换成功|目录创建成功)：/.test(output))) {
    return { status: 'failed', output, durationMs };
  }
  if (writing && isToolAllowed('read_file')) {
    const target = assertWorkspaceAccess(String(args.filePath));
    if (!fs.readFileSync(target).equals(Buffer.from(String(args.content), 'utf8'))) {
      return { status: 'failed', output, error: '回读内容与生成内容不一致，请检查文件。', durationMs };
    }
    const checked = /\.html?$/i.test(target) ? '\n写入前已自动校验内嵌脚本的语法变化。无需再用终端提取脚本。' : '';
    return { status: 'completed', output: output + '\n已回读，文件内容与生成内容一致。' + checked, durationMs };
  }
  return { status: 'completed', output, durationMs };
}

export function compactProjectOutput(output: string) {
  return output.length > 12_000 ? output.slice(0, 8000) + '\n…（中段省略，可缩小命令范围）…\n' + output.slice(-4000) : output;
}
