import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-free-model-'))
const fixture = path.join(root, 'scripts', '.free-model-' + process.pid + '.tsx')
const html = path.join(root, '.free-model-' + process.pid + '.html')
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
  const click = async text => {
    await js(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "${text}").click()`)
    await settle()
  }
  await click('免费模型测试')
  for (const [theme,width,height] of [['light',820,640], ['dark',365,510]]) {
    win.setContentSize(width, height)
    await js(`document.documentElement.dataset.theme = '${theme}';document.querySelector('#free-model').focus()`)
    await settle()
    await key('Down')
    assert.equal(await js('document.querySelectorAll("[role=option]").length'), 3)
    await key('Escape')
    await key('Tab')
    assert.ok(await js('document.activeElement.href.startsWith("https://bigmodel.cn/")'))
    await key('Tab')
    assert.equal(await js('document.activeElement.id'), 'free-key')
    assert.deepEqual(await js('(()=>{const s=getComputedStyle(document.activeElement);return [s.borderWidth,s.outlineStyle,s.boxShadow!=="none"]})()'), ['0px','none',true])
    assert.ok(await js('document.querySelector("section").scrollWidth <= innerWidth'))
    fs.writeFileSync(path.join(output, theme + '.png'), (await win.webContents.capturePage()).toPNG())
  }
  await win.webContents.insertText('test-only')
  await settle()
  await click('测试连接')
  assert.ok(await js('!window.saved && window.called === "glm-4.7-flash"'))
  await js('document.querySelector("#free-model").focus()')
  await key('Down')
  await key('End')
  await key('Enter')
  assert.equal(await js('document.querySelector("#free-key").value'), '')
  assert.ok(await js('![...document.querySelectorAll("button")].some(button => button.textContent === "保存并使用")'))
  await js('document.querySelector("#free-key").focus()')
  await win.webContents.insertText('another-fixture')
  await settle()
  await click('测试连接')
  await click('保存并使用')
  assert.deepEqual(await js('window.saved.onlineProfiles[0].models'), ['openrouter/free'])
  assert.equal(await js('window.saved.chat.model'), 'openrouter/free')
  assert.deepEqual(errors, [])
  console.log('Free model UI OK', output)
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  fs.writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
  fs.writeFileSync(fixture, `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import ModelSettings from '../src/renderer/src/components/ModelSettings'
    import Dialog from '../src/renderer/src/components/AppDialogProvider'
    import '../src/renderer/src/styles/global.css'
    window.electronAPI = { testFreeModel: async model => { window.called = model; return { ok: true, message: 'OK' } } }
    document.getElementById('root').style.overflow = 'auto'
    const config = { onlineProfiles: [], chat: { provider: 'ollama', model: 'local' } }
    createRoot(document.getElementById('root')).render(<Dialog><ModelSettings config={config} models={['local']} onChange={c => window.saved = c} /></Dialog>)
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
  if (code !== 0) throw new Error('Free model UI checks failed: ' + code)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
