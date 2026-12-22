import type { ApprovalMode } from '../../shared/approvalMode';
import { dataRoot, privateRoots } from './dataLocation'
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { atomicWriteJsonSync } from './persistence';
import { isRestorePending } from '../storage';
import { currentProjectDirectory, currentProjectRoot } from './projectContext';

export type WorkspaceRights = { allowWrite: boolean; allowDelete: boolean; execution?: 'isolated' | 'host' };
export type WorkspaceGrant = WorkspaceRights & { approvalMode?: ApprovalMode; id: string; root: string; builtin?: boolean };
export type FileAccess = 'read' | 'write' | 'delete';

export function artifactRoot(): string {
  return path.join(dataRoot(), 'artifacts');
}

export function isConversationWorkspace(root: string) {
  return path.dirname(root) === path.join(artifactRoot(), 'conversations') && /^[a-f0-9]{32}$/.test(path.basename(root));
}

export function conversationWorkspace(id: string): string {
  const key = createHash('sha256').update(id).digest('hex').slice(0, 32);
  const root = assertWorkspaceAccess(path.join(artifactRoot(), 'conversations', key), 'write');
  fs.mkdirSync(root, { recursive: true });
  return assertWorkspaceAccess(root, 'write');
}
const storePath = () => path.join(dataRoot(), 'workspaces.json');

