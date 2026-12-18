import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-storage-'))
const fixture = path.join(root, 'scripts', '.storage-' + process.pid + '.tsx')
const html = path.join(root, '.storage-' + process.pid + '.html')
const electronFile = path.join(output, 'check.cjs')

async function check(url, output) {
  const { app, BrowserWindow } = require('electron')
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  app.disableHardwareAcceleration()
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const win = new BrowserWindow({ show: false, frame: false, width: 1280, height: 800, webPreferences: { sandbox: true, backgroundThrottling: false } })
  const errors = []
  win.webContents.on('console-message', (_, level, message) => { if (level >= 3) errors.push(message) })
  const js = async code => {
    try { return await win.webContents.executeJavaScript(code) }
    catch (error) { throw new Error(`Renderer check failed: ${code}\n${errors.join('\n')}`, { cause: error }) }
  }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const settle = async () => { await win.webContents.capturePage(); await wait(90) }
  await win.loadURL(url)
  win.webContents.debugger.attach()
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  for (let i = 0; i < 100 && !await js('!!document.querySelector("button")'); i++) await wait(40)
  const key = async keyCode => {
    for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode })
    await settle()
  }
  for (const [theme,width,height] of [['light',760,650], ['dark',365,490]]) {
    win.setContentSize(width, height)
    await js(`document.documentElement.dataset.theme = '${theme}'; document.activeElement.blur(); document.querySelector('button').focus()`)
    await settle()
    assert.ok(await js('document.body.innerText.includes("知识库")'))
    assert.ok(await js('document.querySelector("section").scrollWidth <= innerWidth'))
    await key('Tab')
    assert.equal(await js('document.activeElement.textContent'), '打开目录')
    assert.ok(await js('document.activeElement.matches(":focus-visible") && getComputedStyle(document.activeElement).outlineStyle !== "none"'))
    await key('Tab')
    await key('Tab')
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '自动备份频率')
    fs.writeFileSync(path.join(output, theme + '.png'), (await win.webContents.capturePage()).toPNG())
    await key('Down')
    assert.ok(await js('!!document.querySelector(\'[role="listbox"]\')'))
    await key('Escape')
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '自动备份频率')
  }
  assert.deepEqual(errors, [])
  console.log('Storage UI OK', output)
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  fs.writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
  fs.writeFileSync(fixture, `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import StorageSettings from '../src/renderer/src/components/StorageSettings'
    import '../src/renderer/src/styles/global.css'
    window.electronAPI = { storage: { settings: async () => ({
      root: 'D:/Sage/SageData', backupDir: 'E:/backup/SageBackups', automatic: true,
      sizes: { chats: 14500000, images: 56000000, knowledge: 120000000, other: 2600000 },
    }) } }
    document.getElementById('root').style.overflow = 'auto'
    createRoot(document.getElementById('root')).render(<StorageSettings busy={false} />)
  `)
  await server.listen()
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/' + path.basename(html)
  fs.writeFileSync(electronFile, `(${check.toString()})(${JSON.stringify(url)},${JSON.stringify(output)}).catch(e=>{ console.error(e); require('electron').app.exit(1) })`)
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const code = await new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [electronFile], { env, windowsHide: true, stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', resolve)
  })
  if (code !== 0) throw new Error('Storage UI checks failed: ' + code)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
