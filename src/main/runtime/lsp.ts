import { spawn } from 'node:child_process';
import { isAbsolute, relative, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { assertWorkspaceAccess, projectExecution } from './workspaces';
import { currentProjectRoot } from './projectContext';
import { isProjectOperationAllowed } from './toolPermissions';
import { textAt } from './changeSet';
import { toolPolicies } from '../tools/policy';
import type { Confirm } from './gitService';
import { runWithSignal } from './async';
import { symbols } from './codeIndex';

const languages = new Map(Object.entries({
  ts: 'typescript', tsx: 'typescriptreact', js: 'javascript', jsx: 'javascriptreact',
  py: 'python', go: 'go', rs: 'rust', java: 'java', cpp: 'cpp', cs: 'csharp', vue: 'vue',
}));

export async function lookupSymbol(input: string, confirm?: Confirm, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const match = /^(definition|references) (.+):([1-9]\d*):([1-9]\d*)$/.exec(input);
  if (!match || !isProjectOperationAllowed('read')) throw new Error('符号参数无效或缺少读取权限。');
  const file = assertWorkspaceAccess(match[2]);
  const ext = extname(file).slice(1).toLowerCase().replace(/^[cm]([jt]s)$/, '$1');
  const language = languages.get(ext);
  let reason = !confirm ? '当前模式禁用外部语言服务' : !language ? '未识别语言' : '未配置 LSP';
  if (confirm && language && process.env.SAGE_LSP_COMMAND) {
    try {
      const result = await lspQuery(match[1] + ' ' + language + ' ' + input.slice(match[1].length + 1), confirm, signal);
      if (!result.startsWith('已取消') && !result.startsWith('未找到')) return 'LSP\n' + result;
      reason = result;
    } catch {
      signal?.throwIfAborted();
      reason = 'LSP 不可用或缺少宿主授权';
    }
  }
  if (!/^[jt]sx?$/.test(ext)) throw new Error(reason + '，该语言无内置索引，请改用文本搜索核对调用方。');
  return reason + '，改用内置 JS/TS 索引。\n' + symbols(input, signal);
}

const start = z.object({ line: z.number().int().nonnegative(), character: z.number().int().nonnegative() });
const location = z.object({ uri: z.string(), range: z.object({ start }) });
const server = z.array(z.string().min(1)).min(1).max(24);

// A user-configured stdio server is a host process, never inferred from repository metadata.
export async function lspQuery(input: string, confirm: Confirm, signal?: AbortSignal) {
  const root = currentProjectRoot()!;
  const authorize = () => {
    signal?.throwIfAborted();
    if (!root || projectExecution(root) !== 'host' || !isProjectOperationAllowed('host'))
      throw new Error('外部语言服务器需要宿主命令授权。');
    assertWorkspaceAccess(root, 'write');
  };
  authorize();
  const [program, ...args] = server.parse(JSON.parse(process.env.SAGE_LSP_COMMAND ?? '[]'));
  const match = /^(definition|references) ([\w+-]+) (.+):([1-9]\d*):([1-9]\d*)$/.exec(input);
  if (!isAbsolute(program) || !match) throw new Error('请配置绝对路径，并输入 /lsp definition 语言ID 文件:行:列。');
  const [, method, languageId, name, line, column] = match;
  const file = assertWorkspaceAccess(name);
  if (!await confirm({ toolName: 'run_project_command', args: { command: program, args, file: name },
    policy: toolPolicies.run_project_command, preview: '将启动外部语言服务器，进程具有宿主权限，可读取项目资料和访问网络。\n' +
      JSON.stringify([program, ...args]) + '\n' + file })) return '已取消语言服务器查询。';
  authorize();
  const text = textAt(file);
  if (text === null || !extname(file)) throw new Error('请提供已有的代码文件。');
  const uri = pathToFileURL(file).href;
  return runWithSignal(async abort => {
    const child = spawn(program, args, { cwd: root, windowsHide: true, stdio: ['pipe','pipe','ignore'], signal: abort });
    const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
    try {
      return await new Promise<string>((resolve, reject) => {
        const fail = () => reject(new Error('语言服务器响应无效、提前退出或无法启动。'));
        child.once('error', fail);
        child.once('exit', fail);
        child.stdin.on('error', fail);
        const send = (body: object) => {
          const payload = JSON.stringify({ jsonrpc: '2.0', ...body });
          child.stdin.write('Content-Length: ' + Buffer.byteLength(payload) + '\r\n\r\n' + payload);
        };
        send({ id: 1, method: 'initialize', params: { processId: process.pid, rootUri: pathToFileURL(root).href, capabilities: {} } });
        let buffer = Buffer.alloc(0);
        let ready = false;
        child.stdout.on('data', (chunk: Buffer) => {
          try {
            buffer = Buffer.concat([buffer, chunk]);
            if (buffer.length > 4_000_000) return fail();
            for (;;) {
              const split = buffer.indexOf('\r\n\r\n');
              if (split === -1) return;
              const length = Number(/^Content-Length:\s*(\d+)/im.exec(buffer.subarray(0, split).toString())?.[1]);
              if (!Number.isSafeInteger(length) || length > 4_000_000) return fail();
              const end = split + 4 + length;
              if (buffer.length < end) return;
              const msg = JSON.parse(buffer.subarray(split + 4, end).toString());
              buffer = buffer.subarray(end);
              if (msg.method) {
                if (msg.id !== undefined) send({ id: msg.id, error: { code: -32601, message: 'Unsupported request' } });
                continue;
              }
              if (msg.error) return fail();
              if (msg.id === 1 && !ready) {
                ready = true;
                send({ method: 'initialized', params: {} });
                send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId, text, version: 1 } } });
                send({ id: 2, method: 'textDocument/' + method, params: { textDocument: { uri },
                  position: { line: Number(line) - 1, character: Number(column) - 1 },
                  ...(method === 'references' ? { context: { includeDeclaration: true } } : {}) } });
              } else if (msg.id === 2 && ready) {
                const hits = msg.result === null ? [] : Array.isArray(msg.result) ? msg.result : [msg.result];
                const rows = z.array(location).parse(hits).slice(0, 200).map(hit => {
                  const target = assertWorkspaceAccess(fileURLToPath(hit.uri));
                  return '- ' + relative(root, target) + ':' + (hit.range.start.line + 1) + ':' + (hit.range.start.character + 1);
                });
                resolve(rows.join('\n') || '未找到项目内符号。');
                return;
              }
            }
          } catch { fail(); }
        });
      });
    } finally { child.kill(); await closed; }
  }, { signal, timeoutMs: 20000, label: '语言服务器查询' });
}
