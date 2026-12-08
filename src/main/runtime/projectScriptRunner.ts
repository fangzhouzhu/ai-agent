import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { TextDecoder } from 'node:util';
import ts from 'typescript';
import { executeTool, type ToolApprovalRequest } from './ToolExecutor';
import { assertWorkspaceAccess, hasTrustedProjectAccess } from './workspaces';
import { assertToolAllowed } from './toolPermissions';
import { currentProjectRoot } from './projectContext';
import { toolPolicies } from '../tools/policy';
import type { ProjectScriptResult } from '../../shared/projectScripts';
import { resolveApprovalRequirement } from './approvalMode';

// This function is serialized into an independent Node process. Its filesystem
// facade forwards requests to the application's existing permission checks.
function scriptBootstrap(code: string, root: string) {
  const io = require('node:fs');
  let pending = Buffer.alloc(0), sequence = 0;
  const send = (value: unknown) => io.writeSync(1, JSON.stringify(value) + '\n');
  const line = () => {
    while (true) {
      const end = pending.indexOf(10);
      if (end >= 0) { const value = pending.subarray(0, end).toString('utf8'); pending = pending.subarray(end + 1); return value; }
      const chunk = Buffer.alloc(8192), count = io.readSync(0, chunk, 0, chunk.length, null);
      if (!count) throw new Error('脚本文件接口已关闭。');
      pending = Buffer.concat([pending, chunk.subarray(0, count)]);
      if (pending.length > 2_100_000) throw new Error('文件接口响应过大。');
    }
  };
  const call = (method: string, args: unknown[]) => {
    const id = ++sequence;
    send({ type: 'request', id, method, args });
    const response = JSON.parse(line());
    if (response.id !== id || !response.ok) throw new Error(response.error || '脚本文件请求失败。');
    return response.value;
  };
  const text = (data: unknown) => Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
  const facade: Record<string, any> = {
    readFileSync: (file: string, encoding?: unknown) => { const value = call('readFile', [String(file)]); return encoding ? value : Buffer.from(value, 'utf8'); },
    writeFileSync: (file: string, data: unknown) => { call('writeFile', [String(file), text(data)]); },
    appendFileSync: (file: string, data: unknown) => { call('appendFile', [String(file), text(data)]); },
    existsSync: (file: string) => call('exists', [String(file)]),
    readdirSync: (dir: string, options?: { withFileTypes?: boolean }) => {
      const entries = call('readdir', [String(dir)]);
      return options?.withFileTypes ? entries.map((entry: any) => ({ name: entry.name, isDirectory: () => entry.directory, isFile: () => entry.file, isSymbolicLink: () => false })) : entries.map((entry: any) => entry.name);
    },
    statSync: (file: string) => { const value = call('stat', [String(file)]); return { ...value, mtime: new Date(value.mtimeMs), isDirectory: () => value.directory, isFile: () => value.file, isSymbolicLink: () => false }; },
    mkdirSync: (dir: string) => { call('mkdir', [String(dir)]); },
    unlinkSync: (file: string) => { call('deleteFile', [String(file)]); },
    renameSync: (from: string, to: string) => { call('rename', [String(from), String(to)]); },
    copyFileSync: (from: string, to: string) => { call('copyFile', [String(from), String(to)]); },
  };
  const promises: Record<string, (...args: any[]) => Promise<unknown>> = {};
  for (const name of ['readFile', 'writeFile', 'appendFile', 'readdir', 'stat', 'mkdir', 'unlink', 'rename', 'copyFile']) promises[name] = async (...args) => facade[`${name}Sync`](...args);
  facade.promises = Object.freeze(promises);
  Object.freeze(facade);
  const scopedRequire = (name: string) => {
    if (name === 'fs' || name === 'node:fs') return facade;
    if (name === 'fs/promises' || name === 'node:fs/promises') return facade.promises;
    if (name === 'path' || name === 'node:path') return require('node:path');
    throw new Error(`项目脚本不支持模块 ${name}；可使用 fs、fs/promises 和 path。`);
  };
  const print = (...values: unknown[]) => send({ type: 'log', text: values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' ') });
  const consoleProxy = { log: print, info: print, warn: print, error: print, debug: print };
  const processProxy = Object.freeze({ cwd: () => root, platform: process.platform, env: Object.freeze({}), argv: Object.freeze([]) });
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  new AsyncFunction('require', 'console', 'process', 'Buffer', 'module', 'exports', code)(scopedRequire, consoleProxy, processProxy, Buffer, { exports: {} }, {})
    .then(() => send({ type: 'done' }))
    .catch((error: Error) => { send({ type: 'error', text: error.message }); process.exitCode = 1; });
}

