import { app, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { addWorkspace, listWorkspaces, updateWorkspace } from '../runtime/workspaces';
import { listProjects, openProject, editProject, updateProject, listProjectDirectory, projectPath, readProjectFile, saveProjectFile } from '../runtime/projects';
import { getCodeChanges, previewChange, readCodeDiff, undoCodeChanges } from '../runtime/codeChanges';
import { readFilePreview } from '../runtime/filePreview';
import { getApprovalMode, getApprovalSettings, setApprovalMode } from '../runtime/approvalMode';
import type { ApprovalMode, ApprovalScope } from '../../shared/approvalMode';

export function assertMainFrame(event: IpcMainInvokeEvent): void {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('只允许应用主窗口管理工作区授权。');
  const url = event.senderFrame.url;
  const developmentOrigin = process.env.ELECTRON_RENDERER_URL;
  const parsed = new URL(url);
  parsed.search = ''; parsed.hash = '';
  const ownRenderer = pathToFileURL(join(app.getAppPath(), 'out/renderer/index.html')).href;
  if (parsed.href !== ownRenderer && !(!app.isPackaged && developmentOrigin && parsed.origin === new URL(developmentOrigin).origin)) throw new Error('工作区授权请求来源无效。');
}

export function registerWorkspaceIpcHandlers(): void {
  // Broad access is always an explicit, per-folder choice.
  const initialMode = (): 'ask' | 'auto' => getApprovalMode() === 'ask' ? 'ask' : 'auto';
  const projectSources = new Map<number, { token: string; path: string; mode: ApprovalMode }>();
  ipcMain.handle('projects:edit', (event, id: string, name: string, token?: string) => {
    assertMainFrame(event);
    const source = token === undefined ? undefined : projectSources.get(event.sender.id);
    if (token !== undefined && (!source || source.token !== token)) throw new Error('请重新选择项目源文件夹。');
    const project = editProject(id, name, source?.path, source?.mode);
    if (source) projectSources.delete(event.sender.id);
    return project;
  });
  ipcMain.handle('projects:pick-source', async event => {
    assertMainFrame(event);
    const selection = await dialog.showOpenDialog({ title: '添加项目源文件夹', properties: ['openDirectory', 'createDirectory'] });
    assertMainFrame(event);
    if (selection.canceled || !selection.filePaths[0]) return null;
    const source = { token: randomUUID(), path: selection.filePaths[0], mode: initialMode() };
    projectSources.set(event.sender.id, source);
    return source;
  });
  ipcMain.handle('projects:create', (event, token: string, name: string) => {
    assertMainFrame(event);
    const source = projectSources.get(event.sender.id);
    if (!source || source.token !== token) throw new Error('请先选择项目源文件夹。');
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new Error('项目名称需为 1–100 个字符。');
    const project = openProject(source.path, name, source.mode);
    projectSources.delete(event.sender.id);
    return project;
  });
  ipcMain.handle('approval-mode:get', event => { assertMainFrame(event); return getApprovalMode(); });
  ipcMain.handle('approval-mode:settings', event => { assertMainFrame(event); return getApprovalSettings(); });
  ipcMain.handle('approval-mode:set', (event, mode: ApprovalMode, scope: ApprovalScope = 'regular') => { assertMainFrame(event); return setApprovalMode(mode, scope); });
  ipcMain.handle('changes:status', (event, ids: string[]) => { assertMainFrame(event); return getCodeChanges(ids); });
  ipcMain.handle('files:preview', (event, filePath: string) => { assertMainFrame(event); return readFilePreview(filePath); });
  ipcMain.handle('changes:preview', (event, id: string) => { assertMainFrame(event); return previewChange(id); });
  ipcMain.handle('changes:diff', (event, id: string) => { assertMainFrame(event); return readCodeDiff(id); });
  ipcMain.handle('changes:undo', async (event, ids: string[]) => {
    assertMainFrame(event);
    const changes = getCodeChanges(ids).filter(change => !change.reverted);
    if (!changes.length) return [];
    const answer = await dialog.showMessageBox({ type: 'warning', title: '撤销代码改动', message: `撤销这 ${changes.length} 个文件的本轮改动？`, detail: changes.map(change => change.relativePath).join('\n') + '\n仅当文件没有后续修改时才会撤销。新建文件的撤销需要目录删除权限。', buttons: ['取消', '撤销改动'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer.response !== 1) return null;
    assertMainFrame(event);
    return undoCodeChanges(ids);
  });
  ipcMain.handle('projects:list', event => { assertMainFrame(event); return listProjects(); });
  ipcMain.handle('projects:pick', async event => {
    assertMainFrame(event);
    const selection = await dialog.showOpenDialog({ title: '信任并打开项目（允许读写，删除和运行宿主命令前询问）', properties: ['openDirectory', 'createDirectory'] });
    assertMainFrame(event);
    return selection.canceled || !selection.filePaths[0] ? null : openProject(selection.filePaths[0], undefined, initialMode());
  });
  ipcMain.handle('projects:update', (event, id: string, name: string | null) => { assertMainFrame(event); return updateProject(id, name); });
  ipcMain.handle('projects:directory', (event, id: string, relative: string) => { assertMainFrame(event); return listProjectDirectory(id, relative); });
  ipcMain.handle('projects:preview', (event, id: string, relative: string) => {
    assertMainFrame(event);
    return readFilePreview(projectPath(id, relative));
  });
  ipcMain.handle('projects:read', (event, id: string, relative: string) => { assertMainFrame(event); return readProjectFile(id, relative); });
  ipcMain.handle('projects:save', (event, id: string, relative: string, content: string, version: string | null) => { assertMainFrame(event); return saveProjectFile(id, relative, content, version); });
  ipcMain.handle('workspaces:list', event => { assertMainFrame(event); return listWorkspaces(); });
  ipcMain.handle('workspaces:pick', async event => {
    assertMainFrame(event);
    const selection = await dialog.showOpenDialog({ title: '信任文件夹（允许读写，删除和运行宿主命令前询问）', properties: ['openDirectory'] });
    assertMainFrame(event);
    return selection.canceled || !selection.filePaths[0] ? listWorkspaces() : addWorkspace(selection.filePaths[0], initialMode());
  });
  ipcMain.handle('workspaces:update', (event, id: string, rights: ApprovalMode | null) => {
    assertMainFrame(event);
    if (typeof id !== 'string' || (rights !== null && typeof rights !== 'string')) throw new Error('工作区 ID 无效。');
    return updateWorkspace(id, rights);
  });
}
