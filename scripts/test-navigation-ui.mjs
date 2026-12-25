import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-navigation-'))
const fixture = path.join(root, 'scripts', '.navigation-' + process.pid + '.tsx')
const html = path.join(root, '.navigation-' + process.pid + '.html')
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
  const click = async text => {
    const found = await js(`(() => {
      const target = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === ${JSON.stringify(text)} || el.getAttribute('aria-label') === ${JSON.stringify(text)})
      target?.click()
      return !!target
    })()`)
    assert.ok(found, 'Missing ' + text + ': ' + await js('document.body.innerText'))
    await settle()
  }
  const capture = async file => {
    await settle()
    fs.writeFileSync(path.join(output, file + '.png'), (await win.webContents.capturePage()).toPNG())
    assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'))
  }
  await win.loadURL(url)
  for (let i = 0; i < 120 && !await js('!!document.querySelector("aside")'); i++) await wait(50)
  await settle()
  win.webContents.debugger.attach('1.3')
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const key = async (key, code, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
      await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, modifiers, code: key, windowsVirtualKeyCode: code, text: key === 'Enter' && type === 'keyDown' ? '\r' : undefined })
    }
    await settle()
  }
  const active = () => js('document.activeElement.getAttribute("aria-label") || document.activeElement.textContent.trim()')
  const checkBorders = async () => {
    const fields = await js(`Array.from(document.querySelectorAll('.ui-field, button[aria-haspopup=dialog], button[aria-haspopup=listbox]'), field => {
      const style = getComputedStyle(field)
      return [field.getAttribute('aria-label'), style.borderWidth, style.outlineStyle, style.boxShadow, field.matches(':focus-visible')]
    })`)
    const borderless = ['消息输入框', '常规审批模式', '聊天模型']
    for (const label of borderless) assert.ok(fields.some(([name]) => name === label))
    assert.ok(fields.some(([name]) => name.startsWith('选择项目')))
    for (const [name, width, outline, shadow, focused] of fields) {
      assert.deepEqual([width, outline], [borderless.includes(name) ? '0px' : '1px', 'none'], name)
      if (focused && ['常规审批模式', '聊天模型'].includes(name)) assert.match(shadow, /^[^,]* 1px inset$/)
      else assert.equal(shadow, 'none', name)
    }
  }
  for (const theme of ['light', 'dark']) {
    win.setContentSize(...(theme === 'light' ? [1280, 800] : [1000, 600]))
    await js(`document.documentElement.dataset.theme = '${theme}'`)
    await js('window.setStreaming(true)')
    await js('document.activeElement.blur()')
    await settle()
    await wait(200)
    assert.equal(await js('getComputedStyle(document.querySelector("[aria-label=打开设置]").parentElement, "::before").backdropFilter'), 'none')
    assert.deepEqual(await js('(() => { const s = getComputedStyle(document.querySelector("[aria-label=任务中心] span:last-child")); return [s.fontSize, s.lineHeight, s.fontWeight] })()'), ['14px', '20px', '450'])
    for (const label of ['新对话', '任务中心', '资料空间', '打开设置']) {
      assert.equal(await js('document.querySelector("#app-sidebar [aria-label=' + label + '] svg").getBoundingClientRect().width'), 18)
    }
    await capture('home-' + theme)
    await checkBorders()
    await js('document.querySelector("[role=separator]").focus()')
    await key('Home', 36)
    assert.equal(await js('document.activeElement.getAttribute("aria-valuenow")'), '208')
    const projectFade = () => js(`(() => {
      const title = document.querySelector('#app-sidebar button[title^="项目名称随侧栏"] > span:nth-child(2)')
      const style = getComputedStyle(title)
      return [style.whiteSpace, style.textOverflow, style.maskImage.includes('linear-gradient'),
        getComputedStyle(title, '::after').backdropFilter.includes('blur')]
    })()`)
    assert.deepEqual(await projectFade(), ['nowrap', 'clip', true, true])
    const ring = 'document.querySelector("button[title=分析本周的测试报告] [data-state=streaming]")'
    assert.equal(await js(ring + '.getAttribute("aria-label")'), '正在回复')
    const arc = ring + '.querySelector("circle:last-child")'
    assert.equal(await js('getComputedStyle(' + arc + ').strokeWidth'), '2px')
    const bounds = await js('JSON.parse(JSON.stringify(' + ring + '.getBoundingClientRect()))')
    const frame = async () => (await win.webContents.capturePage({
      x: Math.round(bounds.x), y: Math.round(bounds.y), width: 16, height: 16,
    })).toBitmap()
    const firstFrame = await frame()
    const firstAngle = await js(arc + '.getCTM().a')
    await wait(180)
    win.webContents.invalidate()
    await settle()
    assert.ok(!firstFrame.equals(await frame()), '正在回复的圆环应持续旋转')
    assert.notEqual(await js(arc + '.getCTM().a'), firstAngle)
    await js('window.setStreaming(false)')
    await settle()
    assert.equal(await js(ring), null)
    assert.equal(await js('document.querySelector("button[title=整理文档] [data-state=done]") !== null'), true)
    await key('End', 35)
    assert.equal(await js('document.activeElement.getAttribute("aria-valuenow")'), '380')
    assert.deepEqual(await projectFade(), ['nowrap', 'clip', false, false])
    const dragSidebar = (type, x, buttons) => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type, x, y: 300, button: 'left', buttons, clickCount: 1,
    })
    await dragSidebar('mousePressed', 377, 1)
    await dragSidebar('mouseMoved', 260, 1)
    await settle()
    assert.deepEqual(await js(`(() => {
      const handle = document.querySelector('#app-sidebar [role=separator]')
      return [handle.getAttribute('aria-valuenow'), getComputedStyle(handle).backgroundColor]
    })()`), ['260', 'rgba(0, 0, 0, 0)'])
    await dragSidebar('mouseReleased', 260, 0)
    await js('document.activeElement.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))')
    await settle()
    assert.equal(await js('document.activeElement.getAttribute("aria-valuenow")'), '248')
    const projectToggle = 'button[aria-label="展开项目对话 ai-agent"]'
    const projectMenu = 'button[aria-label="项目 ai-agent 的选项"]'
    const checkOverlay = async (selector, visible) => {
      const result = await js(`(() => {
        const button = document.querySelector(${JSON.stringify(selector)})
        const row = button.parentElement
        const action = row.querySelector('button[title=新建对话]')
        action.getAnimations().forEach(animation => animation.finish())
        const fade = getComputedStyle(row, '::after')
        return [row.getBoundingClientRect().right - button.getBoundingClientRect().right <= 4,
          row.getBoundingClientRect().right - action.getBoundingClientRect().right <= 4,
          getComputedStyle(action).opacity === '1', fade.maskImage.includes('linear-gradient') && fade.backdropFilter.includes('blur')]
      })()`)
      assert.deepEqual(result, [true, true, visible, visible], selector)
    }
    await checkOverlay(projectToggle, false)
    const projectIcons = () => js(`(() => {
      const folder = document.querySelector(${JSON.stringify(projectToggle)}).querySelector('svg')
      const menu = document.querySelector(${JSON.stringify(projectMenu)})
      const newChat = document.querySelector('button[aria-label="在 ai-agent 中新建对话"]')
      return [folder.getBoundingClientRect().width, Boolean(menu), Number(getComputedStyle(newChat).opacity), newChat.querySelector('svg').getBoundingClientRect().width]
    })()`)
    assert.deepEqual(await projectIcons(), [18, false, 0, 16])
    const heading = 'document.querySelector("button[aria-controls=project-list]")'
    const addProject = 'document.querySelector("button[aria-label=打开本地项目]")'
    const addVisible = () => js('getComputedStyle(' + addProject + ').opacity')
    assert.equal(await addVisible(), '0')
    assert.ok(await js(`(() => {
      const center = button => {
        const rect = button.querySelector('svg').getBoundingClientRect()
        return rect.left + rect.width / 2
      }
      const area = document.querySelector('#sidebar-navigation')
      const search = document.querySelector('button[aria-label=搜索聊天记录]')
      const aligned = overflow => {
        area.style.overflowY = overflow
        return Math.abs(center(search) - center(${addProject})) < 0.5 && area.scrollWidth <= area.clientWidth
      }
      const result = aligned('scroll') && aligned('hidden')
      area.style.removeProperty('overflow-y')
      return result
    })()`))
    const headingPoint = await js(`(() => {
      const rect = ${heading}.getBoundingClientRect()
      return { x: rect.left + 20, y: rect.top + rect.height / 2 }
    })()`)
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...headingPoint })
    await settle()
    assert.ok(await js(heading + '.matches(":hover")'))
    assert.equal(await addVisible(), '1')
    assert.equal(await js('getComputedStyle(' + heading + ').backgroundColor'), 'rgba(0, 0, 0, 0)')
    const projectPoint = await js(`(() => {
      const { x, y, width, height } = document.querySelector(${JSON.stringify(projectToggle)}).querySelector('svg').getBoundingClientRect()
      return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
    })()`)
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...projectPoint })
    await wait(220)
    assert.deepEqual(await projectIcons(), [18, false, 1, 16])
    assert.deepEqual(await js(`(() => {
      const button = document.querySelector(${JSON.stringify(projectToggle)})
      const folder = button.querySelector('svg').parentElement
      return [button, folder].map(el => getComputedStyle(el).backgroundColor)
    })()`), ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'])
    await checkOverlay(projectToggle, true)
    const hoverColors = new Set()
    for (const selector of [
      'button[aria-label="在 ai-agent 中新建对话"]', 'button[aria-label="打开本地项目"]', 'button[aria-label="搜索聊天记录"]',
      '[data-open-workbench]', 'button[aria-label="添加文件和文件夹"]'
    ]) {
      const target = JSON.stringify(selector)
      const point = await js(`(() => {
        const rect = document.querySelector(${target}).getBoundingClientRect()
        return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
      })()`)
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
      await settle()
      const [round, color] = await js(`(() => {
        const el = document.querySelector(${target})
        el.getAnimations().forEach(animation => animation.finish())
        const style = getComputedStyle(el)
        return [el.matches(':hover') && el.offsetWidth === el.offsetHeight &&
          style.borderRadius === '50%' && style.borderWidth === '0px', style.backgroundColor]
      })()`)
      assert.ok(round, selector)
      assert.notEqual(color, 'rgba(0, 0, 0, 0)', selector)
      hoverColors.add(color)
    }
    assert.equal(hoverColors.size, 1, [...hoverColors].join(' / '))
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
    assert.equal(await addVisible(), '0')
    await js(heading + '.focus()')
    await key('Tab', 9)
    assert.equal(await active(), '打开本地项目')
    assert.equal(await addVisible(), '1')
    await key('Tab', 9)
    assert.equal(await active(), '展开项目对话 ai-agent')
    await checkOverlay(projectToggle, false)
    await key('Tab', 9)
    assert.equal(await active(), '在 ai-agent 中新建对话')
    await checkOverlay(projectToggle, true)
    await key('Tab', 9)
    assert.ok((await active()).startsWith('展开项目对话'))
    await js(`document.querySelector(${JSON.stringify(projectToggle)}).focus()`)
    await key('F10', 121, 8)
    assert.equal(await active(), '置顶')
    assert.deepEqual(await js('Array.from(document.querySelectorAll("[role=menuitem]"), item => item.textContent)'), ['置顶', '在资源管理器中打开', '编辑', '移除项目'])
    await key('Escape', 27)
    assert.equal(await active(), '展开项目对话 ai-agent')
    const composerBorder = () => js('getComputedStyle(document.querySelector("textarea").closest("[class*=inner]")).borderTopColor')
    const idleBorder = await composerBorder()
    await js(`document.querySelector(${JSON.stringify(projectToggle)}).querySelector('span:last-child').click()`)
    await settle()
    assert.ok(await js('document.body.innerText.includes("暂无项目对话")'))
    assert.equal(await js('Boolean(window.projectOpened)'), false)
    await js(`document.querySelector('button[aria-label="收起项目对话 ai-agent"]').focus()`)
    await key('Enter', 13)
    assert.equal(await active(), '展开项目对话 ai-agent')
    // 项目名称右键打开项目菜单，Escape 后焦点回到项目名称
    await js(`document.querySelector('button[aria-label="展开项目对话 moneyBoom"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 170 }))`); await settle()
    assert.equal(await js('document.querySelector("[role=menu]").getAttribute("aria-label")'), '项目 moneyBoom 的选项')
    assert.equal(await active(), '置顶')
    await key('Escape', 27)
    assert.equal(await active(), '展开项目对话 moneyBoom')
    // 项目内会话支持右键置顶与取消置顶，并提供新建对话入口
    await click('展开项目对话 moneyBoom')
    const sidebarColors = new Set()
    for (const [selector, parent] of [
      ['button[aria-label="更多"]', false], ['button[aria-label="新对话"]', false],
      [projectToggle, true], ['#project-chats-moneyBoom button[title]', false],
      ['#recent-list button[title]', false], ['button[aria-label="打开设置"]', false]
    ]) {
      const target = 'document.querySelector(' + JSON.stringify(selector) + ')' + (parent ? '.parentElement' : '')
      const point = await js(`(() => {
        const row = ${target}
        row.scrollIntoView({ block: 'nearest', behavior: 'instant' })
        const rect = row.getBoundingClientRect()
        return { x: rect.left + 30, y: rect.top + rect.height / 2 }
      })()`)
      await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
      await settle()
      assert.ok(await js(target + '.matches(":hover")'), selector)
      await js(target + '.getAnimations().forEach(animation => animation.finish())')
      sidebarColors.add(await js('getComputedStyle(' + target + ').backgroundColor'))
      if (selector.startsWith('#')) {
        assert.equal(await js('getComputedStyle(' + target + ', "::after").content'), 'none')
        assert.equal(await js('document.querySelector("#app-sidebar [aria-label^=更多操作]")'), null)
      }
      if (selector.startsWith('#project-chats-')) {
        await win.webContents.capturePage()
        await capture('conversation-hover-' + theme)
      }
    }
    assert.equal(sidebarColors.size, 1, [...sidebarColors].join(' / '))
    assert.ok(!sidebarColors.has('rgba(0, 0, 0, 0)'))
    await js('document.querySelector("button[aria-controls=recent-list]").focus()')
    await key('Enter', 13)
    assert.equal(await active(), '展开最近会话')
    assert.equal(await js('document.getElementById("recent-list").hidden'), true)
    assert.equal(await js('localStorage.getItem("sage-recent-expanded")'), 'false')
    await key('Tab', 9)
    assert.equal(await active(), '打开设置')
    await click('展开最近会话')
    assert.equal(await js('document.getElementById("recent-list").hidden'), false)
    assert.equal(await js('document.querySelector("button[aria-controls=recent-list]").ariaExpanded'), 'true')
    const checkChatRow = async selector => {
      const button = 'document.querySelector(' + JSON.stringify(selector) + ')'
      const before = await js(button + '.offsetHeight')
      await js(button + '.click()')
      await settle()
      assert.equal(await js(button + '.ariaCurrent'), 'page')
      for (const compact of [true, false]) {
        await js(`document.documentElement.dataset.compact = '${compact}'; ${button}.focus()`)
        await settle()
        await key('F10', 121, 8)
        assert.ok(await js(button + '.ariaExpanded === "true"'))
        assert.ok(['置顶', '取消置顶'].includes(await active()))
        assert.ok(await js(`(() => {
          const nav = document.querySelector('#app-sidebar [aria-label=任务中心]')
          const center = el => el.getBoundingClientRect().top + el.offsetHeight / 2
          return [nav, ${button}, document.activeElement].every(row => {
            const label = row.querySelector('span:not(:has(svg))')
            return getComputedStyle(label).lineHeight === getComputedStyle(nav).lineHeight &&
              Math.abs(center(row) - center(label)) < 0.5
          })
        })()`), '导航、会话与菜单文字应垂直居中')
        if (compact) await capture('compact-menu-' + theme)
        await key('Escape', 27)
        assert.ok(await js('document.activeElement === ' + button))
      }
      await key('Tab', 9)
      assert.ok(!await js('document.activeElement.matches("[aria-label^=更多操作]")'))
      assert.equal(await js(button + '.offsetHeight'), before)
      assert.ok(await js(`(() => {
        const title = ${button}.firstElementChild
        const style = getComputedStyle(title)
        return style.whiteSpace === 'nowrap' && style.textOverflow !== 'ellipsis' &&
          title.scrollWidth > title.clientWidth && style.maskImage.includes('linear-gradient') &&
          getComputedStyle(title, '::after').backdropFilter.includes('blur') &&
          title.textContent === ${button}.title
      })()`))
    }
    assert.equal(await js('getComputedStyle(document.querySelector("#recent-list button[title=整理文档]").firstElementChild).maskImage'), 'none')
    await checkChatRow('#recent-list button[title^="导出会议纪要"]')
    const projectChat = '#project-chats-moneyBoom button[title^="梳理侧栏交互"]'
    await checkChatRow(projectChat)
    assert.ok(await js(`(() => {
      const folder = document.querySelector('[aria-controls="project-chats-moneyBoom"] svg').getBoundingClientRect()
      const group = document.querySelector('#project-chats-moneyBoom')
      const row = group.querySelector('button[aria-current]')
      const bar = getComputedStyle(row, '::before')
      const center = group.getBoundingClientRect().left + 0.5
      return Math.abs(center - folder.left - folder.width / 2) <= 0.5 &&
        Math.abs(center - row.getBoundingClientRect().left - parseFloat(bar.left) - parseFloat(bar.width) / 2) <= 0.5
    })()`))
    const projectChatMenu = async () => { await js(`document.querySelector('#project-chats-moneyBoom button[title^="梳理侧栏交互"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 140, clientY: 200 }))`); await settle() }
    const pinnedChats = () => js('localStorage.getItem("sage-pinned-conversations")')
    await projectChatMenu()
    assert.equal(await active(), '置顶')
    await key('Enter', 13)
    assert.equal(await pinnedChats(), '["4"]')
    await checkChatRow(projectChat)
    assert.ok(await js('document.querySelector("#project-chats-moneyBoom [title=已置顶]") !== null'))
    assert.equal(await js('Boolean(document.querySelector("[role=menu]"))'), false)
    await projectChatMenu()
    assert.equal(await active(), '取消置顶')
    await key('Enter', 13)
    assert.equal(await pinnedChats(), '[]')
    assert.ok(await js('document.querySelector("#project-chats-moneyBoom [title=已置顶]") === null'))
    await click('在 moneyBoom 中新建对话')
    assert.equal(await js('window.createdIn'), 'moneyBoom')
    await click('收起项目对话 moneyBoom')
    await js('document.querySelector("button[aria-haspopup=dialog]").focus()')
    await key('Tab', 9)
    assert.equal(await active(), '消息输入框')
    await capture('focus-' + theme)
    await checkBorders()
    assert.notEqual(await composerBorder(), idleBorder)
    for (const label of ['常规审批模式', '聊天模型']) {
      await js(`document.querySelector('button[aria-label="${label}"]').focus()`)
      await checkBorders()
      await key('ArrowDown', 40)
      assert.ok(await js('Boolean(document.querySelector("[role=listbox]"))'))
      await checkBorders()
      await key('Escape', 27)
      assert.equal(await active(), label)
    }
    await click('整理想法')
    assert.equal(await active(), '消息输入框')
    assert.ok(await js('document.activeElement.value.includes("下一步行动")'))
    await js('window.store.update(prev => ({...prev, input:""}))')
    await click('选择项目/知识库')
    assert.equal(await active(), '搜索项目')
    await checkBorders()
    await key('ArrowDown', 40)
    assert.equal(await active(), 'ai-agent')
    await key('Escape', 27)
    assert.ok((await active()).startsWith('选择项目'))
    await js('document.querySelector("#recent-list button[title=整理文档]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 110, clientY: 380 }))')
    await settle()
    assert.equal(await active(), '置顶')
    await key('ArrowDown', 40)
    assert.equal(await active(), '重命名')
    await key('ArrowDown', 40)
    assert.equal(await active(), '删除')
    await key('Enter', 13)
    assert.equal(await active(), '取消')
    assert.ok(await js('document.querySelector("dialog[open]").innerText.includes("不可恢复")'))
    await capture('confirm-' + theme)
    await key('Escape', 27)
    assert.equal(await active(), '整理文档')
    await key('F10', 121, 8)
    assert.equal(await active(), '置顶')
    await key('ArrowDown', 40)
    assert.equal(await active(), '重命名')
    await key('Enter', 13)
    assert.equal(await active(), '编辑对话名称')
    await key('Escape', 27)
    assert.equal(await js('Boolean(document.querySelector("dialog[open]"))'), false)
  }
  assert.deepEqual(errors, [])
  console.log('Navigation, keyboard and theme checks passed', output)
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  fs.writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
  fs.writeFileSync(fixture, `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import ProjectWorkbench from '../src/renderer/src/components/ProjectWorkbench'
    import { Action } from '../src/renderer/src/components/Workbench'
    import desk from '../src/renderer/src/components/Workbench.module.css'
    import Sidebar from '../src/renderer/src/components/Sidebar'
    import Dialog from '../src/renderer/src/components/AppDialogProvider'
    import { ChatComposer, createComposerDraft } from '../src/renderer/src/components/InputBar'
    import styles from '../src/renderer/src/App.module.css'
    import '../src/renderer/src/styles/global.css'
    const projects = ['ai-agent', '项目名称随侧栏宽度自动渐隐显示测试', 'moneyBoom', 'test'].map(name => ({ id:name, name }))
    const conversations = ['调整项目首页布局', '分析本周的测试报告', '整理文档', '导出会议纪要并汇总所有参会人的后续行动计划与完成时间'].map((title, id) => ({ title, id:String(id), updatedAt:-id }))
    conversations.push({ title:'梳理侧栏交互以及长标题选中时的显示效果与布局', id:'4', updatedAt:-4, projectId:'moneyBoom' })
    window.store = createComposerDraft()
    window.electronAPI = { approvalMode: { getSettings: async () => ({ regular: 'full', task: 'ask' }) } }
    function TestSidebar() {
      const [streaming, setStreaming] = React.useState(true)
      const [activeId, setActiveId] = React.useState(null)
      window.setStreaming = setStreaming
      return <Sidebar projects={projects} conversations={conversations} streamingConversationIds={streaming ? ['1','4'] : []} unreadConversationIds={['2']}
        currentView="chat" activeId={activeId} onSelect={id => { setActiveId(id); window.selected=true }} onSelectProject={() => window.projectOpened=true} onNewInProject={id => { window.createdIn=id }} />
    }
    createRoot(document.getElementById('root')).render(<Dialog><div className={styles.app}>
      <TestSidebar />
      <div className={styles.main}>
        <ProjectWorkbench project={projects[0]} conversationTitle="新对话"
          action={<Action icon="sidebar" label="展开工作区" className={desk.workspaceToggle} data-open-workbench />}>
          <ChatComposer welcome store={window.store} projects={projects} onSelectProject={() => {}} onNewProject={() => {}}
            ragFiles={[]} skills={[]} localModels={['glm-4.5-air']} onlineModelCandidates={[]}
            modelConfig={{ chat:{provider:'ollama', model:'glm-4.5-air'}, onlineProfiles:[] }} />
        </ProjectWorkbench>
      </div>
    </div></Dialog>)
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
  if (code !== 0) throw new Error('Navigation UI checks failed: ' + code)
} finally {
  await server.close()
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