async function fileRequest(method: string, args: unknown[], signal: AbortSignal, readOnly: boolean): Promise<unknown> {
  signal.throwIfAborted();
  const string = (index: number) => { if (typeof args[index] !== 'string') throw new Error('文件接口参数必须是字符串。'); return args[index] as string; };
  const file = string(0);
  if (readOnly && !['readFile', 'readdir', 'stat', 'exists'].includes(method)) throw new Error('当前请求为只读分析，不允许脚本修改文件。');
  if (method === 'readFile') {
    assertToolAllowed('read_file');
    const target = assertWorkspaceAccess(file), stat = fs.statSync(target);
    if (!stat.isFile() || stat.size > 1_000_000) throw new Error('脚本读取仅支持不超过 1 MiB 的文本文件。');
    const bytes = fs.readFileSync(target);
    if (bytes.includes(0)) throw new Error('项目脚本只支持 UTF-8 文本文件。');
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { throw new Error('文件不是有效的 UTF-8 文本。'); }
  }
  if (method === 'readdir' || method === 'stat' || method === 'exists') {
    assertToolAllowed(method === 'readdir' ? 'list_directory' : method === 'stat' ? 'path_stat' : 'file_exists');
    const target = assertWorkspaceAccess(file);
    if (method === 'exists') return fs.existsSync(target);
    if (method === 'stat') { const stat = fs.statSync(target); return { size: stat.size, mtimeMs: stat.mtimeMs, directory: stat.isDirectory(), file: stat.isFile() }; }
    const entries = fs.readdirSync(target, { withFileTypes: true });
    if (entries.length > 2000) throw new Error('目录包含超过 2000 个条目，请缩小读取范围。');
    return entries.filter(entry => !entry.isSymbolicLink()).map(entry => ({ name: entry.name, directory: entry.isDirectory(), file: entry.isFile() }));
  }
  const definitions: Record<string, { name: string; args: Record<string, unknown> }> = {
    writeFile: { name: 'write_file', args: { filePath: file, content: args[1] } },
    appendFile: { name: 'append_file', args: { filePath: file, content: args[1] } },
    mkdir: { name: 'create_directory', args: { dirPath: file } },
    deleteFile: { name: 'delete_file', args: { filePath: file } },
    rename: { name: 'move_file', args: { sourcePath: file, destinationPath: args[1] } },
    copyFile: { name: 'copy_file', args: { sourcePath: file, destinationPath: args[1] } },
  };
  if (!Object.prototype.hasOwnProperty.call(definitions, method)) throw new Error('不支持的脚本文件方法。');
  const operation = definitions[method];
  const result = (await executeTool(operation.name, operation.args, { signal, confirm: async () => true })).result;
  if (!/成功/.test(result.split('\n')[0]) || /失败/.test(result.split('\n')[0])) throw new Error(result);
  return null;
}

