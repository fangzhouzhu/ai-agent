import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { assertWorkspaceAccess, projectExecution } from './workspaces';
import { currentProjectRoot } from './projectContext';
import { isProjectOperationAllowed } from './toolPermissions';
import { withFileOperationLock } from './fileOperations';
import { toolPolicies } from '../tools/policy';
import type { ToolApprovalRequest } from './ToolExecutor';
import { diffText } from './codeChanges';
import { isRestorePending } from '../storage';

export type Confirm = (request: ToolApprovalRequest) => Promise<boolean>;
const execute = promisify(execFile);
const windows = process.platform === 'win32';
const gitName = windows ? 'git.exe' : 'git';
function executable() {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, gitName);
    if (lstatSync(file, { throwIfNoEntry: false })) return file;
  }
  throw new Error('找不到已安装的 Git。');
}

export class GitService {
  private readonly root = currentProjectRoot()!;
  private readOptions?: string[];
  constructor(private signal?: AbortSignal) {
    if (!this.root || !isProjectOperationAllowed('read')) throw new Error('需要项目读取授权。');
    const git = assertWorkspaceAccess(path.join(this.root, '.git'));
    if (!lstatSync(git, { throwIfNoEntry: false })?.isDirectory())
      throw new Error('请打开含 .git 目录的仓库根目录。');
  }

  protected git(...args: string[]) { return this.gitAt(this.root, args); }

  protected async gitAt(cwd: string, args: string[]): Promise<string> {
    this.signal?.throwIfAborted();
    assertWorkspaceAccess(this.root);
    const mutation = args[0] === 'add' || args[0] === 'commit';
    if (!mutation && args[0] !== 'config' && !this.readOptions) {
      // Even ls-files --modified can start an external clean filter. Disable them on all reads.
      const keys = await this.git('config', '--name-only', '--list', '-z');
      const filters = new Set(keys.split('\0').map(k => /^filter\.(.+)\.(?:clean|process|smudge)$/i.exec(k)?.[1]).filter(Boolean));
      this.readOptions = [...filters].flatMap(name => ['-c', 'filter.' + name + '.clean=', '-c', 'filter.' + name + '.smudge=',
        '-c', 'filter.' + name + '.process=', '-c', 'filter.' + name + '.required=false']);
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
    const result = await execute(executable(), ['--no-pager', '--literal-pathspecs', '--work-tree=' + cwd, '--git-dir=' + path.join(cwd, '.git'), '-c', 'core.fsmonitor=false',
      '-c', 'color.ui=false', ...(mutation ? [] : this.readOptions ?? []),
      ...args], { cwd, signal: this.signal, timeout: 30000, maxBuffer: 4_000_000, windowsHide: true,
      env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' } });
    return result.stdout;
  }

  private file(name: string, write = false) {
    if (!name || /[\0\r\n:]/.test(name) || path.isAbsolute(name) || name.split(/[\\/]/).some(p => !p || /^(\.{1,2}|\.git)$/i.test(p)))
      throw new Error('只允许指定项目内的单个相对文件路径。');
    const file = assertWorkspaceAccess(path.join(this.root, name), write ? 'write' : 'read');
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink > 1 || stat.size > 1_000_000)) throw new Error('不支持目录、链接或超过 1 MB 的文件。');
    return file;
  }

  protected async head() {
    const ref = (await this.git('rev-parse', '--verify', '--quiet', 'HEAD').catch(error => {
      if (error.code === 1) return '';
      throw error;
    })).trim();
    if (!ref) return '';
    if (!/^[a-f0-9]{40,64}$/.test(ref)) throw new Error('无法确认 HEAD。');
    return ref;
  }

  async status() {
    const staged = await this.git('diff', '--cached', '--no-ext-diff', '--no-textconv', '--name-status', '--no-renames');
    const work = await this.diff();
    return '暂存区\n' + (staged || '无') + '\n相对 HEAD 的工作区（含未跟踪）\n' + (work.map(d => d.name).join('\n') || '无');
  }

  // Read raw blobs, never run repository clean/smudge filters or write a temporary index for review.
  async diff(base?: string, selected?: string[]) {
    if (base && !/^[\w][\w./-]*$/.test(base)) throw new Error('请提供有效的基准分支。');
    const head = await this.head();
    if (base && !head) throw new Error('尚无提交可供分支比较。');
    const from = base ? (await this.git('merge-base', base, head)).trim() : head;
    const changed = base
      ? await this.git('diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', from, head)
      : await this.git('ls-files', '-z', '--modified', '--deleted', '--others', '--exclude-standard');
    const staged = base ? '' : await this.git('diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', ...(head ? [head] : []));
    const names = new Set((changed + staged).split('\0').filter(Boolean));
    const paths = selected ?? [...names];
    if (paths.length > 100) throw new Error('差异超过 100 个文件，请缩小范围。');
    const result = [];
    let bytes = 0;
    for (const name of paths) {
      const file = this.file(name);
      if (!names.has(name)) throw new Error('文件无变更或被忽略：' + name);
      const blob = async (ref: string) => {
        if (!ref) return null;
        const entry = await this.git('ls-tree', '-z', ref, '--', name);
        if (!entry) return null;
        const id = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry)?.[1];
        if (!id) throw new Error('不支持链接或子模块：' + name);
        return this.git('cat-file', 'blob', id);
      };
      const before = await blob(from);
      const after = base ? await blob(head) : lstatSync(file, { throwIfNoEntry: false }) ? readFileSync(file, 'utf8') : null;
      if (before === after) continue;
      const text = (before ?? '') + (after ?? '');
      bytes += Buffer.byteLength(text);
      if (bytes > 4_000_000 || /[\0\ufffd]/.test(text)) throw new Error('差异过大或含非 UTF-8 文本：' + name);
      result.push({ name, before, after, lines: diffText(before, after) });
    }
    return result;
  }

