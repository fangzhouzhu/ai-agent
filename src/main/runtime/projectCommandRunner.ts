import { commandWarning } from './commandChanges';
import { executionTimeout } from './agentRuntime';
import type { IntentHooks } from './projectCheckpoint';
import { textAt } from './changeSet';
import { spawn } from 'node:child_process';
import { TextDecoder } from 'node:util';
import { randomUUID } from 'node:crypto';
import { prepareFileOperation, validateFileOperation } from './fileOperations';
import { readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { currentProjectDirectory, currentProjectRoot } from './projectContext';
import { assertWorkspaceAccess, projectExecution, trackWorkspaceCommand } from './workspaces';
import { isProjectOperationAllowed } from './toolPermissions';
import { inspectProjectPath } from './projectInspection';
import { type SafeStep, hostRisk, inspectEnvironment, safeCheck } from './projectRisk';
import { snapshotProject, stageCompiler, verifySource } from './projectSandbox';
import { nodeLauncher, restrictedNode } from './restrictedNode';
import { toolPolicies } from '../tools/policy';
import { projectApprovalMode, resolveApprovalRequirement } from './approvalMode';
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
  checkpoint?: IntentHooks;
  readCache?: ProjectReadCache;
  native?: { action: 'create_file' | 'read_text' | 'list_files' | 'replace_text'; target: string; lines?: number; startLine?: number; search?: string };
  protectExisting?: boolean;
  stdin?: string;
  signal?: AbortSignal;
  confirm?: (request: ToolApprovalRequest) => Promise<boolean>;
  approval?: import('./projectReplay').ProjectReplay['approval'];
  timeoutMs?: number;
  wrapExecution?: (run: () => Promise<ProjectCommandResult>) => Promise<ProjectCommandResult>;
}): Promise<ProjectCommandResult> {
  const started = Date.now();
  const root = currentProjectRoot();
  if (!root) throw new Error('未选择代码项目。');
  if (isRestorePending()) throw new Error('请在恢复数据后重启应用，再执行命令。');
  options.signal?.throwIfAborted();
  if (typeof command !== 'string' || !command.trim() || Buffer.byteLength(command) > 16_384 || /[\x00]/.test(command)) throw new Error('命令不能为空或超过 16 KiB。');
  if (options.stdin !== undefined && (typeof options.stdin !== 'string' || Buffer.byteLength(options.stdin) > 1_000_000)) throw new Error('命令输入必须是不超过 1 MB 的文本。');

  const native = options.native && { ...options.native };
  const approvalMode = projectApprovalMode();
  const mode = native ? undefined : projectExecution(root, true);
  if (mode && !isProjectOperationAllowed('read')) throw new Error('当前智能体权限禁止该项目操作。');
  const workspace = !native && /^workspace_check(?:\s|$)/i.test(command.trim());
  const check = mode && approvalMode ? safeCheck(workspace ? command.trim().replace(/^workspace_check/i, '') : command, options.stdin, !workspace && mode === 'host' && approvalMode === 'full') : undefined;
  if (workspace && (!check || options.stdin !== undefined || !(check.kind === 'sequence' ? check.steps : [check])
    .every(step => step.kind === 'snapshot'))) throw new Error('工作区沙箱仅接受可拆解的 Node 构建和测试，不转交宿主终端。');
  if (!native && !check && /^(?:inspect_environment|verify_html|compile_ts)(?:\s|$)/i.test(command.trim()))
    throw new Error('内置检查参数无效或当前项目未授权，不能改用宿主终端。');
  const inspectionOnly = check?.kind === 'inspect' || (check?.kind === 'sequence' && check.steps.every(step => step.kind === 'inspect'));
  const operation = inspectionOnly ? 'read' : check ? 'isolated' : native ? (native.action === 'create_file' || native.action === 'replace_text' ? 'write' : 'read') : mode;
  const authorize = () => {
    if (approvalMode !== projectApprovalMode()) throw new Error('项目审批模式已变更，请重试。');
    if (!operation || (!native && projectExecution(root, true) !== mode)) throw new Error('项目未授权该命令或授权已变更。请在设置 → 权限审批中检查文件夹权限。');
    if (!isProjectOperationAllowed(operation)) throw new Error('当前智能体权限禁止该项目操作。');
    const cwd = assertWorkspaceAccess(currentProjectDirectory() ?? root, operation === 'host' || operation === 'write' ? 'write' : 'read');
    if (operation === 'host') assertWorkspaceAccess(cwd, 'delete');
    if (native) assertWorkspaceAccess(native.target, operation === 'write' ? 'write' : 'read');
    return cwd;
  };
  const cwd = authorize();
  // A conversation has no host fallback. Reject unsupported requests before
  // showing a confirmation that could never authorize the requested action.
  const legacyIsolation = !check && operation === 'isolated' ? restrictedNode(command, options.stdin) : undefined;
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
  const warning = (native ? '项目文件操作：' + native.action + ' ' + native.target
    : workspace ? 'Windows 沙箱使用含本地依赖的副本，仅临时 dist 可写，不开放网络和子进程。'
    : check?.kind === 'environment' ? '仅查询固定的安装位置，不执行原命令或导入模块。'
    : check?.kind === 'html' ? '隔离浏览器检查静态页面布局，禁止网络和页面脚本。'
    : check?.kind === 'compile' ? '仅在内存中转译单个 TypeScript 文件。'
    : check?.kind === 'snapshot' ? '在 Windows AppContainer 中运行项目源码只读副本，不开放网络、子进程或项目写入。'
    : inspectionOnly ? '仅执行受限的只读查询。'
    : check?.kind === 'sequence' ? '按顺序执行 ' + check.steps.length + ' 个受限检查，任一步失败即停止。'
    : operation === 'isolated' ? 'Windows AppContainer 隔离执行，仅读取指定脚本，不授权网络和子进程。'
    : hostRisk(command) + '。宿主终端拥有本机用户权限，可访问项目外文件和网络，可能覆盖或删除文件。' + commandWarning);
  const policy = { ...toolPolicies.run_project_command };
  if (operation === 'read') policy.risk = ['read'];
  if (operation === 'write') policy.risk = ['write'];
  if (operation === 'isolated') policy.risk = ['system'];
  const checkpoint = operation === 'read' ? undefined : options.checkpoint;
  if (checkpoint && native) {
    const filePath = assertWorkspaceAccess(native.target, 'write');
    const before = textAt(filePath);
    if (native.action === 'create_file' && before !== null) throw new Error('文件已经存在。');
    checkpoint.prepare([{ filePath, before, after: replacement?.content ?? options.stdin ?? '' }]);
  } else checkpoint?.prepare();
  const automatic = approvalMode === 'auto' && (operation === 'write' || Boolean(check));
  const needsHostConsent = operation === 'host' && projectExecution(root) !== 'host';
  let approved = !checkpoint?.forceApproval && !needsHostConsent &&
    !resolveApprovalRequirement(policy.risk, operation !== 'read' && !automatic);
  if (!approved) {
    options.approval?.('waiting');
    if (!options.confirm) throw new Error('命令执行需要用户确认，当前入口不支持确认。');
    const inputPreview = native?.action === 'create_file'
      ? '完整正文（' + Buffer.byteLength(options.stdin ?? '') + ' 字节）：\n' + (options.stdin || '（空内容）')
      : native?.action === 'replace_text'
        ? '修改前：\n' + native.search + '\n修改后：\n' + (options.stdin || '（删除该片段）')
        : options.stdin === undefined ? '' : '标准输入：' + Buffer.byteLength(options.stdin) + ' 字节';
    approved = await runWithSignal(() => options.confirm!({
      toolName: 'run_project_command',
      args: { command, cwd, ...(native && operation === 'write' ? { filePath: native.target } : {}) },
      policy,
      preview: ['工作目录：' + cwd, warning, command, inputPreview].filter(Boolean).join('\n\n'),
    }), { signal: options.signal });
    options.approval?.(approved ? 'approved' : 'denied');
  } else options.approval?.('automatic');
  options.signal?.throwIfAborted();
  if (!approved) return { status: 'cancelled', output: '', durationMs: Date.now() - started };
  const run = async () => {
    options.signal?.throwIfAborted();
    if (isRestorePending()) throw new Error('请在恢复数据后重启应用，再执行命令。');
    authorize();
    checkpoint?.issue();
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
    const shared = workspace ? snapshotProject('', options.signal, true) : undefined;
    try { return await runChecks(check, executionStarted, shared); }
    finally { shared?.dispose(); }
  };
  type Snapshot = ReturnType<typeof snapshotProject>;
  const runChecks = async (check: ReturnType<typeof safeCheck>, executionStarted: number, shared?: Snapshot) => {
    if (check?.kind !== 'sequence') return execute(check, executionStarted, shared);
    const outputs: string[] = [];
    let truncated = false;
    for (const [index, step] of check.steps.entries()) {
      options.signal?.throwIfAborted();
      if (isRestorePending()) throw new Error('恢复期间已停止检查。');
      authorize();
      if (Date.now() - executionStarted >= Math.min(30000, options.timeoutMs ?? 30000))
        throw new Error('组合检查超时，剩余步骤未执行。');
      const result = await execute(step, executionStarted, shared);
      if (result.outputTruncated || result.output.length > 8000) truncated = true;
      outputs.push('步骤 ' + (index + 1) + '/' + check.steps.length + '\n' + result.output.slice(0, 8000));
      if (result.status !== 'completed' || index === check.steps.length - 1)
        return { ...result, outputTruncated: truncated, output: outputs.join('\n'), durationMs: Date.now() - executionStarted };
    }
    throw new Error('没有可执行的检查。');
  };
  const execute = async (check: SafeStep | undefined, executionStarted: number, shared?: Snapshot): Promise<ProjectCommandResult> => {
    if (check?.kind === 'inspect') {
      const output = await inspectProjectPath(check, options.signal);
      authorize();
      return { status: 'completed', output: output.slice(0, 65536), outputTruncated: output.length > 65536,
        exitCode: 0, durationMs: Date.now() - executionStarted };
    }
    const isolated = check?.kind === 'stdin' ? restrictedNode(check.command, check.source)
      : check?.kind === 'snapshot' ? { ...nodeLauncher(), source: check.source ?? '' }
      : legacyIsolation;
    if (check?.kind === 'environment') {
      return { status: 'completed' as const, output: inspectEnvironment(), exitCode: 0, durationMs: Date.now() - executionStarted };
    }
    if (check?.kind === 'html' || check?.kind === 'compile') {
      const output = await verifySource(check, options.signal);
      authorize();
      return { status: 'completed' as const, output, exitCode: 0, durationMs: Date.now() - executionStarted };
    }
    const snapshot = shared ?? (check?.kind === 'snapshot' ? snapshotProject(check.entry, options.signal) : undefined);
    const controller = new AbortController();
    const revoked = new AbortController();
    const signal = AbortSignal.any([controller.signal, revoked.signal, ...(options.signal ? [options.signal] : [])]);
    const untrack = trackWorkspaceCommand(cwd, revoked);
    const timer = setTimeout(() => controller.abort(), check ? Math.max(1, Math.min(options.timeoutMs ?? 30000, 30000) - (Date.now() - executionStarted)) : options.timeoutMs ?? executionTimeout.command);
    const outputLimit = 65_536;
    try {
      return await new Promise<ProjectCommandResult>(resolve => {
        const windows = process.platform === 'win32';
        if (!isolated && operation !== 'host') throw new Error('未授权宿主终端。');
        const { executable, args, fallback } = isolated ? { ...isolated, fallback: undefined } : projectShell(command);
        // A nested Node test runner otherwise may skip its suite and still exit successfully.
        const env: NodeJS.ProcessEnv = { ...(isolated?.env ?? process.env) };
        if (check?.kind === 'snapshot' && snapshot) {
          env.SAGE_SNAPSHOT = snapshot.root;
          if (shared) env.SAGE_WORKSPACE = '1';
          env.SAGE_TEST = check.test ? '1' : '0';
          env.SAGE_ENTRY = check.entry;
        }
        delete env.NODE_TEST_CONTEXT;
        const input = check?.kind === 'snapshot' && check.compiler && snapshot
          ? stageCompiler(snapshot.root, check.compiler) : isolated?.source ?? options.stdin;
        const child = spawn(executable, args, { cwd: isolated?.cwd ?? cwd, env, detached: !windows, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        child.stdin.on('error', () => { /* A process may exit without consuming input. */ });
        child.stdin.end(input, 'utf8');
        const stdout: Buffer[] = [], stderr: Buffer[] = [];
        let outputBytes = 0, truncated = false, launchError = '';
        const append = (bytes: Buffer, channel: Buffer[]) => {
          const available = Math.max(0, outputLimit - outputBytes);
          if (bytes.length > available) truncated = true;
          if (available > 0) channel.push(bytes.subarray(0, available));
          outputBytes += Math.min(bytes.length, available);
        };
        let termination: Promise<void> | undefined;
        const abort = () => {
          if (!child.pid) return;
          if (windows) {
            const system32 = process.env.SystemRoot ? `${process.env.SystemRoot}\\System32\\` : '';
            const stop = spawn(`${system32}taskkill.exe`, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
            termination = new Promise<void>(done => {
              stop.once('error', () => { child.kill(); done(); });
              stop.once('close', code => { if (code !== 0) child.kill(); done(); });
            });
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
        child.on('close', async (code, exitSignal) => {
          signal.removeEventListener('abort', abort);
          if (termination) await termination;
          const cancelled = revoked.signal.aborted || Boolean(options.signal?.aborted);
          const timedOut = signal.aborted && !cancelled;
          const error = revoked.signal.aborted ? '文件夹权限已变更，命令已停止。' : cancelled ? '命令已停止。' : timedOut ? '命令执行超时，进程已终止。' : launchError || (code === 0 ? undefined : `命令退出码：${String(code)}`);
          const errorOutput = Buffer.concat(stderr).toString('utf8').trimEnd();
          const output = [shared ? 'Windows 工作区沙箱，含依赖副本，dist 仅临时写入。' : check?.kind === 'snapshot' && (check.compiler
              ? '已使用 Sage 内置 TypeScript 编译器检查副本，未安装项目依赖或写回产物。'
              : 'Windows 沙箱运行只读副本，未启动包管理器，未复制依赖或写回项目。'),
            check?.kind === 'stdin' && 'Windows 沙箱单文件检查。', Buffer.concat(stdout).toString('utf8').trimEnd(), errorOutput && `stderr:\n${errorOutput}`, truncated && '…（输出超过 64 KiB，已截断）'].filter(Boolean).join('\n');
          resolve({ processExited: code !== null || exitSignal !== null, status: cancelled ? 'cancelled' : code === 0 && !launchError && !timedOut ? 'completed' : 'failed', output, error, durationMs: Date.now() - executionStarted, exitCode: code, fallback });
        });
      });
    } finally {
      untrack();
      clearTimeout(timer);
      if (!shared) snapshot?.dispose();
    }
  };
  return !check && options.wrapExecution ? options.wrapExecution(run) : run();
}
