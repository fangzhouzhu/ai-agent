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
  import { initializeAppearance, updateAppearance, systemTheme } from '../src/renderer/src/appearance'
  import AppearanceSettings from '../src/renderer/src/components/AppearanceSettings'
  import { FormInput } from '../src/renderer/src/components/FormField'
  import '../src/renderer/src/styles/global.css'
  import layout from '../src/renderer/src/App.module.css'
  import sidebar from '../src/renderer/src/components/Sidebar.module.css'
  initializeAppearance()
  window.changeAppearance = updateAppearance
  window.layoutColors = () => {
    const probe = document.body.appendChild(document.createElement('div'))
    const backgrounds = [sidebar.sidebar, layout.settingsSidebar, layout.main, layout.modalContent, layout.modalBody].map(name => {
      probe.className = name
      return getComputedStyle(probe).backgroundColor
    })
    probe.remove()
    return backgrounds
  }
  window.settingsFrame = () => {
    const frame = document.createElement('div')
    frame.className = layout.settingsPage
    frame.style.cssText = 'position:fixed;inset:40px 0 0'
    frame.innerHTML = '<div class="' + layout.modalLayout + '"><aside class="' + layout.settingsSidebar + '">设置</aside><div class="' + layout.modalContent + '"><div class="' + layout.modalBody + '"></div></div></div>'
    document.body.append(frame)
    const body = frame.querySelector('aside').nextElementSibling
    body.firstElementChild.append(document.getElementById('root'))
    const style = getComputedStyle(body)
    return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius, style.borderLeftWidth, style.borderTopWidth, style.overflow]
  }
  window.mockScheme = dark => {
    Object.defineProperty(systemTheme, 'matches', { configurable: true, value: dark })
    systemTheme.dispatchEvent(new Event('change'))
  }
  document.body.style.overflow = 'auto'
  createRoot(document.getElementById('root')).render(<>
    <AppearanceSettings />
    <div className={layout.settingsSearchBox} style={{position:'fixed',left:-300,width:180}}>
      <FormInput id="settings-search" search tabIndex={-1} aria-label="搜索设置" />
    </div>
  </>)
