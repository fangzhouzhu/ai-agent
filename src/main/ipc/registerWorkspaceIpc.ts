import { app, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { addWorkspace, listWorkspaces, updateWorkspace } from '../runtime/workspaces';
import { listFileRevisions, restoreFileRevision } from '../runtime/fileOperations';
import { listProjects, openProject, editProject, updateProject, listProjectDirectory, readProjectFile, saveProjectFile } from '../runtime/projects';
import { getCodeChanges, readCodeDiff, undoCodeChanges } from '../runtime/codeChanges';
import { getApprovalMode, setApprovalMode } from '../runtime/approvalMode';
import type { ApprovalMode } from '../../shared/approvalMode';

function assertMainFrame(event: IpcMainInvokeEvent): void {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('只允许应用主窗口管理工作区授权。');
  const url = event.senderFrame.url;
  const developmentOrigin = process.env.ELECTRON_RENDERER_URL;
  const parsed = new URL(url);
  parsed.search = ''; parsed.hash = '';
  const ownRenderer = pathToFileURL(join(app.getAppPath(), 'out/renderer/index.html')).href;
  if (parsed.href !== ownRenderer && !(!app.isPackaged && developmentOrigin && parsed.origin === new URL(developmentOrigin).origin)) throw new Error('工作区授权请求来源无效。');
}

export function registerWorkspaceIpcHandlers(): void {
  const projectSources = new Map<number, { token: string; path: string }>();
  ipcMain.handle('projects:edit', (event, id: string, name: string, token?: string) => {
    assertMainFrame(event);
    const source = token === undefined ? undefined : projectSources.get(event.sender.id);
    if (token !== undefined && (!source || source.token !== token)) throw new Error('请重新选择项目源文件夹。');
    const project = editProject(id, name, source?.path);
    if (source) projectSources.delete(event.sender.id);
    return project;
  });
  ipcMain.handle('projects:pick-source', async event => {
    assertMainFrame(event);
    const selection = await dialog.showOpenDialog({ title: '添加项目源文件夹', properties: ['openDirectory', 'createDirectory'] });
    assertMainFrame(event);
    if (selection.canceled || !selection.filePaths[0]) return null;
    const source = { token: randomUUID(), path: selection.filePaths[0] };
    projectSources.set(event.sender.id, source);
    return source;
  });
  ipcMain.handle('projects:create', (event, token: string, name: string) => {
    assertMainFrame(event);
    const source = projectSources.get(event.sender.id);
    if (!source || source.token !== token) throw new Error('请先选择项目源文件夹。');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new Error('项目名称需为 1–100 个字符。');
    const project = openProject(source.path, name);
    projectSources.delete(event.sender.id);
    return project;
  });
  ipcMain.handle('approval-mode:get', event => { assertMainFrame(event); return getApprovalMode(); });
  ipcMain.handle('approval-mode:set', (event, mode: ApprovalMode) => { assertMainFrame(event); return setApprovalMode(mode); });
  ipcMain.handle('changes:status', (event, ids: string[]) => { assertMainFrame(event); return getCodeChanges(ids); });
  ipcMain.handle('changes:diff', (event, id: string) => { assertMainFrame(event); return readCodeDiff(id); });
  ipcMain.handle('changes:undo', async (event, ids: string[]) => {
    assertMainFrame(event);
    const changes = getCodeChanges(ids).filter(change => !change.reverted);
    if (!changes.length) return [];
    const answer = await dialog.showMessageBox({ type: 'warning', title: '撤销代码改动', message: `撤销这 ${changes.length} 个文件的本轮改动？`, detail: changes.map(change => change.relativePath).join('\n') + '\n仅当文件没有后续修改时才会撤销，并保留撤销前备份。新建文件的撤销需要目录删除权限。', buttons: ['取消', '撤销改动'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1) return null;
    assertMainFrame(event);
    return undoCodeChanges(ids);
  });
  ipcMain.handle('projects:list', event => { assertMainFrame(event); return listProjects(); });
  ipcMain.handle('projects:pick', async event => {
    assertMainFrame(event);
    const selection = await dialog.showOpenDialog({ title: '打开代码项目（允许读取和修改此目录中的文件）', properties: ['openDirectory', 'createDirectory'] });
    assertMainFrame(event);
    return selection.canceled || !selection.filePaths[0] ? null : openProject(selection.filePaths[0]);
  });
  ipcMain.handle('projects:update', (event, id: string, name: string | null) => { assertMainFrame(event); return updateProject(id, name); });
  ipcMain.handle('projects:directory', (event, id: string, relative: string) => { assertMainFrame(event); return listProjectDirectory(id, relative); });
  ipcMain.handle('projects:read', (event, id: string, relative: string) => { assertMainFrame(event); return readProjectFile(id, relative); });
  ipcMain.handle('projects:save', (event, id: string, relative: string, content: string, version: string | null) => { assertMainFrame(event); return saveProjectFile(id, relative, content, version); });
  ipcMain.handle('workspaces:list', event => { assertMainFrame(event); return listWorkspaces(); });
  ipcMain.handle('workspaces:pick', async event => {
    assertMainFrame(event);
    const selection = await dialog.showOpenDialog({ title: '授权 Agent 访问工作目录', properties: ['openDirectory'] });
    assertMainFrame(event);
    return selection.canceled || !selection.filePaths[0] ? listWorkspaces() : addWorkspace(selection.filePaths[0]);
  });
  ipcMain.handle('workspaces:update', (event, id: string, rights: { allowWrite: boolean; allowDelete: boolean } | null) => {
    assertMainFrame(event);
    if (typeof id !== 'string') throw new Error('工作区 ID 无效。');
    return updateWorkspace(id, rights);
  });
  ipcMain.handle('workspaces:revisions', event => { assertMainFrame(event); return listFileRevisions(); });
  ipcMain.handle('workspaces:restore-file', async (event, id: string) => {
    assertMainFrame(event);
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('恢复记录 ID 无效。');
    // The privileged confirmation is owned by main, not a renderer boolean.
    const revision = listFileRevisions().find(item => item.id === id);
    if (!revision) throw new Error('恢复记录不存在。');
    const answer = await dialog.showMessageBox({ type: 'warning', title: '恢复文件', message: '用备份恢复这个文件？当前文件会先另存一份恢复备份。', detail: revision.originalPath, buttons: ['取消', '恢复文件'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1) return false;
    assertMainFrame(event);
    await restoreFileRevision(id);
    return true;
  });
}
