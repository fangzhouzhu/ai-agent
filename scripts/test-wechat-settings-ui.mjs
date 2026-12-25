import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-wechat-settings-ui-'))
const fixture = path.join(root, 'scripts', `.wechat-settings-${process.pid}.tsx`)
const html = path.join(root, `.wechat-settings-${process.pid}.html`)
const runner = path.join(output, 'check.cjs')
fs.writeFileSync(html, `<html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
fs.writeFileSync(fixture, `
  import React from 'react'
  import './check-primary-buttons.mjs'
  import Panel from '../src/renderer/src/components/WechatBotPanel'
  import { createRoot } from 'react-dom/client'
  import Settings from '../src/renderer/src/components/WechatBotSettings'
  import Dialog from '../src/renderer/src/components/AppDialogProvider'
  import '../src/renderer/src/styles/global.css'
  const qrDataUrl = ${JSON.stringify(await require('qrcode').toDataURL('https://example.org/test/fixture/wechat-clawbot/settings/preview/qr', { margin: 1, width: 330 }))}
  window.statusFixture = { status: 'idle', updatedAt: Date.now() }
  window.electronAPI = {
    getWechatBotStatus: async () => window.statusFixture,
    listWechatBotMessages: async () => [],
    getOpenClawGatewayState: async () => ({ running: false, logs: [] }),
    onWechatBotUpdate: callback => { window.updateBot = callback; return () => {} },
    restartOpenClawGateway: () => new Promise(resolve => { window.finishRestart = resolve }),
    refreshWechatBotQr: async () => {
      if (window.fail) throw Error('获取二维码失败')
      return window.statusFixture = {status:'waiting_scan', qrDataUrl, updatedAt:Date.now()}
    },
    unbindWechatBot: async () => window.statusFixture = {status:'unbound',updatedAt:Date.now()},
  }
  document.body.style.cssText = 'overflow:auto;background:var(--ui-settings-background)'
  const onStatus = () => {}
  function Fixture() {
    const [model, setModel] = React.useState('')
    return <Dialog><Settings disabled={false} model={model} onModelChange={setModel} onStatus={onStatus}
      options={[{label:'本地模型 · ' + 'example'.repeat(18),value:'custom'}]} /></Dialog>
  }
  const root = createRoot(document.getElementById('root'))
  root.render(<Fixture />)
  window.showPanel = () => root.render(<Dialog><Panel onOpenSettings={() => { window.openedSettings = true }} /></Dialog>)
`)

async function check(url) {
  const { app, BrowserWindow } = require('electron')
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  app.disableHardwareAcceleration()
  app.setPath('userData', path.join(__dirname, 'profile'))
  await app.whenReady()
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  const web = win.webContents
  const run = code => web.executeJavaScript(code)
  const settle = () => new Promise(resolve => setTimeout(resolve, 100))
  const load = async () => {
    await win.loadURL(url)
    for (let i = 0; i < 60; i++) {
      if (await run('!!document.querySelector("img[alt]")')) return
      await settle()
    }
    throw new Error('WeChat settings failed to mount')
  }
  const click = async selector => {
    await run(`document.querySelector('${selector}').click()`)
    await settle()
  }
  await load()
  for (const theme of ['light', 'dark']) {
    await run(`document.documentElement.dataset.theme = '${theme}'`)
    for (const width of [1280, 1000, 400]) {
      win.setContentSize(width, width === 1280 ? 800 : 600)
      await run(`document.getElementById('root').style.paddingLeft = '${width === 400 ? 0 : 180}px'`)
      await web.capturePage()
      await settle()
      assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'))
      assert.ok(await run('document.querySelector("img").naturalWidth > 0'))
      if (width >= 1000) assert.ok(await run('document.querySelector("#wechat-reply-model").getBoundingClientRect().bottom <= innerHeight'))
      fs.writeFileSync(path.join(__dirname, theme + width + '.png'), (await web.capturePage()).toPNG())
    }
  }
  assert.ok(await run('document.querySelector("footer button").disabled'))
  web.debugger.attach('1.3')
  const press = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) {
      await web.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, text: key === 'Enter' && type === 'keyDown' ? '\r' : undefined })
    }
    await settle()
  }
  await run('document.querySelector("section button").focus()')
  await press('Tab', 9)
  assert.equal(await run('document.activeElement.id'), 'wechat-reply-model')
  await press('Enter', 13)
  await press('ArrowDown', 40)
  await press('Enter', 13)
  assert.ok(await run('document.querySelector("#wechat-reply-model").textContent.includes("本地模型")'))
  await run('window.fail = true')
  await click('section button')
  assert.ok(await run('document.body.innerText.includes("获取二维码失败")'))
  await run('window.fail = false')
  await click('section button')
  assert.ok(await run('!!document.querySelector("img")'))
  await run('window.statusFixture={status:"bound",nickname:"测试账号",updatedAt:Date.now()}')
  await new Promise(resolve => setTimeout(resolve, 3200))
  assert.ok(await run('document.body.innerText.includes("测试账号")'))
  await run('document.querySelector("footer button").focus()')
  await click('footer button')
  assert.equal(await run('document.activeElement.textContent'), '取消')
  await press('Escape', 27)
  assert.ok(await run('document.activeElement.matches("footer button")'))
  await click('footer button')
  await click('dialog footer button:last-child')
  assert.ok(await run('document.body.innerText.includes("已解绑")'))
  await run('window.showPanel()')
  await settle()
  assert.deepEqual(await run('window.primaryButtonIssues("绑定设置")'), [])
  await click('main button')
  assert.equal(await run('window.openedSettings'), true)
  await run('window.updateBot({status:{status:"bound"},messages:[]})')
  for (const theme of ['light', 'dark']) {
    await run(`document.documentElement.dataset.theme = '${theme}'
      document.documentElement.style.setProperty('--appearance-accent','light-dark(#67469a,#c7adff)')`)
    for (const width of [1000, 400]) {
      win.setContentSize(width, 600)
      await run(`document.getElementById('root').style.paddingLeft = '${width === 400 ? 0 : 248}px'`)
      await settle()
      assert.deepEqual(await run('window.primaryButtonIssues("绑定设置", "重启网关")'), [])
      assert.ok(await run('document.querySelector("header").scrollWidth <= document.querySelector("header").clientWidth'))
      fs.writeFileSync(path.join(__dirname, 'panel-' + theme + width + '.png'), (await web.capturePage()).toPNG())
    }
  }
  await run('document.querySelector("header button").focus()')
  await press('Tab', 9)
  assert.equal(await run('document.activeElement.textContent'), '重启网关')
  assert.equal(await run('getComputedStyle(document.activeElement).outlineStyle'), 'solid')
  await press('Enter', 13)
  assert.ok(await run('!!document.querySelector("header button:disabled[aria-busy=true]")'))
  await run('window.finishRestart({running:true,runtimeReady:true,logs:[]})')
  await settle()
  assert.ok(await run('document.querySelector("header").innerText.includes("网关运行中")'))
  web.debugger.detach()
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/${path.basename(html)}`
  fs.writeFileSync(runner, `(${check})(${JSON.stringify(url)}).catch(error => {console.error(error);require('electron').app.exit(1)})`)
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
  const code = await new Promise((resolve, reject) => { const child = spawn(require('electron'), [runner], { env, windowsHide: true, stdio: 'inherit' }); child.on('error', reject); child.on('exit', resolve) })
  assert.equal(code, 0, 'WeChat UI verification failed')
  console.log(`Screenshots: ${output}`)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