`)

async function check(url) {
  function checkColors(high) {
    const issues = []
    const root = getComputedStyle(document.documentElement)
    const probe = document.body.appendChild(document.createElement('span'))
    function color(name) {
      probe.style.color = root.getPropertyValue('--' + name)
      return getComputedStyle(probe).color
    }
    function luminance(value) {
      const channels = value.match(/[0-9]+/g).slice(0, 3).map(Number).map(x =>
        x <= 10 ? x / 3294.6 : ((x / 255 + 0.055) / 1.055) ** 2.4)
      return 0.05 + channels.reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    }
    function verify(label, fg, bg, target = high ? 7 : 4.5) {
      const ratio = luminance(fg) / luminance(bg)
      if (Math.max(ratio, 1 / ratio) < target) issues.push(label + ' ' + fg + '/' + bg)
    }
    const primary = getComputedStyle(document.querySelector('button.ui-btn-primary'))
    verify('button', primary.color, primary.backgroundColor)
    verify('hover', primary.color, color('ui-action-hover'))
    verify('pressed', primary.color, color('ui-action-pressed'))
    if (primary.outlineStyle !== 'none') verify('focus ring', primary.outlineColor, primary.backgroundColor, 3)
    for (const surface of ['ui-shell', 'ui-bg-page', 'ui-surface-card', 'ui-surface-card-soft', 'ui-surface-accent', 'ui-hover']) {
      for (const ink of ['ui-color-body', 'ui-inactive-ink', 'ui-color-accent'])
        verify(ink, color(ink), color(surface))
      if (high) verify('control', color('ui-border-strong'), color(surface), 3)
      verify('focus', color('ui-field-border-focus'), color(surface), 3)
    }
    for (const state of ['warning', 'danger', 'success'])
      verify(state, color('ui-color-' + state), color('ui-surface-' + state))
    probe.remove()
    return issues
  }
  const { app, BrowserWindow } = require('electron')
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  app.disableHardwareAcceleration()
  app.setPath('userData', path.join(__dirname, 'profile'))
  await app.whenReady()
  const timeout = setTimeout(() => { console.error('Appearance UI timeout'); app.exit(1) }, 100000)
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
  const web = win.webContents
  const run = code => web.executeJavaScript(code)
  const settle = () => new Promise(resolve => setTimeout(resolve, 100))
  const load = async () => {
    const attached = web.debugger.isAttached()
    if (attached) web.debugger.detach()
    await win.loadURL(url)
    if (attached) {
      web.debugger.attach('1.3')
      await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled', {enabled:true})
    }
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
  await click('summary')
  await edit('#appearance-accent', '#ABCDE')
  assert.equal(await run('document.querySelector("#appearance-accent").ariaInvalid'), 'true')
  assert.equal(await read('appearance-accent'), '#000000')
  await edit('#appearance-accent', '#FEDCBA')
  assert.ok(await run('document.body.innerText.includes("原值已保留")'))
  await edit('#appearance-accent', '#314159')
  assert.equal(await read('ui-accent-on'), '#FFFFFF')
  const preset = '#appearance-foreground-preset'
  web.debugger.attach('1.3')
  await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled', {enabled:true})
  const press = async (key, code, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
      await web.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, modifiers, code: key, windowsVirtualKeyCode: code, text: key === 'Enter' && type === 'keyDown' ? '\r' : undefined })
    }
    await settle()
  }
  await run('document.querySelector("[name=appearance-accent]:checked").focus()')
  await settle()
  await press('Tab', 9)
  assert.equal(await run('document.activeElement.id'), preset.slice(1), await run('document.activeElement.outerHTML.slice(0,280)'))
  await press('Tab', 9, 8)
  assert.equal(await run('document.activeElement.name'), 'appearance-accent')
  await press('Tab', 9)
  assert.equal(await run('document.activeElement.id'), preset.slice(1))
  await press('Enter', 13)
  assert.equal(await run('document.activeElement.getAttribute("role")'), 'option')
  await press('ArrowDown', 40)
  await press('Escape', 27)
  assert.equal(await run('document.activeElement.id'), preset.slice(1), await run('document.activeElement.outerHTML.slice(0,280)'))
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
  await click('summary')
  for (const mode of ['light', 'dark']) {
    await click('[name=appearance-mode][value=' + mode + ']')
    for (const width of [1000, 820, 400, 330]) {
      win.setContentSize(width, 600)
      await settle()
      await run('document.querySelector("summary").focus()')
      assert.equal(await run('getComputedStyle(document.querySelector("summary")).listStyleType'), 'none')
      const arrow = () => run('new DOMMatrix(getComputedStyle(document.querySelector("summary"), "::before").transform).b')
      assert.ok(await arrow() > 0)
      await press('Enter', 13)
      assert.ok(await arrow() < 0, await run('JSON.stringify([innerWidth, document.activeElement.tagName,document.querySelector("details").open])'))
      if (width === 1000) {
        await run('document.querySelector("summary").scrollIntoView({block:"start",behavior:"instant"})')
        await web.capturePage()
        await settle()
        fs.writeFileSync(path.join(__dirname, mode + '-sizes.png'), (await web.capturePage()).toPNG())
      }
      await press('Enter', 13)
      await run('document.querySelector("#appearance-foreground").scrollIntoView({block:"center"})')
      await settle()
      assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'))
      await click(preset)
      assert.equal(await run('document.querySelectorAll("[role=option]").length'), 7)
      assert.ok(await run('Array.from(document.querySelectorAll("[role=option]")).every(el => el.getBoundingClientRect().right <= innerWidth)'))
      await web.capturePage()
      await settle()
      fs.writeFileSync(path.join(__dirname, mode + width + '.png'), (await web.capturePage()).toPNG())
      await press('Escape', 27)
    }
  }

  assert.equal(await read('appearance-accent'), '#ffffff')
  assert.equal(await run('document.querySelector("[name=appearance-accent]:checked").ariaLabel'), '跟随主题')
  await edit('#appearance-foreground', '#DDAAFF')
  assert.equal(await run('document.querySelector("#appearance-foreground-preset").textContent'), '自定义')
  await edit('#appearance-accent', '#F0DDAA')
  await click('[name=appearance-mode][value=light]')
  assert.equal(await read('appearance-accent'), '#314159')
  assert.equal(await read('ui-color-body'), '#111111')
  await click('[name=appearance-accent][value=teal]')
  assert.equal(await read('appearance-accent'), '#126851')
  assert.equal(await read('ui-accent-on'), '#FFFFFF')
  await click('header button')
  assert.ok(await run('document.querySelector("header button").disabled'))
  assert.equal(await run('document.activeElement.id'), 'undo-appearance')
  await press('Enter', 13)
  assert.equal(await run('document.activeElement.id'), 'reset-appearance')
  assert.equal(await read('appearance-accent'), '#126851')
  await load()
  await click('[name=appearance-accent][value=custom]')
  assert.equal(await read('appearance-accent'), '#314159')
  await click('#reset-appearance')
  assert.equal(await read('ui-font-size'), '14px')
  await run('document.querySelector("[name=appearance-palette]:checked").focus()')
  await press('ArrowRight', 39)
  assert.equal(await run('document.documentElement.dataset.palette'), 'graphite')
  await run('document.querySelector("button.ui-btn-primary").focus()')
  await press('Enter', 13)
  assert.equal(await run('document.activeElement.ariaLabel'), '重置发送示例')
  await press('Enter', 13)
  assert.equal(await run('document.activeElement.ariaLabel'), '预览发送')
  await click('#appearance-motion')
  assert.ok(await run('parseFloat(getComputedStyle(document.querySelector(".ui-field")).transitionDuration) < 0.001'))
  await click('#reset-appearance')
  await run(`localStorage.setItem('sage-appearance', JSON.stringify({theme:'light',palette:'linen',
    accent:'blue',darkAccent:'#DDBB88',lightForeground:'#313644',fontSize:'large',uiFontSize:18}))`)
  await load()
  assert.equal(await read('chat-font-size'), '17px')
  assert.equal(await read('ui-font-size'), '16px')
  assert.equal(await read('ui-color-body'), '#313644')
  assert.equal(await run('document.querySelector("[name=appearance-accent]:checked").value'), 'blue')
  await click('[name=appearance-mode][value=dark]')
  assert.equal(await read('appearance-accent'), '#DDBB88')
  await click('#reset-appearance')
  const emulate = features => web.debugger.sendCommand('Emulation.setEmulatedMedia', { features })
  await run('window.mockScheme(true)')
  await emulate([{name:'prefers-reduced-motion',value:'reduce'}])
  await settle()
  assert.equal(await run('document.documentElement.dataset.theme'), 'dark')
  assert.ok(await run('parseFloat(getComputedStyle(document.querySelector(".ui-field")).transitionDuration) < 0.001'))
  await run('window.mockScheme(false)')
  await settle()
  assert.equal(await run('document.documentElement.dataset.theme'), 'light')
  await emulate([])
  await run('window.realSave = Storage.prototype.setItem; Storage.prototype.setItem = () => {throw Error("quota")}; void 0')
  await click('#appearance-compact')
  assert.ok(await run('document.body.innerText.includes("未能保存")'))
  await run('Storage.prototype.setItem = window.realSave; void 0')
  await click('[role=status] button')
  await load()
  assert.equal(await run('document.documentElement.dataset.compact'), 'true')
  await click('#reset-appearance')
  await run('window.changeAppearance({uiFontSize:16, fontSize:24, codeFontSize:24, font:"noto",wrapCode:true})')
  await load()
  await click('summary')
  assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'))
  assert.match(await run('getComputedStyle(document.body).fontFamily'), /^"Noto Sans SC Variable"/)
  assert.equal(await run('document.querySelectorAll("button[aria-label^=重置][aria-label$=字号]").length'), 0)
  await click('#reset-appearance')
  assert.equal(await read('chat-font-size'), '14px')
  assert.equal(await read('code-font-size'), '12px')
  win.setContentSize(1000, 600)
  await run('window.scrollTo(0,0)')
  await settle()
  for (const theme of ['light', 'dark']) {
    for (const palette of ['default', 'graphite', 'linen', 'glacier', 'tundra']) {
      for (const highContrast of [false, true]) {
        await run(`window.changeAppearance(${JSON.stringify({theme,palette,highContrast})})`)
        await load()
        await settle()
        const context = [theme, palette, highContrast].join('-')
        const [menu, settingsMenu, workspace, settingsPage, settingsBody] = await run('window.layoutColors()')
        assert.deepEqual(await run('window.settingsFrame()'), ['14px','0px','0px','0px','1px','1px','hidden'], context)
        assert.equal(settingsMenu, menu, context + ' sidebar')
        assert.equal(settingsPage, workspace, context + ' page')
        assert.equal(settingsBody, workspace, context + ' content')
        assert.equal(await run('document.documentElement.dataset.palette'), palette)
        assert.equal(await run('document.documentElement.dataset.highContrast'), String(highContrast))
        await run('window.scrollTo(0,0)')
        await settle()
        if (palette === 'glacier' || palette === 'tundra') {
          await web.capturePage()
          await settle()
          fs.writeFileSync(path.join(__dirname, context + '.png'), (await web.capturePage()).toPNG())
        }
        await web.debugger.sendCommand('DOM.enable')
        await web.debugger.sendCommand('CSS.enable')
        const {root} = await web.debugger.sendCommand('DOM.getDocument')
        const dark = theme === 'dark'
        const idle = highContrast ? (dark ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)')
          : (dark ? 'rgb(83, 99, 114)' : 'rgb(202, 212, 223)')
        const hover = highContrast ? idle : (dark ? 'rgb(112, 130, 148)' : 'rgb(171, 184, 198)')
        const accent = await run('getComputedStyle(document.querySelector("button.ui-btn-primary")).backgroundColor')
        for (const selector of ['#settings-search', '#appearance-uiFontSize', '#appearance-font']) {
          const {nodeId} = await web.debugger.sendCommand('DOM.querySelector', {nodeId:root.nodeId, selector})
          for (const [forcedPseudoClasses, expected] of [[[], idle], [['hover'], hover], [['hover','focus'], accent], [['focus','focus-visible'], accent]]) {
            await web.debugger.sendCommand('CSS.forcePseudoState', {nodeId, forcedPseudoClasses})
            const border = await run(`(() => {
              const el = document.querySelector('${selector}')
              el.getAnimations().forEach(a => a.finish())
              const s = getComputedStyle(el)
              return [s.borderTopWidth, s.borderTopColor, s.boxShadow]
            })()`)
            assert.deepEqual(border, ['1px', expected, 'none'], [context, selector, ...forcedPseudoClasses].join(' '))
          }
          await web.debugger.sendCommand('CSS.forcePseudoState', {nodeId, forcedPseudoClasses: []})
        }
        const {nodeId} = await web.debugger.sendCommand('DOM.querySelector', {nodeId:root.nodeId, selector:'button.ui-btn-primary'})
        for (const forcedPseudoClasses of [[], ['hover'], ['hover','active'], ['focus','focus-visible']]) {
          await web.debugger.sendCommand('CSS.forcePseudoState', {nodeId,forcedPseudoClasses})
          await run('document.querySelector("button.ui-btn-primary").getAnimations().forEach(a => a.finish())')
          if (forcedPseudoClasses.includes('focus-visible'))
            assert.equal(await run('getComputedStyle(document.querySelector("button.ui-btn-primary")).outlineWidth'), '2px')
          const issues = await run('(' + checkColors.toString() + ')(' + highContrast + ')')
          assert.deepEqual(issues, [], context + ': ' + issues.join(', '))
        }
        for (const accent of ['slate','teal','violet','amber','custom']) {
          await run(`window.changeAppearance({${theme}AccentSource:'${accent}',${theme}Accent:'#888888',${theme}Foreground:'#808080',${theme}ForegroundSource:'custom'})`)
          await run('document.querySelector("button.ui-btn-primary").getAnimations().forEach(a => a.finish())')
          const issues = await run('(' + checkColors.toString() + ')(' + highContrast + ')')
          assert.deepEqual(issues, [], context + ' ' + accent + ': ' + issues.join(', '))
        }
        await run(`window.changeAppearance({${theme}AccentSource:'theme',${theme}ForegroundSource:'theme'})`)
      }
    }
  }
  await emulate([{ name: 'forced-colors', value: 'active' }])
  await settle()
  assert.ok(await run('matchMedia("(forced-colors: active)").matches'))
  assert.equal(await run('getComputedStyle(document.querySelector("button.ui-btn-primary")).outlineStyle'), 'solid')
  await emulate([])
  web.debugger.detach()
  clearTimeout(timeout)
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
