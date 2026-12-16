import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { currentProjectRoot } from './projectContext';
import { assertWorkspaceAccess } from './workspaces';
import { assertToolAllowed } from './toolPermissions';
import { toolPolicies } from '../tools/policy';
import { resolveApprovalRequirement } from './approvalMode';
import { runWithSignal } from './async';
import type { ToolApprovalRequest } from './ToolExecutor';
import type { ProjectCommandResult } from '../../shared/projectCommands';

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
  if (!/^(?:git +(?:status|diff|log|show|rev-parse)|rg)(?: +(?:[\w./:\\=-]+|'[^'\r\n"]+'))*$/.test(command)) return;
  const [name, ...args] = command.match(/'[^']+'|[^ ]+/g)!.map(arg => arg.replace(/^'|'$/g, ''));
  const executable = installedProgram(name);
  if (executable) return { executable, args };
}

export function projectShell(command: string) {
  if (process.platform !== 'win32') return { executable: '/bin/sh', args: ['-c', command] };
  const direct = directWindowsCommand(command);
  if (direct) return direct;
  const root = process.env.SystemRoot;
  return {
    executable: root ? `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe` : 'powershell.exe',
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ${command}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }`],
  };
}

// Both direct and shell commands use the same approval and cancellation path.
export async function runProjectCommand(command: string, options: { signal?: AbortSignal; confirm?: (request: ToolApprovalRequest) => Promise<boolean>; timeoutMs?: number }): Promise<ProjectCommandResult> {
  const started = Date.now();
  const root = currentProjectRoot();
  if (!root) throw new Error('未选择代码项目。');
  options.signal?.throwIfAborted();
  assertToolAllowed('run_project_command');
  const cwd = assertWorkspaceAccess(root, 'write');
  assertWorkspaceAccess(root, 'delete');
  if (typeof command !== 'string' || !command.trim() || Buffer.byteLength(command) > 16_384 || /[\x00]/.test(command)) throw new Error('命令不能为空或超过 16 KiB。');

  let approved = !resolveApprovalRequirement(toolPolicies.run_project_command.risk, true);
  if (!approved) {
    if (!options.confirm) throw new Error('命令执行需要用户确认，当前入口不支持确认。');
    approved = await runWithSignal(() => options.confirm!({
      toolName: 'run_project_command',
      args: { command, cwd },
      policy: toolPolicies.run_project_command,
      preview: `项目目录：${cwd}\n\n即将在项目上下文中执行以下终端命令。命令可调用本机已安装的程序并访问其可访问的资源，请确认命令内容可信。\n\n${command}`,
    }), { signal: options.signal });
  }
  options.signal?.throwIfAborted();
  if (!approved) return { status: 'cancelled', output: '', durationMs: Date.now() - started };
  assertToolAllowed('run_project_command');
  assertWorkspaceAccess(cwd, 'write');
  assertWorkspaceAccess(cwd, 'delete');
  const executionStarted = Date.now();

  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000);
  const outputLimit = 65_536;
  try {
    return await new Promise<ProjectCommandResult>(resolve => {
      const windows = process.platform === 'win32';
      const { executable, args } = projectShell(command);
      const child = spawn(executable, args, { cwd, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
        resolve({ status: cancelled ? 'cancelled' : code === 0 && !launchError && !timedOut ? 'completed' : 'failed', output, error, durationMs: Date.now() - executionStarted });
      });
    });
  } finally {
    clearTimeout(timer);
  }
}
