import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-workbench-'))
const previewFile = path.join(output, 'underwater.html')
fs.writeFileSync(previewFile, '<!doctype html><html><head><title>Reef Drift</title></head><body><h1>Local page</h1><script>document.body.dataset.ready = "yes"</script></body></html>')
const fixture = path.join(root, 'scripts', '.workbench-' + process.pid + '.tsx')
const html = path.join(root, '.workbench-' + process.pid + '.html')
const electronFile = path.join(output, 'check.cjs')

async function check(url, output) {
  const { app, BrowserWindow } = require('electron')
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  app.disableHardwareAcceleration()
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const win = new BrowserWindow({ show: false, width: 1090, height: 780, webPreferences: { sandbox: true, webviewTag: true, backgroundThrottling: false } })
  const errors = []
  win.webContents.on('console-message', (_, level, message) => { if (level >= 3) errors.push(message) })
  const js = async code => {
    try { return await win.webContents.executeJavaScript(code) }
    catch (error) { throw new Error(`Renderer check failed: ${code}\n${errors.join('\n')}`, { cause: error }) }
  }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const settle = async () => { await win.webContents.capturePage(); await wait(90) }
  const click = async text => {
    const found = await js(`(() => {
      const target = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === ${JSON.stringify(text)} || el.getAttribute('aria-label') === ${JSON.stringify(text)})
      target?.click()
      return !!target
    })()`)
    assert.ok(found, 'Missing ' + text + ': ' + await js('document.body.innerText'))
    await settle()
  }
  const input = async (name, value) => {
    await js(`(() => {
      const el = document.querySelector('[aria-label="' + ${JSON.stringify(name)} + '"]')
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el, ${JSON.stringify(value)})
      el.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    await settle()
  }
  const capture = async file => {
    await settle()
    fs.writeFileSync(path.join(output, file + '.png'), (await win.webContents.capturePage()).toPNG())
    assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'))
  }
  await win.loadURL(url)

  await wait(1200)
  win.setContentSize(1000, 750)
  await js("document.querySelector('[aria-label=项目执行过程] > summary').click()")
  await settle()
  await js("document.querySelector('[aria-label=项目执行过程]').scrollIntoView()")
  await capture('real-progress')
  await js("document.querySelector('[aria-label=项目执行过程] > summary').click()")
  await settle()
  await js("document.querySelector('[aria-label=项目执行过程]').scrollIntoView()")
  await capture('real-completion')
  console.log(output,errors)
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  fs.writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
  fs.writeFileSync(fixture, `
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import Dialog from '../src/renderer/src/components/AppDialogProvider'
    import Sidebar from '../src/renderer/src/components/Sidebar'
    import ChatArea from '../src/renderer/src/components/ChatArea'
    import desk from '../src/renderer/src/components/Workbench.module.css'
    import Workbench from '../src/renderer/src/components/Workbench'
    import ExtensionCenter from '../src/renderer/src/components/ExtensionCenter'
    import AutomationPanel from '../src/renderer/src/components/AutomationPanel'
    import OutputCenter from '../src/renderer/src/components/OutputCenter'
    import '../src/renderer/src/styles/global.css'

    const record = ${fs.readFileSync(process.env.RECORD,'utf8')}
    window.electronAPI={changes:{status:async()=>record.assistant.fileChanges}}
    createRoot(document.getElementById('root')).render(<Dialog><div style={{height:'100vh',display:'flex',flexDirection:'column'}}><ChatArea messages={[{id:'ask',role:'user',content:record.message},record.assistant]} isLoading={false} onPreviewFile={()=>{}}/></div></Dialog>)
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
  if (code !== 0) throw new Error('Workbench UI checks failed: ' + code)
} finally {
  await server.close()
  for (const file of [fixture, html, previewFile]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