  async select(action: 'preview' | 'stage' | 'commit', paths: string[], message: string, confirm: Confirm) {
    if (!paths.length || new Set(paths).size !== paths.length || paths.length > 50) throw new Error('请从第二行起逐行指定 1–50 个不同文件。');
    if (action === 'commit' && (!message.trim() || message.startsWith('-'))) throw new Error('请填写提交说明。');
    const inspect = async () => {
      this.readOptions = undefined;
      const head = await this.head();
      const selected = await this.diff(undefined, paths);
      if (selected.length !== paths.length) throw new Error('选中文件没有实际修改。');
      const staged = await this.git('diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames', '--raw', '--no-abbrev', '-z', ...(head ? [head] : []), '--', ...paths);
      const overlap = (await this.git('diff', '--cached', '--no-renames', '--name-only', '-z', '--', ...paths)).split('\0').filter(Boolean);
      const removed = await this.git('diff', '--cached', '--no-renames', '--diff-filter=D', '--name-only', '-z', '--', ...paths);
      if (removed.split('\0').some(p => p && lstatSync(this.file(p), { throwIfNoEntry: false })))
        throw new Error('已暂存删除的文件在工作区重新出现，请先核对。');
      if (overlap.length && await this.git('diff', '--no-ext-diff', '--no-textconv', '--name-only', '--', ...overlap))
        throw new Error('选中文件存在暂存与工作区差异，请先核对，避免覆盖部分暂存。');
      const key = createHash('sha256').update(JSON.stringify([head, staged, selected])).digest('hex');
      return { key, preview: formatDiff(selected), unstaged: paths.filter(p => !overlap.includes(p)) };
    };
    const authorize = () => {
      this.signal?.throwIfAborted();
      if (isRestorePending() || projectExecution(this.root) !== 'host' || !isProjectOperationAllowed('host'))
        throw new Error('Git 写操作需要宿主命令授权。');
      assertWorkspaceAccess(this.root, 'write');
      for (const name of paths) this.file(name, true);
    };
    if (action !== 'preview') authorize();
    const snapshot = await inspect();
    if (action === 'preview') return snapshot.preview;
    const approved = await confirm({ toolName: 'run_project_command', policy: toolPolicies.run_project_command,
      args: { command: 'git ' + action, files: paths }, preview: (action === 'commit' ? '提交 ' + message : '暂存') +
        '（整文件，含未跟踪文件，可能运行仓库过滤器与提交钩子）\n' + paths.join('\n') + '\n' + snapshot.preview });
    if (!approved) return '已取消 Git 操作。';
    return withFileOperationLock(async () => {
      authorize();
      if ((await inspect()).key !== snapshot.key) throw new Error('审批后文件、暂存区或 HEAD 已变化。');
      authorize();
      if (snapshot.unstaged.length) await this.git('add', '--', ...snapshot.unstaged);
      if (action === 'stage') return '已暂存\n' + paths.join('\n');
      authorize();
      try { return await this.git('commit', '--only', '-m', message, '--', ...paths); }
      catch (error) { throw new Error('提交未确认，选中文件可能已暂存，请核对 Git 状态。' + String(error)); }
    });
  }
}

export type Changes = Awaited<ReturnType<GitService['diff']>>;
export function formatDiff(changes: Changes) {
  const text = changes.map(({ name, lines, before, after }) => (before === null ? '新增 ' : after === null ? '删除 ' : '修改 ') +
    name + '\n' + lines.filter(l => l.kind !== 'context').map(l => (l.kind === 'added' ? '+' + l.newLine : '-' + l.oldLine) +
    ' ' + l.text).join('\n')).join('\n\n');
  if (text.length > 60000) throw new Error('预览过大，请减少文件数量。');
  return text ? '~~~diff\n' + text + '\n~~~' : '没有差异。';
}
