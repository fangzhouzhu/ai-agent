import { sep, dirname, extname, isAbsolute, join, relative } from 'node:path'
import { randomUUID } from 'node:crypto'
import { app, dialog, ipcMain, shell } from 'electron'
import { promises as fs } from 'node:fs'
import type { ChatExportFormat, StorageAction, StorageInfo } from '../../shared/storageSettings'
import { assertMainFrame } from './registerWorkspaceIpc'
import { backupRoot, dailyBackup, dataRoot, location, selectDirectory, storageInfo, updateLocation } from '../runtime/dataLocation'
import { backupInWorker, exportInWorker, restoreInWorker } from '../runtime/maintenanceClient'
import { flushStorageWrites, isRestorePending, restoreBackupSnapshot, restoreDataDirectory } from '../storage'
import { flushTaskWrites, hasActiveTasks } from '../taskRunner'
import { isShutdownPending, trackShutdownWork } from '../runtime/shutdown'

let running = false
let error = ''
async function exclusive<T>(work: () => Promise<T>) {
  if (running || isRestorePending()) throw new Error('正在备份、导出或恢复，请稍后再试。')
  running = true
  try { return await trackShutdownWork(work) }
  finally { running = false }
}

async function saveFile(format: 'zip' | ChatExportFormat, conversationId?: string) {
  const backup = format === 'zip'
  const time = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)
  const result = await dialog.showSaveDialog({
    title: backup ? '导出 Sage 备份' : '导出聊天记录',
    defaultPath: join(app.getPath('documents'), `sage-${backup ? 'backup' : 'chats'}-${time}.${format}`),
    filters: [{ name: backup ? 'Sage 备份' : format === 'md' ? 'Markdown' : 'JSON', extensions: [format] }],
  })
  if (result.canceled || !result.filePath) return null
  const filePath = result.filePath
  if (extname(filePath).toLowerCase() !== '.' + format) throw new Error('请选择 .' + format + ' 文件。')
  const dir = await fs.realpath(dirname(filePath))
  const rel = relative(await fs.realpath(dataRoot()), dir)
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) {
    throw new Error('请将文件保存到应用数据目录之外。')
  }
  return exclusive(async () => {
    const tmp = join(dir, '.sage-' + randomUUID() + '.tmp')
    try {
      await flushTaskWrites()
      await flushStorageWrites()
      const count = backup ? await backupInWorker(tmp, 'zip') : await exportInWorker(tmp, format, conversationId)
      await fs.rename(tmp, filePath)
      return { filePath, count }
    } finally { await fs.rm(tmp, { force: true }) }
  })
}

export function registerStorageSettings(isChatBusy: () => boolean) {
  ipcMain.handle('storage:export-chats', (event, format: ChatExportFormat, conversationId?: string) => {
    assertMainFrame(event)
    if (!['json', 'md'].includes(format) || (conversationId !== undefined && (typeof conversationId !== 'string' || !conversationId))) {
      throw new Error('请选择有效的导出格式和会话。')
    }
    return saveFile(format, conversationId)
  })
  ipcMain.handle('diagnostics:export-backup', async event => {
    assertMainFrame(event)
    const saved = await saveFile('zip')
    return saved ? { ok: true, message: '备份导出成功', filePath: saved.filePath, fileCount: saved.count }
      : { ok: false, message: '已取消导出' }
  })
  ipcMain.handle('diagnostics:import-backup', async event => {
    assertMainFrame(event)
    const result = await dialog.showOpenDialog({
      title: '恢复 Sage 备份', properties: ['openFile'], defaultPath: backupRoot(),
      filters: [{ name: 'Sage 备份', extensions: ['zip', 'sqlite', 'json'] }],
    })
    const path = result.filePaths[0]
    if (result.canceled || !path) return { ok: false, message: '已取消导入' }
    return exclusive(async () => {
      if (hasActiveTasks() || isChatBusy()) throw new Error('请先停止正在执行的聊天和后台任务，再导入备份。')
      await flushTaskWrites()
      const ext = extname(path).toLowerCase()
      if (!['.json', '.sqlite', '.zip'].includes(ext)) throw new Error('备份文件格式不受支持。')
      const restored = ext === '.json'
        ? await restoreBackupSnapshot(JSON.parse(await fs.readFile(path, 'utf8')))
        : await restoreDataDirectory(staging => restoreInWorker(path, staging))
      return { ok: true, message: '备份导入成功，重启应用后生效', filePath: path, ...restored, requiresRestart: true }
    })
  })
  const check = async () => {
    if (!location().automatic || running || isRestorePending() || isShutdownPending() || isChatBusy() || hasActiveTasks()) return
    running = true
    try {
      await dailyBackup(async path => {
        await flushTaskWrites()
        await flushStorageWrites()
        await backupInWorker(path)
      })
      error = ''
    } catch (cause) { error = String(cause) }
    finally { running = false }
  }
  setTimeout(check, 30_000).unref()
  setInterval(check, 15 * 60_000).unref()
  ipcMain.handle('storage:settings', async (event, action: StorageAction): Promise<StorageInfo> => {
    assertMainFrame(event)
    if (isRestorePending()) throw new Error('请先重启应用以完成数据恢复。')
    if (action === 'choose-data' || action === 'choose-backup') {
      const backup = action === 'choose-backup'
      const result = await dialog.showOpenDialog({
        title: backup ? '选择备份位置，将创建 SageBackups 子目录' : '选择数据位置，将创建 SageData 子目录',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (!result.canceled && result.filePaths[0]) selectDirectory(result.filePaths[0], backup)
    } else if (action === 'cancel-move') updateLocation({ pending: undefined })
    else if (action === 'enable' || action === 'disable') updateLocation({ automatic: action === 'enable' })
    else if (action === 'open-data' || action === 'open-backup') {
      const dir = action === 'open-data' ? dataRoot() : backupRoot()
      if (action === 'open-backup' && !location().backupDir) await fs.mkdir(dir, { recursive: true })
      const message = await shell.openPath(dir)
      if (message) throw new Error(message)
    }
    if (action === 'enable' || action === 'choose-backup') await check()
    const files = await fs.readdir(backupRoot()).catch(() => [] as string[])
    const lastBackup = files.filter(name => /^sage-auto-\d{4}-\d\d-\d\d\.(sqlite|json)$/.test(name)).sort().pop()
    return { ...await storageInfo(), lastBackup, error: location().automatic ? error : undefined }
  })
}
