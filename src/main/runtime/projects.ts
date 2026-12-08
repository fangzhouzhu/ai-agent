import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { addWorkspace, updateWorkspace, listWorkspaces, assertWorkspaceAccess, containsPath } from './workspaces';
import { atomicWriteJsonSync } from './persistence';
import { backupFileOperation, prepareFileOperation, validateFileOperation, withFileOperationLock } from './fileOperations';
import { isRestorePending } from '../storage';

export type Project = { id: string; name: string; root: string; createdAt: number };
export type ProjectEntry = { name: string; path: string; directory: boolean };
const storePath = () => path.join(app.getPath('userData'), 'ai-agent', 'projects.json');
const MAX_BYTES = 2 * 1024 * 1024;
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export function listProjects(): Project[] {
  try {
    const items = JSON.parse(fs.readFileSync(storePath(), 'utf8')) as Project[];
    if (!Array.isArray(items) || items.some(p => !p || typeof p.id !== 'string' || typeof p.name !== 'string' || typeof p.root !== 'string' || !path.isAbsolute(p.root) || typeof p.createdAt !== 'number')) throw new Error('项目列表格式无效。');
    return items;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function getProject(id: string): Project {
  const project = listProjects().find(item => item.id === id);
  if (!project) throw new Error('项目不存在，请重新打开项目。');
  const grant = listWorkspaces().find(item => item.root === project.root);
  if (!grant) throw new Error('项目目录授权已撤销，请重新打开项目。');
  assertWorkspaceAccess(project.root);
  return project;
}

export function openProject(folder: string, name?: string): Project {
  if (isRestorePending()) throw new Error('备份恢复后请重启再打开项目。');
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 100)) throw new Error('项目名称需为 1–100 个字符。');
  const root = fs.realpathSync.native(folder);
  const projects = listProjects();
  if (name !== undefined && projects.some(item => item.root === root)) throw new Error('此文件夹已属于现有项目，请从项目列表中选择。');
  const grants = addWorkspace(folder);
  const grant = grants.find(item => !item.builtin && item.root === root);
  if (!grant) throw new Error('不能将应用内部目录作为项目。');
  updateWorkspace(grant.id, { allowWrite: true, allowDelete: grant.allowDelete });
  const existing = projects.find(item => item.root === root);
  if (existing) return existing;
  const project = { id: projects.some(item => item.id === grant.id) ? randomUUID() : grant.id, name: name?.trim() ?? path.basename(root), root, createdAt: Date.now() };
  atomicWriteJsonSync(storePath(), JSON.stringify([...projects, project]));
  return project;
}

export function updateProject(id: string, name: string | null): Project[] {
  if (isRestorePending()) throw new Error('备份恢复后请重启再修改项目。');
  if (name !== null && (typeof name !== 'string' || !name.trim() || name.length > 100)) throw new Error('项目名称需为 1–100 个字符。');
  const items = listProjects();
  if (!items.some(item => item.id === id)) throw new Error('项目不存在。');
  const next = name === null ? items.filter(item => item.id !== id) : items.map(item => item.id === id ? { ...item, name: name.trim() } : item);
  atomicWriteJsonSync(storePath(), JSON.stringify(next));
  return next;
}

export function editProject(id: string, name: string, folder?: string): Project {
  if (isRestorePending()) throw new Error('备份恢复后请重启再修改项目。');
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new Error('项目名称需为 1–100 个字符。');
  const projects = listProjects();
  const current = projects.find(item => item.id === id);
  if (!current) throw new Error('项目不存在。');
  const root = folder === undefined ? current.root : fs.realpathSync.native(folder);
  if (projects.some(item => item.id !== id && item.root === root)) throw new Error('此文件夹已属于其他项目。');
  if (folder !== undefined) {
    const grant = addWorkspace(root).find(item => !item.builtin && item.root === root);
    if (!grant) throw new Error('不能将应用内部目录作为项目。');
    updateWorkspace(grant.id, { allowWrite: true, allowDelete: grant.allowDelete });
  }
  const updated = { ...current, name: name.trim(), root };
  atomicWriteJsonSync(storePath(), JSON.stringify(projects.map(item => item.id === id ? updated : item)));
  return updated;
}

function projectPath(id: string, relative: string, write = false): string {
  if (typeof relative !== 'string' || path.isAbsolute(relative)) throw new Error('请提供项目内的相对路径。');
  const project = getProject(id);
  const target = path.resolve(project.root, relative);
  if (!containsPath(project.root, target)) throw new Error('路径超出当前项目。');
  const checked = assertWorkspaceAccess(target, write ? 'write' : 'read');
  if (!containsPath(project.root, checked)) throw new Error('路径超出当前项目。');
  return checked;
}

export function listProjectDirectory(id: string, relative = ''): ProjectEntry[] {
  const target = projectPath(id, relative);
  return fs.readdirSync(target, { withFileTypes: true })
    .filter(item => !item.isSymbolicLink() && (item.isFile() || item.isDirectory()))
    .map(item => ({ name: item.name, path: path.join(relative, item.name).replace(/\\/g, '/'), directory: item.isDirectory() }))
    .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
}

export function readProjectFile(id: string, relative: string): { content: string; version: string } {
  const target = projectPath(id, relative);
  const stat = fs.statSync(target);
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('编辑器仅支持不超过 2 MiB 的 UTF-8 文本文件。');
  const data = fs.readFileSync(target);
  if (data.includes(0)) throw new Error('二进制文件无法在代码编辑器中打开。');
  let content: string;
  try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data); }
  catch { throw new Error('文件不是 UTF-8 编码，无法安全编辑。'); }
  return { content, version: hash(data) };
}

export function saveProjectFile(id: string, relative: string, content: string, version: string | null): Promise<{ content: string; version: string }> {
  return withFileOperationLock(async () => {
    if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > MAX_BYTES || (version !== null && typeof version !== 'string')) throw new Error('文件内容或版本无效，文本上限为 2 MiB。');
    const target = projectPath(id, relative, true);
    if (fs.existsSync(target)) {
      if (version === null || readProjectFile(id, relative).version !== version) throw new Error('文件已被 AI 或其他程序修改，请重新加载后再保存。');
    } else if (version !== null) throw new Error('文件已被删除，请重新加载目录。');
    const plan = prepareFileOperation('write_file', { filePath: target, content })!;
    validateFileOperation(plan);
    backupFileOperation(plan, 'project_editor');
    const data = Buffer.from(content, 'utf8');
    if (version === null) {
      // Exclusive creation protects existing files when creating a new entry.
      fs.writeFileSync(target, data, { flag: 'wx' });
    } else {
      const temporary = path.join(path.dirname(target), `.centibot-edit-${randomUUID()}.tmp`);
      try {
        fs.writeFileSync(temporary, data, { flag: 'wx', mode: fs.statSync(target).mode });
        validateFileOperation(plan);
        fs.renameSync(temporary, target);
      } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    }
    return { content, version: hash(data) };
  });
}
