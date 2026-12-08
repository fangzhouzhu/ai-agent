import { BrowserWindow, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';

export async function saveRenderersBeforeQuit(): Promise<void> {
  const windows = BrowserWindow.getAllWindows().filter(window => !window.isDestroyed());
  await Promise.all(windows.map(window => new Promise<void>((resolve, reject) => {
    const id = randomUUID();
    const cleanup = () => { clearTimeout(timer); ipcMain.removeListener('app:prepared-quit', receive); };
    const receive = (event: Electron.IpcMainEvent, response: { id: string; error?: string }) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || response?.id !== id) return;
      cleanup();
      response.error ? reject(new Error(response.error)) : resolve();
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('窗口未完成数据保存，已取消退出。')); }, 15_000);
    ipcMain.on('app:prepared-quit', receive);
    window.webContents.send('app:prepare-quit', { id });
  })));
}
