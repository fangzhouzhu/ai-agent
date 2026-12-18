import { dialog, ipcMain, shell } from 'electron'
import { promises as fs } from 'node:fs'
import type { StorageAction, StorageInfo } from '../../shared/storageSettings'
import { assertMainFrame } from './registerWorkspaceIpc'
import { backupRoot, dailyBackup, dataRoot, location, selectDirectory, storageInfo, updateLocation } from '../runtime/dataLocation'
import { backupInWorker } from '../runtime/maintenanceClient'
import { flushStorageWrites, isRestorePending } from '../storage'
import { flushTaskWrites, hasActiveTasks } from '../taskRunner'
import { isShutdownPending } from '../runtime/shutdown'

let running = false
let error = ''
export function registerStorageSettings(isChatBusy: () => boolean) {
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
    const lastBackup = files.filter(name => /^sage-auto-\d{4}-\d\d-\d\d\.json$/.test(name)).sort().pop()
    return { ...await storageInfo(), lastBackup, error: location().automatic ? error : undefined }
  })
}

export function backupRunning() { return running }