export async function runProjectScript(script: string, options: { signal?: AbortSignal; confirm?: (request: ToolApprovalRequest) => Promise<boolean>; timeoutMs?: number; readOnly?: boolean }): Promise<ProjectScriptResult> {
  const started = Date.now(), root = currentProjectRoot();
  if (!root) throw new Error('未选择代码项目。');
  options.signal?.throwIfAborted();
  assertToolAllowed('run_project_script');
  assertWorkspaceAccess(root);
  if (typeof script !== 'string' || !script.trim() || Buffer.byteLength(script) > 32_768) throw new Error('脚本必须为不超过 32 KiB 的 JavaScript。');
  const compiled = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, reportDiagnostics: true, fileName: 'project-script.ts' });
  const errors = compiled.diagnostics?.filter(item => item.category === ts.DiagnosticCategory.Error) ?? [];
  if (errors.length) throw new Error(`脚本语法错误：${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}`);
  let approved = !resolveApprovalRequirement(toolPolicies.run_project_script.risk, !hasTrustedProjectAccess());
  if (!approved) {
    if (!options.confirm) throw new Error('脚本执行需要预览确认，当前入口不支持确认。');
    approved = await options.confirm({ toolName: 'run_project_script', args: { language: 'javascript', script, cwd: root }, policy: toolPolicies.run_project_script, preview: `项目：${root}\n\n以下 Node.js 脚本将在独立进程执行。${options.readOnly ? '本次为只读分析，不允许修改文件。' : '文件操作仍受当前项目和智能体权限限制；脚本内获准的写入会沿用本次确认并保留备份。'}通用 JavaScript 环境可能访问网络。请只执行你信任的脚本。\n\n${script}` });
  }
  options.signal?.throwIfAborted();
  if (!approved) return { status: 'cancelled', output: '', durationMs: Date.now() - started };
  const executionStarted = Date.now();
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-script-'));
  const entry = path.join(temporary, 'runner.cjs');
  fs.writeFileSync(entry, `(${scriptBootstrap.toString()})(${JSON.stringify(compiled.outputText)}, ${JSON.stringify(root)});`);
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
  try {
    return await new Promise<ProjectScriptResult>((resolve) => {
      const child = spawn('node', ['--permission', `--allow-fs-read=${entry}`, entry], { cwd: root, windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP, HOME: process.env.HOME }, stdio: ['pipe', 'pipe', 'pipe'] });
      let buffer = '', output = '', error = '', done = false, fileActions = 0, queue = Promise.resolve();
      let outputBytes = 0, truncated = false;
      const decoder = new StringDecoder('utf8');
      const append = (value: string) => {
        const bytes = Buffer.from(value + '\n');
        const available = Math.max(0, 65_536 - outputBytes);
        if (bytes.length > available) truncated = true;
        output += bytes.subarray(0, available).toString('utf8');
        outputBytes += Math.min(available, bytes.length);
      };
      const abort = () => child.kill();
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      child.on('error', cause => { error = `无法启动 Node.js，请安装 Node.js 22.13 或更新版本。${cause.message}`; });
      child.stdin.on('error', () => {});
      child.stdout.on('data', chunk => {
        buffer += decoder.write(chunk);
        if (buffer.length > 2_100_000) { error = '脚本请求或输出过大。'; child.kill(); return; }
        let end: number;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
          try {
            const message = JSON.parse(line);
            if (message.type === 'log') append(String(message.text));
            else if (message.type === 'done') done = true;
            else if (message.type === 'error') error = String(message.text);
            else if (message.type === 'request') queue = queue.then(async () => {
              let response;
              try {
                signal.throwIfAborted();
                if (!Array.isArray(message.args) || typeof message.method !== 'string') throw new Error('脚本文件请求无效。');
                response = { id: message.id, ok: true, value: await fileRequest(message.method, message.args, signal, Boolean(options.readOnly)) };
                if (!['readFile', 'readdir', 'stat', 'exists'].includes(message.method)) fileActions++;
              }
              catch (cause) { response = { id: message.id, ok: false, error: (cause as Error).message }; }
              if (!child.stdin.destroyed) child.stdin.write(JSON.stringify(response) + '\n');
            });
          } catch { append(line); }
        }
      });
      child.stderr.on('data', chunk => { error = (error + chunk.toString('utf8')).slice(0, 65_536); });
      child.on('close', code => { void queue.finally(() => {
        signal.removeEventListener('abort', abort);
        if (signal.aborted) error = options.signal?.aborted ? '脚本执行已停止。' : '脚本执行超时，已终止进程。';
        if (/bad option.*--permission|unknown option.*--permission/i.test(error)) error = '当前 Node.js 不支持权限执行参数，请安装 Node.js 22.13 或更新版本后重试。';
        resolve({ status: options.signal?.aborted ? 'cancelled' : code === 0 && done && !error ? 'completed' : 'failed', output: output.trimEnd() + (truncated ? '\n…（输出超过 64 KiB，已截断）' : ''), error: error || undefined, durationMs: Date.now() - executionStarted, fileActions });
      }); });
    });
  } finally {
    clearTimeout(timer);
    if (path.dirname(path.resolve(temporary)) !== path.resolve(os.tmpdir()) || !path.basename(temporary).startsWith('centibot-script-')) throw new Error('脚本临时目录边界无效，未执行清理。');
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}
