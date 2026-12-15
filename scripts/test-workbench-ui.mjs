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
  const win = new BrowserWindow({ show: false, width: 1090, height: 780, webPreferences: { sandbox: true, backgroundThrottling: false } })
  const errors = []
  win.webContents.on('console-message', (_, level, message) => { if (level >= 3) errors.push(message) })
  const js = code => win.webContents.executeJavaScript(code)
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
  for (let i = 0; i < 120 && !await js('!!document.querySelector("aside")'); i++) await wait(50)
  await settle()
  await js('document.querySelector("[role=separator]").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true}))')
  await settle()
  assert.equal(await js('document.querySelector("aside").offsetWidth'), 396)
  await click('index.html')
  assert.ok(await js('document.querySelector("iframe").sandbox.length === 0 && !document.querySelector("iframe").srcdoc.includes("script")'))
  await capture('files')
  await click('工作区内容')
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('[role="option"]'), item => item.textContent.trim())`), ['项目文件', '文件变更'])
  await click('文件变更')
  assert.ok(await js('document.body.innerText.includes("本次对话还没有文件变更")'))
  assert.ok(await js(`(() => {
    const button = document.querySelector('aside header [aria-label="收起工作区"]')
    return button?.textContent.trim() === '' && button === button.parentElement.lastElementChild
  })()`))
  await click('收起工作区')
  assert.ok(await js('!document.querySelector("aside")'))
  await click('无项目工作区')
  assert.ok(await js('document.querySelector("aside header strong")?.textContent === "文件变更"'))
  assert.ok(await js('!document.querySelector("aside [aria-label=工作区内容]")'))
  await click('插件')
  const checkSkillDialog = async title => {
    assert.equal(await js('document.querySelector("dialog:modal h3")?.textContent'), title)
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '技能名称')
    const visible = () => js(`[...document.querySelectorAll('dialog h3, dialog button[aria-label="关闭技能弹框"], dialog form > div:last-child button')].every(el => {
      const r = el.getBoundingClientRect()
      return r.top >= 40 && r.bottom <= innerHeight && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    })`)
    assert.ok(await visible())
    await js('document.querySelector("dialog textarea").scrollIntoView({block:"end"})')
    await settle()
    assert.ok(await visible())
  }
  win.setContentSize(1280, 800)
  await settle()
  await click('新增 Skill')
  await capture('skill-create')
  await checkSkillDialog('新增 Skill')
  for (const [theme, green] of [['light','rgb(8, 122, 80)'], ['dark','rgb(73, 212, 161)']]) {
    assert.equal(await js(`(() => {
      document.documentElement.dataset.theme = ${JSON.stringify(theme)}
      const control = document.querySelector('dialog [role="switch"]')
      control.nextElementSibling.style.transition = 'none'
      const active = getComputedStyle(control.nextElementSibling).backgroundColor
      control.click()
      const inactive = getComputedStyle(control.nextElementSibling).backgroundColor
      control.click()
      return active !== inactive ? active : ''
    })()`), green)
  }
  await js('delete document.documentElement.dataset.theme')
  await input('技能名称', '代码审查')
  await input('自定义提示词', '检查代码质量')
  await click('保存')
  assert.equal(await js('!!document.querySelector("dialog:modal")'), false)
  win.setContentSize(1000, 540)
  await settle()
  await click('更多操作')
  await click('编辑')
  await checkSkillDialog('编辑 Skill')
  await capture('skill-edit')
  await click('取消')
  assert.equal(await js('!!document.querySelector("dialog:modal")'), false)
  win.setContentSize(1090, 780)
  assert.ok(await js('!document.body.innerText.includes("frontend-design")'))
  assert.ok(await js('!document.body.innerText.includes("添加前端设计技能")'))
  await click('导入 SKILL.md')
  assert.equal(await js('document.querySelector("dialog input[aria-label=技能名称]").value'), 'ui-review')
  await click('取消')
  assert.ok(await js('!document.body.innerText.includes("ui-review")'))
  await click('MCP 服务')
  assert.ok(await js('document.body.innerText.includes("/mcp docs")'))
  await click('侧栏测试')
  assert.equal(await js('document.querySelector("#app-sidebar button[aria-label=成果中心]")'), null)
  await click('定时任务')
  assert.ok(await js('document.querySelector("main h1").textContent.startsWith("定时任务")'))
  await click('新建计划')
  await input('计划名称', '周报')
  await input('任务要求', '生成工作总结')
  await click('执行频率')
  await click('每周')
  await click('创建并启用')
  assert.equal(await js('window.plan.frequency'), 'weekly')
  await click('暂停')
  assert.ok(await js('document.body.innerText.includes("已暂停")'))
  await capture('automation')
  await click('更多')
  assert.ok(await js('Array.from(document.querySelectorAll("[role=menuitem]")).some(item => item.textContent.trim() === "成果中心")'))
  await click('成果中心')
  assert.ok(await js('document.querySelector("main h1").textContent === "成果中心"'))
  await click('更多')
  assert.equal(await js('document.querySelector("[role=menuitem][aria-current=page]").textContent.trim()'), '成果中心')
  await js('document.querySelector("#sidebar-more-menu").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape", bubbles:true}))')
  await settle()
  await input('搜索成果', 'report')
  assert.ok(await js('document.body.innerText.includes("report.pdf") && !document.body.innerText.includes("other.png")'))
  await click('预览')
  assert.ok(await js('document.body.innerText.includes("成果预览正文")'))
  await click('查看任务')
  assert.equal(await js('window.opened.taskId'), 'one')
  await capture('outputs')
  for (const tab of ['已加载对话', '按需加载对话', '已加载对话']) {
    await js('window.firstGap = null')
    await click(tab)
    assert.ok(await js('window.firstGap !== null && Math.abs(window.firstGap) < 1'), tab + ' must open at the bottom before paint')
  }
  const checkWindow = async id => {
    await settle()
    const info = await js(`(() => {
      const node = document.querySelector('[data-message-id="${id}"]')
      const scroll = document.querySelector('[data-page]').parentElement.parentElement.parentElement
      const box = node?.getBoundingClientRect()
      return { count: document.querySelectorAll('[data-message-id]').length,
        visible: !!box && box.top < scroll.getBoundingClientRect().bottom && box.bottom > scroll.getBoundingClientRect().top,
        gap: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop }
    })()`)
    assert.ok(info.count <= 64 && info.visible, id + ': ' + JSON.stringify(info))
    return info
  }
  const bottom = await checkWindow('a499')
  assert.ok(Math.abs(bottom.gap) < 1)
  assert.ok(await js(`(() => {
    const long = document.querySelector('[data-message-id="a497"] pre code')
    const short = document.querySelector('[data-message-id="a499"] pre code')
    return long?.textContent.length > 6000 && !long.querySelector('span') &&
      !!short?.querySelector('span') &&
      !!document.querySelector('[data-message-id="a497"] [aria-label="复制代码"]')
  })()`))
  console.log('Mounted messages at bottom:', bottom.count, 'of 1000')
  assert.equal(await js('document.querySelectorAll("[data-page]").length'), 1)
  assert.equal(await js('document.querySelectorAll("nav [data-index]").length'), 4)
  await click('按需加载对话')
  assert.ok(await js('document.querySelector("[data-message-id=q496]")'))
  await js(`(() => {
    const scroll = document.querySelector('[data-page]').parentElement.parentElement.parentElement
    scroll.scrollTop = 0
    window.oldTop = document.querySelector('[data-message-id=q496]').getBoundingClientRect().top
    scroll.dispatchEvent(new WheelEvent('wheel', {deltaY: -100, bubbles:true}))
  })()`)
  await settle()
  assert.ok(await js('!!document.querySelector("[data-message-id=q492]")'))
  const anchorDelta = await js('document.querySelector("[data-message-id=q496]").getBoundingClientRect().top - window.oldTop')
  assert.ok(Math.abs(anchorDelta) < 2, 'Prepend anchor delta: ' + anchorDelta)
  await click('滚动到最新消息')
  await wait(1100)
  await checkWindow('a499')
  await click('搜索定位')
  await checkWindow('q0')
  assert.ok(await js('document.querySelector("[data-message-id=q0]").getBoundingClientRect().top >= 0'))
  assert.deepEqual(errors, [])
  console.log('Workbench integration checks passed', output)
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
    import Workbench from '../src/renderer/src/components/Workbench'
    import ExtensionCenter from '../src/renderer/src/components/ExtensionCenter'
    import AutomationPanel from '../src/renderer/src/components/AutomationPanel'
    import OutputCenter from '../src/renderer/src/components/OutputCenter'
    import '../src/renderer/src/styles/global.css'
    window.electronAPI = {
      projects: { directory:async()=>[{name:'index.html',path:'index.html'}],read:async()=>({content:'<h2>示例</h2><script>throw Error()</script>'}) },
      importAgentSkill:async()=>({name:'ui-review',description:'测试技能说明',systemPrompt:'检查界面一致性'}),
      listSkills:async()=>[], saveSkills:async rows=>rows, extensions:{list:async()=>[{name:'docs',url:'http://127.0.0.1:3000/mcp',tools:['echo'],enabled:true}]},
      task:{list:async()=>[], onUpdate:()=>()=>{}},
      automation: {
        list:async()=>[],
        change:async change=>{
          if (change.action==='save') window.plan={...change.plan,id:'one',enabled:true,next:Date.now()}
          if (change.action==='toggle') window.plan.enabled=!window.plan.enabled
          return [{...window.plan}]
        },
        preview:async()=>({format:'text',content:'成果预览正文'}),
        outputs:async()=>[{title:'report.pdf',taskId:'one',source:'每周报告',kind:'file',updated:Date.now()},{title:'other.png',kind:'image',source:'图片',updated:Date.now()}]
      }
    }
    const fence = String.fromCharCode(96).repeat(3)
    const code = (source) => ['','',fence+'js',source,fence].join(String.fromCharCode(10))
    const history = Array.from({length:500}, (_,i) => [
      {id:'q'+i, role:'user', content:'问题 '+i},
      {id:'a'+i, role:'assistant', content:'回答 '+i+' '+('用于测试历史滚动的文本。'.repeat(40)) +
        (i===497 ? code('const x = 42; '.repeat(500)) : i===499 ? code('const x = 42;') : '')}
    ]).flat()
    function Conversation({tab}){
      const [messages, setMessages] = React.useState(tab === '按需加载对话' ? [] : history)
      React.useEffect(() => { if (!messages.length) setMessages(history.slice(-8)) }, [messages])
      const offset = messages.length ? history.findIndex(item => item.id === messages[0].id) : 0
      const loadOlder = async () => {
        const older = history.slice(Math.max(0, offset - 8), offset)
        await new Promise(resolve => setTimeout(resolve, 20))
        setMessages([...older, ...messages])
      }
      React.useLayoutEffect(() => {
        if (!messages.length) return
        const scroll = document.querySelector('[data-page]').parentElement.parentElement.parentElement
        if (scroll.scrollHeight > scroll.clientHeight) {
          window.firstGap = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop
        }
      }, [messages])
      return <ChatArea messages={messages} isLoading={!messages.length} hasOlder={offset > 0} onLoadOlder={loadOlder}
        jumpTarget={tab === '搜索定位' ? {messageId:'q0',requestId:1} : null} />
    }
    const chatTabs = ['已加载对话','按需加载对话','搜索定位']
    function Demo(){
      const [tab,set]=React.useState('工作区')
      const [view,setView]=React.useState('chat')
      return <Dialog><div style={{height:'100vh',display:'flex',flexDirection:'column'}}>
        <div>{['工作区','无项目工作区','插件','成果','侧栏测试',...chatTabs].map(t=><button key={t} onClick={()=>set(t)}>{t}</button>)}</div>
        {chatTabs.includes(tab) && <Conversation key={tab} tab={tab}/>}
        {(tab==='工作区' || tab==='无项目工作区') && <div style={{display:'flex',justifyContent:'end',flex:1,minHeight:0}}><Workbench key={tab} project={tab==='工作区' ? {id:'one',name:'示例'} : null} messages={[]} busy={false} onClose={()=>set('已收起')} /></div>}
        {tab==='插件' && <ExtensionCenter/>}
        {tab==='侧栏测试' && <div style={{display:'flex',flex:1,minHeight:0}}>
          <Sidebar projects={[]} conversations={[]} currentView={view} onViewChange={setView} />
          {view==='automation' && <AutomationPanel/>}
          {view==='outputs' && <OutputCenter openSource={value=>window.opened=value}/>}
        </div>}
        {tab==='成果' && <OutputCenter openSource={value=>window.opened=value}/>}
      </div></Dialog>
    }
    createRoot(document.getElementById('root')).render(<Demo/>)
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
  for (const file of [fixture, html]) if (fs.existsSync(file)) fs.unlinkSync(file)
}
