import { spawn } from 'node:child_process';
import { TextDecoder } from 'node:util';
import { randomUUID } from 'node:crypto';
import { prepareFileOperation, validateFileOperation } from './fileOperations';
import { readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { currentProjectRoot } from './projectContext';
import { assertWorkspaceAccess } from './workspaces';
import { assertToolAllowed } from './toolPermissions';
import { toolPolicies } from '../tools/policy';
import { resolveApprovalRequirement } from './approvalMode';
import { runWithSignal } from './async';
import { isRestorePending } from '../storage';
import type { ToolApprovalRequest } from './ToolExecutor';
import type { ProjectCommandResult } from '../../shared/projectCommands';
import { windowsProjectSearch } from './windowsProjectSearch';
import type { ProjectReadCache } from './projectReadCache';

// Resolve only installed executables. A bare spawn on Windows also searches cwd.
function installedProgram(name: string) {
  for (const directory of (process.env.PATH ?? '').split(';')) {
    if (!isAbsolute(directory)) continue;
    const file = join(directory, name + '.exe');
    try {
      if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    } catch {
      // An inaccessible PATH entry should not block the remaining candidates.
    }
  }
}

function directWindowsCommand(command: string) {
  // Only literal arguments. Pipelines, expansion and compound commands need PowerShell.
  if (!/^(?:git +(?:status|diff|log|show|rev-parse)|rg|node +(?:--check|--version|--test))(?: +(?:[\w./:\\=-]+|'[^'\r\n"]+'))*$/.test(command)) return;
  const [name, ...args] = command.match(/'[^']+'|[^ ]+/g)!.map(arg => arg.replace(/^'|'$/g, ''));
  const executable = installedProgram(name);
  if (executable) return { executable, args };
}

export function projectShell(command: string): { executable: string; args: string[]; fallback?: ProjectCommandResult['fallback'] } {
  if (process.platform !== 'win32') return { executable: '/bin/sh', args: ['-c', command] };
  const direct = directWindowsCommand(command);
  if (direct) return direct;
  const search = /^\s*rg\s/i.test(command) && !installedProgram('rg') ? windowsProjectSearch(command) : undefined;
  const root = process.env.SystemRoot;
  return {
    executable: root ? `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe` : 'powershell.exe',
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ${search ?? command}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }`],
    fallback: search ? 'powershell' : undefined,
  };
}

// Both direct and shell commands use the same approval and cancellation path.
export async function runProjectCommand(command: string, options: {
  readCache?: ProjectReadCache;
  native?: { action: 'create_file' | 'read_text' | 'list_files' | 'replace_text'; target: string; lines?: number; startLine?: number; search?: string };
  protectExisting?: boolean;
  stdin?: string;
  signal?: AbortSignal;
  confirm?: (request: ToolApprovalRequest) => Promise<boolean>;
  timeoutMs?: number;
  wrapExecution?: (run: () => Promise<ProjectCommandResult>) => Promise<ProjectCommandResult>;
}): Promise<ProjectCommandResult> {
  const started = Date.now();
  const root = currentProjectRoot();
  if (!root) throw new Error('未选择代码项目。');
  if (isRestorePending()) throw new Error('请在恢复数据后重启应用，再执行命令。');
  options.signal?.throwIfAborted();
  assertToolAllowed('run_project_command');
  const cwd = assertWorkspaceAccess(root, 'write');
  assertWorkspaceAccess(root, 'delete');
  if (typeof command !== 'string' || !command.trim() || Buffer.byteLength(command) > 16_384 || /[\x00]/.test(command)) throw new Error('命令不能为空或超过 16 KiB。');
  if (options.stdin !== undefined && (typeof options.stdin !== 'string' || Buffer.byteLength(options.stdin) > 1_000_000)) throw new Error('命令输入必须是不超过 1 MB 的文本。');

  const native = options.native;
  let replacement: { content: string; plan: NonNullable<ReturnType<typeof prepareFileOperation>> } | undefined;
  if (native?.action === 'replace_text') {
    const file = assertWorkspaceAccess(native.target, 'write');
    if (!native.search || options.stdin === undefined) throw new Error('精确替换需要 search 和 stdin。');
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 1_000_000) throw new Error('只允许编辑不超过 1 MiB 的文本文件。');
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
    const start = source.indexOf(native.search);
    if (start < 0 || start !== source.lastIndexOf(native.search)) throw new Error('旧代码没有唯一匹配，请重新读取并补充上下文。');
    const content = source.slice(0, start) + options.stdin + source.slice(start + native.search.length);
    if (content === source) throw new Error('替换前后内容相同。');
    replacement = { content, plan: prepareFileOperation('write_file', { filePath: file, content, existingOnly: true })! };
  }
  const warning = replacement?.plan.preview ?? (native ? '项目文件操作：' + native.action + ' ' + native.target
    : options.protectExisting ? '新建任务中的自定义命令可能覆盖或删除已有文件，请核对后再执行。' : '命令拥有本机终端进程可访问的权限。');
  let approved = !resolveApprovalRequirement(toolPolicies.run_project_command.risk, true);
  if (!approved) {
    if (!options.confirm) throw new Error('命令执行需要用户确认，当前入口不支持确认。');
    approved = await runWithSignal(() => options.confirm!({
      toolName: 'run_project_command',
      args: { command, cwd },
      policy: toolPolicies.run_project_command,
      preview: `工作目录：${cwd}\n\n${warning}\n\n${command}${options.stdin === undefined ? '' : `\n\n标准输入：${Buffer.byteLength(options.stdin)} 字节`}`,
    }), { signal: options.signal });
  }
  options.signal?.throwIfAborted();
  if (!approved) return { status: 'cancelled', output: '', durationMs: Date.now() - started };
  assertToolAllowed('run_project_command');
  assertWorkspaceAccess(cwd, 'write');
  assertWorkspaceAccess(cwd, 'delete');
  const run = async () => {
    options.signal?.throwIfAborted();
    if (isRestorePending()) throw new Error('请在恢复数据后重启应用，再执行命令。');
    assertWorkspaceAccess(cwd, 'write');
    assertWorkspaceAccess(cwd, 'delete');
    const executionStarted = Date.now();
    if (native) {
      const { action, target } = native;
      const file = assertWorkspaceAccess(target, action === 'create_file' || replacement ? 'write' : 'read');
      let output: string;
      let readRange: ProjectCommandResult['readRange'];
      let totalLines: number | undefined;
      let outputTruncated: boolean | undefined;
      if (replacement) {
        const temp = join(dirname(file), '.sage-' + randomUUID() + '.tmp');
        try {
          writeFileSync(temp, replacement.content, { flag: 'wx', mode: statSync(file).mode });
          validateFileOperation(replacement.plan);
          renameSync(temp, file);
        } finally {
          rmSync(temp, { force: true });
        }
        output = '已精确替换 ' + target + ' 中的一处代码。';
      } else if (action === 'create_file') {
        if (!options.stdin) throw new Error('新建文件需要通过 stdin 提供完整正文。');
        writeFileSync(file, options.stdin, { flag: 'wx', encoding: 'utf8' });
        output = '已新建 ' + target + '，后续请使用此路径。';
      } else if (action === 'read_text') {
        const stat = statSync(file);
        const ranged = native.lines !== undefined || native.startLine !== undefined;
        if (!stat.isFile()) throw new Error('此路径不是文件。');
        if (stat.size > (ranged ? 1_048_576 : 65_536)) throw new Error(ranged
          ? '文件超过 1 MiB，请用 rg 定位关键内容。'
          : '文件超过 64 KiB，请指定 startLine 和 lineCount 分段读取。');
        const source = options.readCache?.source(file, stat) ?? readFileSync(file, 'utf8');
        const lines = source ? source.replace(/\r?\n$/, '').split(/\r?\n/) : [];
        const start = (native.startLine ?? 1) - 1;
        totalLines = lines.length;
        const selected = lines.slice(start, native.lines === undefined ? undefined : start + native.lines);
        if (ranged) {
          let remaining = 65_536;
          for (const [index, line] of selected.entries()) {
            if (index) remaining--;
            if (line.length > remaining) {
              if (remaining > 0) selected[index] = line.slice(0, remaining);
              selected.length = index + (remaining > 0 ? 1 : 0);
              outputTruncated = true;
              break;
            }
            remaining -= line.length;
          }
        }
        if (selected.length) readRange = { start: start + 1, end: start + selected.length };
        output = ranged ? selected.join('\n') : source;
      } else {
        const entries = readdirSync(file, { withFileTypes: true });
        output = entries.slice(0, 200).map(entry => entry.name + (entry.isDirectory() ? '/' : '')).join('\n');
        if (entries.length > 200) output += '\n…仅列出前 200 项';
      }
      return { status: 'completed' as const, output, readRange, totalLines, outputTruncated, durationMs: Date.now() - executionStarted, exitCode: 0 };
    }
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000);
    const outputLimit = 65_536;
    try {
      return await new Promise<ProjectCommandResult>(resolve => {
        const windows = process.platform === 'win32';
        const { executable, args, fallback } = projectShell(command);
        const child = spawn(executable, args, { cwd, detached: !windows, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        child.stdin.on('error', () => { /* A process may exit without consuming input. */ });
        child.stdin.end(options.stdin, 'utf8');
        const stdout: Buffer[] = [], stderr: Buffer[] = [];
        let outputBytes = 0, truncated = false, launchError = '';
        const append = (bytes: Buffer, channel: Buffer[]) => {
          const available = Math.max(0, outputLimit - outputBytes);
          if (bytes.length > available) truncated = true;
          if (available > 0) channel.push(bytes.subarray(0, available));
          outputBytes += Math.min(bytes.length, available);
        };
        const abort = () => {
          if (!child.pid) return;
          if (windows) {
            const system32 = process.env.SystemRoot ? `${process.env.SystemRoot}\\System32\\` : '';
            const stop = spawn(`${system32}taskkill.exe`, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
            stop.on('error', () => child.kill());
            stop.on('close', code => { if (code !== 0) child.kill(); });
          } else {
            try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); }
          }
          child.stdout.destroy();
          child.stderr.destroy();
        };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        child.stdout.on('data', chunk => append(chunk, stdout));
        child.stderr.on('data', chunk => append(chunk, stderr));
        child.on('error', error => { launchError = `无法启动命令行：${error.message}`; });
        child.on('close', code => {
          signal.removeEventListener('abort', abort);
          const cancelled = Boolean(options.signal?.aborted);
          const timedOut = signal.aborted && !cancelled;
          const error = cancelled ? '命令已停止。' : timedOut ? '命令执行超时，进程已终止。' : launchError || (code === 0 ? undefined : `命令退出码：${String(code)}`);
          const errorOutput = Buffer.concat(stderr).toString('utf8').trimEnd();
          const output = [Buffer.concat(stdout).toString('utf8').trimEnd(), errorOutput && `stderr:\n${errorOutput}`, truncated && '…（输出超过 64 KiB，已截断）'].filter(Boolean).join('\n');
          resolve({ status: cancelled ? 'cancelled' : code === 0 && !launchError && !timedOut ? 'completed' : 'failed', output, error, durationMs: Date.now() - executionStarted, exitCode: code, fallback });
        });
      });
    } finally {
      clearTimeout(timer);
    }
  };
  return options.wrapExecution ? options.wrapExecution(run) : run();
}
