import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-knowledge-'))
const fixture = path.join(root, 'scripts', '.knowledge-' + process.pid + '.tsx')
const html = path.join(root, '.knowledge-' + process.pid + '.html')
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
    for (const type of (keyCode === 'Enter' ? ['keyDown','char','keyUp'] : ['keyDown','keyUp'])) win.webContents.sendInputEvent({ type, keyCode })
    await settle()
  }
  const click = async selector => {
    await js(`document.querySelector('${selector}').click()`)
    await settle()
  }
  const fill = async (selector, value) => {
    await js(`(() => {
      const input = document.querySelector('${selector}')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '${value}')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await settle()
  }
  const capture = async name => fs.writeFileSync(path.join(output, name + '.png'), (await win.webContents.capturePage()).toPNG())
  const create = 'aside button[aria-haspopup="dialog"]'
  const more = 'header button[aria-haspopup="menu"]'
  for (const [width,height,sidebar,palette,accent] of [
    [1280,800,230,'default','default'],
    [1000,600,250,'graphite','violet'],
    [1000,600,580,'linen','amber'],
  ]) {
    for (const theme of ['light', 'dark']) {
      win.setContentSize(width, height)
      const foreground = theme === 'light' ? 'rgb(86, 42, 94)' : 'rgb(230, 205, 246)'
      await js(`window.updateAppearance({ lightForeground: '#562A5E', darkForeground: '#E6CDF6', theme: '${theme}', palette: '${palette}', accent: '${accent}', reduceMotion: true })
        document.getElementById('root').style.width = 'auto'
        document.getElementById('root').style.marginLeft = '${sidebar}px'`)
      await settle()
      await js('document.getAnimations().forEach(animation => animation.finish())')
      await settle()
      assert.equal(await js('getComputedStyle(document.querySelector("h1")).color'), foreground)
      assert.ok(await js(`(() => {
        const title = getComputedStyle(document.querySelector('h1'))
        const probe = document.createElement('span')
        probe.style.color = 'var(--ui-color-primary)'
        probe.style.backgroundColor = 'var(--ui-color-accent)'
        document.body.append(probe)
        const accent = getComputedStyle(probe).backgroundColor
        const matches = getComputedStyle(probe).color === title.color
          && getComputedStyle(document.querySelector('${create}')).backgroundColor === accent
          && getComputedStyle(document.querySelector('header .ui-btn-primary')).backgroundColor === accent
          && getComputedStyle(document.querySelector('aside [aria-current] svg')).color === accent
        probe.remove()
        return matches
      })()`))
      assert.deepEqual(await js('window.primaryButtonIssues("新建知识库", "添加或更新文档")'), [])
      await capture(theme + sidebar)
      assert.equal(await js(`document.querySelectorAll('${create} svg').length`), 1)
      const { x, y } = await js(`(() => {
        const rect = document.querySelector('${more}').getBoundingClientRect()
        return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
      })()`)
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
      await settle()
      assert.ok(await js(`(() => {
        const button = document.querySelector('${more}')
        const style = getComputedStyle(button)
        return button.matches(':hover') && button.offsetWidth === button.offsetHeight
          && style.borderRadius === '50%' && style.backgroundColor !== 'rgba(0, 0, 0, 0)'
      })()`))
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 })
      assert.ok(await js('document.body.innerText.includes("关键词索引")'))
      assert.ok(await js('Array.from(document.querySelectorAll("section,aside,section > div")).every(el => el.scrollWidth <= el.clientWidth + 1)'))
      await js(`document.querySelector('${create}').focus()`)
      await key('Tab')
      assert.equal(await js('document.activeElement.placeholder'), '搜索知识库')
      assert.equal(await js('getComputedStyle(document.activeElement).borderTopWidth'), '1px')
      await key('Tab')
      await key('Enter')
      await key('Down')
      assert.equal(await js('document.activeElement.textContent'), '有文档')
      await key('Escape')
      assert.ok(await js('document.activeElement.matches("aside button[aria-haspopup=listbox]")'))
      await js(`document.querySelector('${create}').focus()`)
      await key('Enter')
      assert.ok(await js('document.activeElement.matches("dialog input")'))
      await capture('create' + theme + sidebar)
      await key('Escape')
      assert.ok(await js(`document.activeElement.matches('${create}')`))
    }
  }
  await click('aside button[aria-haspopup=listbox]')
  await key('End')
  await key('Enter')
  assert.equal(await js('document.querySelectorAll("aside button[title]:not([aria-haspopup])").length'), 2)
  await fill('aside input', '不存在')
  assert.ok(await js('document.body.innerText.includes("没有匹配的知识库")'))
  await click('aside button[aria-haspopup=listbox]')
  await key('Home')
  await key('Enter')
  await fill('aside input', '')
  await fill('section input', 'pdf')
  assert.equal(await js('document.querySelectorAll("section button[title^=重新索引]").length'), 1)
  assert.ok(await js('document.querySelector("section button[title^=重新索引]").title.includes("副本")'))
  assert.ok(await js('document.body.innerText.includes("添加或更新文档")'))
  await click('aside button[title="222"]')
  assert.ok(await js('document.body.innerText.includes("读取文档失败")'))
  await click('section [role=alert] button')
  assert.ok(await js('document.body.innerText.includes("还没有文档")'))
  await click('aside button[title="Sage-QA-KB"]')
  await click(more)
  await key('Enter')
  await fill('dialog input', '新名称')
  await key('Enter')
  assert.equal(await js('document.querySelector("dialog input").value'), '新名称')
  assert.ok(await js('!!document.querySelector("dialog [role=alert]")'))
  await key('Enter')
  assert.equal(await js('document.querySelector("h1").textContent'), '新名称')
  await click(create)
  await fill('dialog input', '新资料')
  await key('Enter')
  assert.ok(await js('document.body.innerText.includes("还没有文档")'))
  assert.equal(await js('document.querySelector("h1").textContent'), '新资料')
  assert.deepEqual(errors, [])
  console.log('Knowledge UI OK', output)
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  fs.writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
  fs.writeFileSync(fixture, `
    import './check-primary-buttons.mjs'
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import KnowledgeBase from '../src/renderer/src/components/KnowledgeBase'
    import Dialog from '../src/renderer/src/components/AppDialogProvider'
    import '../src/renderer/src/styles/global.css'
    import { updateAppearance } from '../src/renderer/src/appearance'
    const libraries = ['Sage-QA-KB','222','很长的知识库名称'.repeat(12)].map((name, i) => ({
      name, id: String(i), description: '', docCount: i ? 0 : 6, chunkCount: i ? 0 : 128,
    }))
    const docs = ['qa-note.txt','产品使用手册.pdf','常见问题.md','接口说明.docx','测试用例.xlsx','更新日志'.repeat(20)+'.md']
      .map((fileName, i) => ({
        fileName, id: String(i), size: 15670, chunkCount: 21, createdAt: Date.now(), status: 'ready', indexKey: 'keyword',
      }))
    let fail = true, failDocs = true
    window.electronAPI = { kb: {
      list: async () => [...libraries],
      listDocs: async id => {
        if (id === '1' && failDocs) { failDocs = false; throw Error('读取文档失败') }
        return id === '0' ? docs : []
      },
      create: async data => {
        const item = { ...data, id: 'new', docCount: 0, chunkCount: 0 }
        libraries.push(item)
        return item
      },
      update: async (id, data) => {
        if (fail) { fail = false; throw Error('保存失败') }
        return Object.assign(libraries.find(item => item.id === id), data)
      },
      onIndexingProgress: () => () => {},
    } }
    window.updateAppearance = updateAppearance
    document.getElementById('root').style.height = 'calc(100vh - 32px)'
    createRoot(document.getElementById('root')).render(<Dialog><KnowledgeBase /></Dialog>)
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
  if (code !== 0) throw new Error('Knowledge UI checks failed: ' + code)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
