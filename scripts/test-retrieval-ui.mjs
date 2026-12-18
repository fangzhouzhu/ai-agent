import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-retrieval-'))
const fixture = path.join(root, 'scripts', '.retrieval-' + process.pid + '.tsx')
const html = path.join(root, '.retrieval-' + process.pid + '.html')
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
  for (const [theme, width, height] of [['light', 820, 560], ['dark', 365, 510]]) {
    win.setContentSize(width, height)
    await js("document.documentElement.dataset.theme = '" + theme + "';document.querySelector('button').focus()")
    await settle()
    const selectWidth = () => js('document.querySelector("button").offsetWidth')
    assert.equal(await selectWidth(), 240)
    await key('Down')
    assert.equal(await js('document.querySelectorAll("[role=option]").length'), 3)
    await key('End')
    await key('Enter')
    await key('Tab')
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '向量模型 ID')
    await win.webContents.insertText('embedding-3')
    await settle()
    assert.equal(await js("window.saved.retrieval.profileId"), 'api')
    assert.equal(await js("window.saved.retrieval.model"), 'embedding-3')
    assert.deepEqual(await js('(()=>{const s=getComputedStyle(document.activeElement);return [s.borderWidth,s.outlineStyle,s.boxShadow!=="none"]})()'), ['0px','none',true])
    assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'))
    fs.writeFileSync(path.join(output, theme + '.png'), (await win.webContents.capturePage()).toPNG())
    await js("document.querySelector('button').focus()")
    await key('Down')
    assert.equal(await selectWidth(), 240)
    assert.ok(await js('[...document.querySelectorAll("[role=option] span")].every(el => el.scrollWidth <= el.clientWidth)'))
    await key('Home')
    await key('Enter')
    assert.equal(await js("window.saved.retrieval.provider"), 'keyword')
  }
  assert.deepEqual(errors, [])
  console.log('Retrieval UI OK', output)
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  fs.writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
  fs.writeFileSync(fixture, `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import RetrievalSettings from '../src/renderer/src/components/RetrievalSettings'
    import '../src/renderer/src/styles/global.css'
    function Test() {
      const [config, setConfig] = React.useState({ onlineProfiles: [{ id: 'api', name: '智谱 AI' }] })
      return <RetrievalSettings config={config} onChange={value => { window.saved = value; setConfig(value) }} />
    }
    createRoot(document.getElementById('root')).render(<Test />)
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
  if (code !== 0) throw new Error('Retrieval UI checks failed: ' + code)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