export function containsPath(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

export function canonicalPath(input: string): string {
  if (typeof input !== 'string' || !input.trim() || /[\x00-\x1f]/.test(input)) throw new Error('文件路径无效。');
  if (process.platform === 'win32' && (/^\\\\[?.]\\/.test(input) || /:/.test(input.replace(/^[a-z]:/i, '')) ||
    input.split(/[\\/]/).some(part => /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))) {
    throw new Error('不允许设备路径、备用数据流或不明确的 Windows 文件名。');
  }
  let current = path.resolve(input);
  const missing: string[] = [];
  while (true) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing.reverse());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // A dangling link must not be treated as a new file.
      try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error('不允许悬空链接。'); }
      catch (statError) { if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') throw statError; }
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

function assertSystemBoundary(target: string): void {
  const roots = process.platform === 'win32'
    ? [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData]
    : ['/bin', '/sbin', '/usr', '/etc', '/System', '/proc', '/sys', '/dev'];
  if (roots.some(root => root && containsPath(canonicalPath(root), target))) throw new Error(`拒绝访问受保护的系统路径：${target}`);
  if (privateRoots().some(root => containsPath(canonicalPath(root), target)) && !containsPath(canonicalPath(artifactRoot()), target)) {
    throw new Error('Agent 不允许读取或修改应用配置、密钥、日志及恢复备份。');
  }
}

function userGrants(): WorkspaceGrant[] {
  let grants: WorkspaceGrant[];
  try { grants = JSON.parse(fs.readFileSync(storePath(), 'utf8')) as WorkspaceGrant[]; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    // An old backup could contain a grant the user has already revoked.
    throw new Error('工作区授权数据无法读取，已停止文件访问；请修复授权数据后重试。');
  }
  if (!Array.isArray(grants) || grants.some(grant => !grant || typeof grant.id !== 'string' || typeof grant.root !== 'string' || !path.isAbsolute(grant.root) || path.dirname(grant.root) === grant.root ||
    (grant.approvalMode !== undefined && (!['ask', 'auto', 'full'].includes(grant.approvalMode) ||
      !grant.allowWrite || !grant.allowDelete || grant.execution !== (grant.approvalMode === 'full' ? 'host' : undefined))) ||
    (grant.execution !== undefined && grant.execution !== 'isolated' && grant.execution !== 'host') ||
    typeof grant.allowWrite !== 'boolean' || typeof grant.allowDelete !== 'boolean')) throw new Error('项目访问记录无效，无法执行文件操作。');
  return grants;
}

export function listWorkspaces(): WorkspaceGrant[] {
  return [{ id: 'artifacts', root: artifactRoot(), allowWrite: true, allowDelete: true, builtin: true }, ...userGrants().map(grant => ({ ...grant, builtin: false }))];
}

export function addWorkspace(selectedFolder: string, mode?: ApprovalMode): WorkspaceGrant[] {
  if (isRestorePending()) throw new Error('备份恢复后请重启再修改授权。');
  const root = canonicalPath(selectedFolder);
  assertSystemBoundary(root);
  if (!fs.statSync(root).isDirectory() || path.dirname(root) === root) throw new Error('请选择具体的工作目录，不能授权整个磁盘。');
  const grants = userGrants();
  const existing = grants.find(grant => grant.root === root);
  if (existing && mode && !existing.approvalMode && !existing.allowWrite && !existing.execution) {
    return updateWorkspace(existing.id, mode);
  }
  if (!existing) {
    const rights = mode ? modeRights(mode) : { allowWrite: false, allowDelete: false };
    grants.push({ id: randomUUID(), root, ...rights });
    atomicWriteJsonSync(storePath(), JSON.stringify(grants));
  }
  return listWorkspaces();
}

const activeCommands = new Map<string, Set<AbortController>>();

export function trackWorkspaceCommand(root: string, controller: AbortController): () => void {
  const commands = activeCommands.get(root) ?? new Set<AbortController>();
  activeCommands.set(root, commands);
  commands.add(controller);
  return () => {
    commands.delete(controller);
    if (!commands.size) activeCommands.delete(root);
  };
}

function modeRights(mode: ApprovalMode): WorkspaceRights & { approvalMode: ApprovalMode } {
  if (!['ask', 'auto', 'full'].includes(mode)) throw new Error('审批模式无效。');
  return { approvalMode: mode, allowWrite: true, allowDelete: true, execution: mode === 'full' ? 'host' : undefined };
}

export function updateWorkspace(id: string, change: WorkspaceRights | ApprovalMode | null): WorkspaceGrant[] {
  const rights = typeof change === 'string' ? modeRights(change) : change;
  if (isRestorePending()) throw new Error('备份恢复后请重启再修改授权。');
  if (rights !== null && (!rights || typeof rights.allowWrite !== 'boolean' || typeof rights.allowDelete !== 'boolean')) throw new Error('工作区权限格式无效。');
  if (rights?.execution !== undefined && rights.execution !== 'isolated' &&
    !(rights.execution === 'host' && rights.allowWrite && rights.allowDelete)) throw new Error('命令授权无效。');
  const grants = userGrants();
  const previous = grants.find(grant => grant.id === id);
  if (!previous) throw new Error('授权不存在或不可修改。');
  const approvalMode = typeof change === 'string' ? change : undefined;
  const next = rights === null ? grants.filter(grant => grant.id !== id) : grants.map(grant =>
    grant.id === id ? { ...grant, approvalMode, allowWrite: rights.allowWrite, allowDelete: rights.allowDelete, execution: rights.execution } : grant);
  atomicWriteJsonSync(storePath(), JSON.stringify(next));
  if (!rights || previous.approvalMode !== approvalMode || previous.execution !== rights.execution || previous.allowWrite !== rights.allowWrite ||
    previous.allowDelete !== rights.allowDelete) {
    for (const [cwd, commands] of activeCommands)
      if (containsPath(previous.root, cwd)) commands.forEach(controller => controller.abort());
  }
  return listWorkspaces();
}

export function assertWorkspaceAccess(input: string, access: FileAccess = 'read'): string {
  const projectRoot = currentProjectRoot();
  if (projectRoot) input = path.resolve(currentProjectDirectory() ?? projectRoot, input);
  const lexical = path.resolve(input);
  if (projectRoot && !containsPath(projectRoot, lexical)) throw new Error('文件路径超出当前项目。');
  const target = canonicalPath(input);
  if (projectRoot && !containsPath(projectRoot, target)) throw new Error('文件路径超出当前项目。');
  assertSystemBoundary(target);
  const grants = listWorkspaces().filter(grant => {
    const anchor = path.resolve(grant.root);
    const realRoot = canonicalPath(grant.root);
    return path.relative(anchor, realRoot) === '' && containsPath(anchor, lexical) && containsPath(realRoot, target);
  });
  const specific = grants.sort((a, b) => b.root.length - a.root.length)[0];
  const permits = (grant?: WorkspaceGrant) => grant && (access === 'read' || (access === 'write' ? grant.allowWrite : grant.allowDelete));
  // A parent grant cannot restore a revoked project grant. A writable child
  // cannot raise the ceiling of a read-only project either.
  const scope = projectRoot && !containsPath(artifactRoot(), projectRoot)
    ? grants.find(grant => grant.root === projectRoot) : specific;
  if (!scope || !permits(specific) || !permits(scope)) {
    throw new Error(`未授权${access === 'read' ? '读取' : access === 'write' ? '写入' : '删除'}路径：${input}。请检查设置 → 权限审批中的文件夹权限。`);
  }
  // Reject links even if they currently point inside the grant. Descendant
  // traversal also calls this check, so a later junction cannot widen access.
  const root = scope.root;
  let cursor = lexical;
  while (containsPath(root, cursor)) {
    try {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink()) throw new Error(`不允许通过符号链接或目录联接访问：${cursor}`);
      if (access !== 'read' && stat.isFile() && stat.nlink > 1) throw new Error(`不允许修改有多个硬链接的文件：${cursor}`);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (cursor === root) break;
    cursor = path.dirname(cursor);
  }
  return target;
}

export function assertNotWorkspaceRoot(target: string): void {
  if (listWorkspaces().some(grant => path.relative(canonicalPath(grant.root), canonicalPath(target)) === '')) throw new Error('不能移动、删除或覆盖工作区根目录。');
}

// Only the interactive command runner may request one-off host access.
export function projectExecution(root: string, interactive = false): WorkspaceRights['execution'] {
  if (containsPath(artifactRoot(), root)) return 'isolated';
  const grants = listWorkspaces();
  const execution = (grant: WorkspaceGrant) => grant.execution ?? (interactive && grant.approvalMode ? 'host' : undefined);
  const project = grants.find(grant => grant.root === root);
  const mode = project && execution(project);
  const cwd = currentProjectDirectory();
  if (!mode || !cwd || cwd === root || currentProjectRoot() !== root) return mode;
  const nested = grants.filter(grant => containsPath(root, grant.root) && containsPath(grant.root, cwd));
  if (nested.some(grant => !execution(grant))) return undefined;
  return nested.some(grant => grant.execution === 'isolated') ? 'isolated' : mode;
}

export function hasTrustedProjectAccess(): boolean {
  const root = currentProjectRoot();
  if (!root) return false;
  try {
    assertWorkspaceAccess(currentProjectDirectory() ?? root, 'write');
    return true;
  } catch {
    return false;
  }
}

export function describeWorkspaces(): string {
  const projectRoot = currentProjectRoot();
  if (projectRoot) return `当前代码项目：${projectRoot}\n文件工具仅允许访问此项目。相对路径以本次任务的工作目录为基准。先检查现有代码再修改，遵循项目中的 AGENTS.md，完成后说明修改和验证结果。`;
  return '文件工具仅允许访问以下工作区（路径外拒绝访问）：\n' + listWorkspaces().map(grant =>
    `- ${grant.root}：读取${grant.allowWrite ? '、写入' : ''}${grant.allowDelete ? '、删除' : ''}`,
  ).join('\n');
}
