import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const script = fileURLToPath(import.meta.url)
const root = path.resolve(path.dirname(script), '..')

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-icon-render-'))
  const env = { ...process.env, CENTIBOT_ICON_PROFILE: profile }
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(require('electron'), [script], { env, stdio: 'inherit', windowsHide: true })
  // Only remove the isolated profile created by this invocation.
  if (path.dirname(path.resolve(profile)) === path.resolve(os.tmpdir()) && path.basename(profile).startsWith('centibot-icon-render-')) {
    try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* Windows can briefly retain a Chromium file handle. */ }
  }
  if (result.error) throw result.error
  process.exit(result.status ?? 1)
} else {
  const { app, BrowserWindow } = require('electron')
  app.setPath('userData', process.env.CENTIBOT_ICON_PROFILE)
  app.commandLine.appendSwitch('force-device-scale-factor', '1')
  app.whenReady().then(async () => {
    const window = new BrowserWindow({
      width: 1024, height: 1024, frame: false, show: false,
      transparent: true, backgroundColor: '#00000000',
      webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false },
    })
    let failed = false
    try {
      const svg = fs.readFileSync(path.join(root, 'src/renderer/src/assets/brand/centibot.svg'), 'utf8')
      const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${svg.replace('width="512" height="512"', 'width="1024" height="1024"')}</body></html>`
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
      await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 100))')
      const image = await window.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 })
      if (image.isEmpty()) throw new Error('Logo renderer returned an empty image.')
      const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024]
      const pngs = new Map(sizes.map(size => [size, image.resize({ width: size, height: size, quality: 'best' }).toPNG()]))
      const output = path.join(root, 'build')
      fs.mkdirSync(output, { recursive: true })
      fs.writeFileSync(path.join(output, 'icon.png'), pngs.get(1024))
      fs.writeFileSync(path.join(output, 'logo.svg'), svg)

      // Modern Windows ICO files support PNG entries with alpha at every size.
      const icoSizes = sizes.filter(size => size <= 256)
      const header = Buffer.alloc(6 + icoSizes.length * 16)
      header.writeUInt16LE(1, 2)
      header.writeUInt16LE(icoSizes.length, 4)
      let offset = header.length
      icoSizes.forEach((size, index) => {
        const entry = 6 + index * 16
        const png = pngs.get(size)
        header[entry] = size === 256 ? 0 : size
        header[entry + 1] = size === 256 ? 0 : size
        header.writeUInt16LE(1, entry + 4)
        header.writeUInt16LE(32, entry + 6)
        header.writeUInt32LE(png.length, entry + 8)
        header.writeUInt32LE(offset, entry + 12)
        offset += png.length
      })
      fs.writeFileSync(path.join(output, 'icon.ico'), Buffer.concat([header, ...icoSizes.map(size => pngs.get(size))]))

      const chunks = [['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]].map(([type, size]) => {
        const png = pngs.get(size)
        const chunk = Buffer.alloc(8)
        chunk.write(type, 0, 'ascii')
        chunk.writeUInt32BE(png.length + 8, 4)
        return Buffer.concat([chunk, png])
      })
      const icnsHeader = Buffer.alloc(8)
      icnsHeader.write('icns', 0, 'ascii')
      icnsHeader.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4)
      fs.writeFileSync(path.join(output, 'icon.icns'), Buffer.concat([icnsHeader, ...chunks]))
      console.log('Generated Centibot SVG, 1024px PNG, 7-size Windows ICO and macOS ICNS.')
    } catch (error) {
      failed = true
      console.error(error)
    } finally {
      window.destroy()
      app.exit(failed ? 1 : 0)
    }
  }).catch(error => { console.error(error); app.exit(1) })
}
