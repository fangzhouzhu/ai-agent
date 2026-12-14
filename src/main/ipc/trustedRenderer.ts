import { app, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function assertTrustedRenderer(event: IpcMainInvokeEvent, message: string, sourceMessage = message): void {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error(message)
  const renderer = new URL(event.senderFrame.url)
  renderer.search = ''
  renderer.hash = ''
  const ownRenderer = pathToFileURL(join(app.getAppPath(), 'out/renderer/index.html')).href
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (renderer.href !== ownRenderer && !(!app.isPackaged && devUrl && renderer.origin === new URL(devUrl).origin)) {
    throw new Error(sourceMessage)
  }
}
