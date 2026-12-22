import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Add --show for a paced visual replay. No Sage main process, preload, model or database.
const show = process.argv.includes('--show')
if (process.versions.electron) {
  const { app, BrowserWindow } = await import('electron')
  const dir = process.argv[2]
  app.setPath('userData', path.join(dir, 'profile'))
  app.whenReady().then(async () => {
    const win = new BrowserWindow({
      width: 1000, height: 600, useContentSize: true, show,
      webPreferences: { sandbox: true, backgroundThrottling: false },
    })
    win.webContents.on('console-message', (_event, level, message) => {
      if (level >= 3) console.error(message)
    })
    try {
      await win.loadFile(path.join(dir, 'index.html'))
      const error = await win.webContents.executeJavaScript(`window.runTests(${show}).catch(error => error.stack)`)
      if (error) throw new Error(error)
      console.log('Streaming Markdown UI passed')
      app.exit(0)
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
} else {
  const { build } = await import('vite')
  const { default: electron } = await import('electron')
  const dir = mkdtempSync(path.join(tmpdir(), 'sage-markdown-'))
  try {
    await build({
      define: { 'process.env.NODE_ENV': JSON.stringify('production') }, configFile: false, publicDir: false, logLevel: 'error',
      build: {
        outDir: dir, minify: false,
        lib: { entry: 'scripts/fixtures/streaming-markdown.jsx', formats: ['iife'], name: 'Fixture', fileName: () => 'fixture.js' },
      },
    })
    writeFileSync(path.join(dir, 'index.html'), `<!doctype html><meta charset="utf-8">
      <link rel="stylesheet" href="style.css"><div id="root" style="display:flex"></div>
      <script src="fixture.js"></script>`)
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const result = spawnSync(electron, [fileURLToPath(import.meta.url), dir, ...(show ? ['--show'] : [])], {
      env, windowsHide: true, stdio: 'inherit', timeout: 60000,
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

