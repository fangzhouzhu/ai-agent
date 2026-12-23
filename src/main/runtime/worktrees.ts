import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { GitService, type Confirm } from './gitService';
import { app } from 'electron';
import { assertWorkspaceAccess, projectExecution } from './workspaces';
import { currentProjectRoot, currentProjectStore } from './projectContext';
import { isProjectOperationAllowed } from './toolPermissions';
import { withFileOperationLock } from './fileOperations';
import { isRestorePending } from '../storage';
import { toolPolicies } from '../tools/policy';
import { runProjectPatch } from './projectPatch';
import { textAt } from './changeSet';

const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const busy = new Set<string>();
export class Worktrees extends GitService {
  private repo = currentProjectRoot()!;
  private base: string;
  constructor(private approve: Confirm, private abort?: AbortSignal, legacy = false) {
    super(abort);
    const chat = !legacy && currentProjectStore()?.chat;
    const namespace = chat ? JSON.stringify([this.repo, chat]) : this.repo;
    this.base = path.join(app.getPath('userData'), 'coding-trees', createHash('sha256').update(namespace).digest('hex'));
  }

  private guard() {
    this.abort?.throwIfAborted();
    if (isRestorePending() || projectExecution(this.repo) !== 'host' || !isProjectOperationAllowed('host'))
      throw new Error('工作树管理需要宿主命令授权。');
    assertWorkspaceAccess(this.repo, 'write');
    for (const dir of [path.dirname(this.base), this.base])
      if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('工作树根目录不能是链接。');
  }

  async list() {
    this.guard();
    const records = (await this.git('worktree', 'list', '--porcelain', '-z')).split('\0\0');
    return records.flatMap(row => {
      const dir = row.split('\0')[0].slice(9);
      return path.relative(path.dirname(dir), this.base) === '' && valid.test(path.basename(dir))
        ? [path.basename(dir)] : [];
    });
  }

  private async locate(id: string) {
    if (!valid.test(id) || !(await this.list()).includes(id)) throw new Error('当前项目没有该工作树。');
    const dir = path.join(this.base, id);
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(path.join(dir, '.git')).isFile())
      throw new Error('工作树身份异常。');
    const common = (await this.gitAt(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
    if (path.relative(common, path.join(this.repo, '.git'))) throw new Error('工作树不属于原仓库。');
    return dir;
  }

  private confirm(command: string, preview: string) {
    return this.approve({ toolName: 'run_project_command', policy: toolPolicies.run_project_command, args: { command }, preview });
  }

  async create() {
    this.guard();
    const ref = await this.head();
    if (!ref) throw new Error('请先创建初始提交。');
    const id = randomUUID();
    const dir = path.join(this.base, id);
    if (!await this.confirm('git worktree add', '从已提交版本 ' + ref + ' 创建独立工作树，不复制本地未提交内容。\n' + dir))
      throw new Error('已取消创建工作树。');
    await withFileOperationLock(async () => {
      this.guard();
      if (fs.existsSync(dir)) throw new Error('目标已存在。');
      fs.mkdirSync(this.base, { recursive: true });
      await this.git('-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
        'worktree', 'add', '--detach', dir, ref);
    });
    return { id, dir, ref };
  }

  async treeStatus(id: string) {
    const dir = await this.locate(id);
    return { dir, head: (await this.gitAt(dir, ['rev-parse', 'HEAD'])).trim(),
      status: await this.gitAt(dir, ['status', '--porcelain', '--untracked-files=all', '--ignored', '--ignore-submodules=none']) };
  }

  async remove(id: string) {
    const verify = async () => {
      if (busy.has(id)) throw new Error('工作树仍有运行中的任务。');
      assertWorkspaceAccess(this.repo, 'delete');
      const info = await this.treeStatus(id);
      if (info.status) throw new Error('工作树存在未提交、未跟踪或忽略的文件，已保留。');
      await this.git('merge-base', '--is-ancestor', info.head, 'HEAD').catch(() => { throw new Error('仍有未合并提交，已保留。'); });
      return info;
    };
    const original = await verify();
    if (!await this.confirm('git worktree remove', '移除已合并且干净的工作树\n' + original.dir)) return '已取消移除。';
    return withFileOperationLock(async () => {
      const current = await verify();
      if (current.head !== original.head) throw new Error('工作树版本变化。');
      await this.git('worktree', 'remove', current.dir);
      return '已移除 ' + id;
    });
  }

  async use<T>(id: string, work: (dir: string) => Promise<T>) {
    if (busy.has(id)) throw new Error('工作树已占用。');
    busy.add(id);
    try { return await work(await this.locate(id)); } finally { busy.delete(id); }
  }

  async apply(id: string, name: string) {
    return this.use(id, async dir => {
      const source = treeFile(dir, name);
      const target = assertWorkspaceAccess(name, 'write');
      const original = textAt(target);
      const committed = await this.gitAt(dir, ['show', 'HEAD:' + name]);
      if (!original || original.replace(/\r\n/g, '\n') !== committed.replace(/\r\n/g, '\n'))
        throw new Error('主目录文件已变化，拒绝覆盖。');
      const content = fs.readFileSync(source, 'utf8');
      if (content.includes('\0') || content.includes('\uFFFD')) throw new Error('仅允许应用 UTF-8 文本。');
      if (content === original) return '没有需要应用的修改。';
      if (!await this.confirm('apply_patch', '将工作树 ' + id + ' 的 ' + name + ' 应用到当前项目。\n' + content))
        return '已取消应用。';
      this.guard();
      if (textAt(target) !== original) throw new Error('审批过程中主目录文件已变化。');
      if (fs.readFileSync(treeFile(dir, name), 'utf8') !== content) throw new Error('审批过程中工作树文件已变化。');
      const result = await runProjectPatch([{ action: 'replace', filePath: name, search: original, content }],
        { protectExisting: false, signal: this.abort, confirm: async () => true });
      return result.output;
    });
  }
}

export function treeFile(dir: string, name: string) {
  if (!name || path.isAbsolute(name) || /[:\\\x00-\x1f]/.test(name)) throw new Error('文件路径无效。');
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('工作树目录无效。');
  let target = dir;
  for (const part of name.split('/')) {
    if (!part || /^(\.{1,2}|\.git)$/i.test(part) || /[. ]$/.test(part)) throw new Error('文件路径无效。');
    target = path.join(target, part);
    if (fs.lstatSync(target).isSymbolicLink()) throw new Error('不允许链接。');
  }
  const stat = fs.lstatSync(target);
  if (!stat.isFile() || stat.nlink > 1 || stat.size > 100000) throw new Error('请选择不超过 100 KB 的普通文件。');
  return target;
}
