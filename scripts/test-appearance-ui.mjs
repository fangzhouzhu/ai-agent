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
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-appearance-ui-'))
const fixture = path.join(root, 'scripts', `.appearance-${process.pid}.tsx`)
const html = path.join(root, `.appearance-${process.pid}.html`)
const runner = path.join(output, 'check.cjs')
fs.writeFileSync(html, `<html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
fs.writeFileSync(fixture, `
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import { initializeAppearance } from '../src/renderer/src/appearance'
  import AppearanceSettings from '../src/renderer/src/components/AppearanceSettings'
  import '../src/renderer/src/styles/global.css'
  initializeAppearance()
  document.body.style.overflow = 'auto'
  createRoot(document.getElementById('root')).render(<AppearanceSettings />)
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
      if (await run('!!document.querySelector("#appearance-accent")')) return
      await settle()
    }
    throw new Error('Appearance settings failed to mount')
  }
  const click = async selector => {
    await run(`document.querySelector('${selector}').click()`)
    await settle()
  }
  const read = name => run(`document.documentElement.style.getPropertyValue('--${name}')`)
  const edit = async (selector, value) => {
    await run(`document.querySelector('${selector}').focus();document.querySelector('${selector}').select()`)
    await web.insertText(value)
    await settle()
  }
  await load()
  const systemFont = await run('getComputedStyle(document.body).fontFamily')
  assert.match(systemFont, /^"Noto Sans SC Variable"/)
  assert.equal(await run('getComputedStyle(document.body).fontWeight'), '450')
  assert.ok(await run(`document.fonts.load('450 14px "Noto Sans SC Variable"', '资料空间 Sage')
    .then(faces => faces.length > 0 && faces.every(face => face.weight === '100 900'))`))
  assert.match(systemFont, /Segoe UI.*Roboto.*Noto Sans.*Arial.*PingFang SC.*Microsoft YaHei.*Noto Sans SC.*Noto Sans CJK SC.*sans-serif.*Noto Color Emoji/)
  assert.ok(await run(`[...document.querySelectorAll('button, input, select, textarea')].every(el =>
    getComputedStyle(el).fontFamily === getComputedStyle(document.body).fontFamily)`))
  assert.notEqual(await run('getComputedStyle(document.querySelector("code")).fontFamily'), systemFont)
  await click('[name=appearance-mode][value=light]')
  await edit('#appearance-accent', '#ABCDE')
  assert.equal(await run('document.querySelector("#appearance-accent").ariaInvalid'), 'true')
  assert.equal(await read('appearance-accent'), '#000000')
  await edit('#appearance-accent', '#FEDCBA')
  assert.equal(await read('ui-accent-on'), '#000000')
  await edit('#appearance-accent', '#314159')
  assert.equal(await read('ui-accent-on'), '#FFFFFF')
  const preset = '#appearance-foreground-preset'
  web.debugger.attach('1.3')
  const press = async (key, code) => {
    for (const type of ['keyDown', 'keyUp']) {
      await web.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, text: key === 'Enter' && type === 'keyDown' ? '\r' : undefined })
    }
    await settle()
  }
  await press('Tab', 9)
  assert.equal(await run('document.activeElement.id'), preset.slice(1))
  await press('Enter', 13)
  assert.equal(await run('document.activeElement.getAttribute("role")'), 'option')
  await press('ArrowDown', 40)
  await press('Escape', 27)
  assert.equal(await run('document.activeElement.id'), preset.slice(1))
  assert.equal(await read('ui-color-body'), '#3D3D3D')
  await press('Enter', 13)
  assert.equal(await run('document.activeElement.getAttribute("role")'), 'option')
  await press('ArrowDown', 40)
  await press('Enter', 13)
  assert.equal(await read('ui-color-body'), '#111111')
  await load()
  assert.equal(await read('appearance-accent'), '#314159')
  assert.equal(await read('ui-color-body'), '#111111')
  const size = '#appearance-uiFontSize'
  assert.equal(await read('ui-font-size'), '14px')
  for (const [value, expected] of [[12, 12], [11, 12], [16, 16], [17, 16]]) {
    await edit(size, String(value))
    assert.equal(await read('ui-font-size'), expected + 'px')
    assert.equal(await run(`document.querySelector('${size}').ariaInvalid`), String(value !== expected))
  }
  await run("localStorage.setItem('sage-appearance', JSON.stringify({...JSON.parse(localStorage.getItem('sage-appearance')),uiFontSize:20}))")
  await load()
  assert.equal(await read('ui-font-size'), '16px')
  await run('document.querySelector("#appearance-accent").focus()')
  await press('Tab', 9)
  assert.equal(await run('document.activeElement.id'), preset.slice(1))
  for (const mode of ['light', 'dark']) {
    await click('[name=appearance-mode][value=' + mode + ']')
    for (const width of [1000, 820, 400, 330]) {
      win.setContentSize(width, 600)
      await run('document.querySelector("#appearance-foreground").scrollIntoView({block:"center"})')
      await settle()
      assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'))
      await click(preset)
      assert.equal(await run('document.querySelectorAll("[role=option]").length'), 6)
      assert.ok(await run('Array.from(document.querySelectorAll("[role=option]")).every(el => el.getBoundingClientRect().right <= innerWidth)'))
      await web.capturePage()
      await settle()
      fs.writeFileSync(path.join(__dirname, mode + width + '.png'), (await web.capturePage()).toPNG())
      await press('Escape', 27)
    }
  }
  web.debugger.detach()
  assert.equal(await read('appearance-accent'), '#ffffff')
  assert.equal(await run('document.querySelector("[name=appearance-accent]:checked").ariaLabel'), '白色')
  await edit('#appearance-foreground', '#DDAAFF')
  assert.equal(await run('document.querySelector("#appearance-foreground-preset").textContent'), '自定义')
  await edit('#appearance-accent', '#F0DDAA')
  await click('[name=appearance-mode][value=light]')
  assert.equal(await read('appearance-accent'), '#314159')
  assert.equal(await read('ui-color-body'), '#111111')
  await click('[name=appearance-accent][value=teal]')
  assert.equal(await read('appearance-accent'), '#126851')
  assert.equal(await read('ui-accent-on'), '')
  await click('header button')
  assert.ok(await run('document.querySelector("header button").disabled'))
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/${path.basename(html)}`
  fs.writeFileSync(runner, `(${check})(${JSON.stringify(url)}).catch(error => {console.error(error);require('electron').app.exit(1)})`)
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
  const code = await new Promise((resolve, reject) => { const child = spawn(require('electron'), [runner], { env, windowsHide: true, stdio: 'inherit' }); child.on('error', reject); child.on('exit', resolve) })
  assert.equal(code, 0, 'Appearance UI verification failed')
  console.log(`Screenshots: ${output}`)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
