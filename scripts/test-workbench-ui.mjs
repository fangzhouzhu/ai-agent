import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-workbench-'))
const previewFile = path.join(output, 'underwater.html')
fs.writeFileSync(previewFile, '<!doctype html><html><head><title>Reef Drift</title></head><body><h1>Local page</h1><script>document.body.dataset.ready = "yes"</script></body></html>')
const fixture = path.join(root, 'scripts', '.workbench-' + process.pid + '.tsx')
const html = path.join(root, '.workbench-' + process.pid + '.html')
const electronFile = path.join(output, 'check.cjs')

async function check(url, output, automationOnly) {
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
  async function checkForeground(...selectors) {
    const initialTheme = await js('document.documentElement.dataset.theme')
    for (const [theme, color] of [['light', 'rgb(0, 0, 0)'], ['light', 'rgb(86, 42, 94)'], ['dark', 'rgb(230, 205, 246)']]) {
      await js(`document.documentElement.dataset.theme = '${theme}'
        document.documentElement.style.setProperty('--ui-color-body', '${color}')`)
      await js('document.body.offsetHeight; document.getAnimations().filter(a => a instanceof CSSTransition).forEach(a => a.finish())')
      for (const selector of selectors) {
        const colors = await js(`Array.from(document.querySelectorAll('${selector}'), el => getComputedStyle(el).color)`)
        assert.ok(colors.length && colors.every(actual => actual === color), selector + ' expected ' + color + ', got ' + colors)
      }
    }
    await js(`document.documentElement.style.removeProperty('--ui-color-body')
      document.documentElement.dataset.theme = '${initialTheme ?? 'light'}'`)
  }
  async function checkAutomation() {
    await click('侧栏测试')
    if (automationOnly) await js('document.querySelector("#app-sidebar").parentElement.previousElementSibling.hidden=true')
    assert.ok(await js('!!document.querySelector("#app-sidebar [aria-label=任务中心] + [aria-label=资料空间]")'))
    await js('window.failHistoryOnce=true')
    await js("document.documentElement.style.setProperty('--appearance-accent','light-dark(#126851,#71d7b4)')")
    await click('任务中心')
    await checkForeground('aside[aria-label=任务列表] h2', '#app-sidebar [aria-label=资料空间]',
      '[aria-label=任务中心视图] button:not([aria-current])', '[aria-label=筛选任务] button[aria-pressed=false]', 'input[aria-label=搜索任务]')
    await click('定时计划')
    assert.ok(await js('document.querySelector("main").innerText.includes("无法读取完整执行记录")'))
    await click('重试')
    assert.ok(await js('!document.querySelector("main [role=alert]")'))
    assert.ok(await js('document.querySelector("main").innerText.includes("还没有计划")'))
    await click('新建')
    await click('新建计划')
    await input('计划名称', '周报')
    await input('任务要求', '生成工作总结')
    const timingWidth = () => js('document.querySelector("button[aria-label=执行频率]").offsetWidth')
    assert.equal(await timingWidth(), 130)
    await click('执行频率')
    assert.ok(await js('[...document.querySelectorAll("[role=option] span")].every(el => el.scrollWidth <= el.clientWidth)'))
    await click('每周')
    assert.equal(await timingWidth(), 130)
    assert.equal(await js('document.querySelector("button[aria-label=每周执行日]").offsetWidth'), 130)
    await capture('automation-form')
    win.setContentSize(640, 700)
    await js("document.documentElement.dataset.theme='dark'; document.querySelector('button[aria-label=执行频率]').focus()")
    win.webContents.debugger.attach()
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Tab' })
    await settle()
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '每周执行日')
    assert.equal(await timingWidth(), 130)
    await capture('automation-narrow-dark')
    win.webContents.debugger.detach()
    await js("document.documentElement.dataset.theme='light'")
    win.setContentSize(1090, 780)
    await click('创建并启用')
    assert.equal(await js('window.plan.frequency'), 'weekly')
    assert.ok(await js('document.querySelector("main dl").innerText.includes("下次执行")'))
    assert.ok(await js('document.querySelector("main table").innerText.includes("2分18秒")'))
    await click('查看结果')
    await capture('scheduled-task')
    assert.equal(await js('window.historyTask'), 'new')
    assert.ok(await js('document.querySelector("main article").innerText.includes("周报正文")'))
    await js('document.querySelector("main header + button").click()')
    await settle()
    await click('查看记录')
    assert.equal(await js('window.historyTask'), 'old')
    assert.ok(await js('!!document.querySelector("[aria-label=执行时间线]")'))
    await click('定时计划')
    await js('window.pushRun=(status,result)=>window.taskUpdate({id:"new",title:"工作总结",prompt:"生成工作总结",scheduleId:"one",steps:[],outputFiles:[],createdAt:Date.now(),updatedAt:Date.now(),status,result,workflow:{failure:{message:"连接测试失败"}}});void 0')
    await js('window.pushRun("failed","")')
    await settle()
    assert.ok(await js('document.body.innerText.includes("连接测试失败")'))
    await js('window.pushRun("completed","新结果42")')
    await settle()
    assert.ok(await js('document.body.innerText.includes("新结果42")'))
    await js('window.plan.issue="错过执行";window.refreshPlans()')
    await settle()
    assert.ok(await js('document.body.innerText.includes("错过执行") && document.body.innerText.includes("手动补跑")'))
    await js('delete window.plan.issue;window.refreshPlans()')
    await settle()
    assert.ok(await js('!document.body.innerText.includes("错过执行")'))
    await js("window.shortPrompt=window.plan.prompt;window.plan.prompt='长内容'.repeat(700);window.refreshPlans()")
    for (const [width, theme] of [[1000,'light'], [1000,'dark'], [640,'dark']]) {
      win.setContentSize(width,600)
      await js('document.documentElement.dataset.theme='+JSON.stringify(theme))
      await wait(300)
      assert.ok(await js(`(() => {
        const settings = document.querySelector('#app-sidebar [aria-label=打开设置]')
        const activity = document.querySelector('#app-sidebar [aria-label^=查看活动任务]')
        const rect = activity.getBoundingClientRect()
        return settings.parentElement.contains(activity) && activity.textContent === '任务 1' &&
          settings.getBoundingClientRect().right <= rect.left && rect.bottom <= innerHeight &&
          rect.right <= document.querySelector('#app-sidebar').getBoundingClientRect().right
      })()`), 'Task activity beside settings in '+theme+' at '+width)
      const actions = await js(`Array.from(document.querySelectorAll('[aria-label="计划操作"] button'), button => {
        const rect = button.getBoundingClientRect()
        const icon = button.querySelector('svg').getBoundingClientRect()
        return [button.getAttribute('aria-label'), button.textContent.trim(), rect.width, rect.height,
          getComputedStyle(button).borderRadius, icon.x + icon.width / 2 === rect.x + rect.width / 2]
      })`)
      assert.deepEqual(actions, ['立即执行', '编辑', '更多计划操作'].map(label => [label, '', 32, 32, '50%', true]))
      await capture('automation-history-'+theme+'-'+width)
      assert.ok(await js('document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth'))
      assert.ok(await js(`(() => {
        const main = document.querySelector('main')
        const body = main.querySelector('dl').parentElement
        const title = main.querySelector('h1')
        const top = title.getBoundingClientRect().top
        body.scrollTop = 120
        return body.scrollTop === 120 && title.getBoundingClientRect().top === top &&
          body.scrollWidth <= body.clientWidth && main.scrollHeight === main.clientHeight
      })()`), 'Only the plan content scrolls at '+width)
      await js("document.querySelector('main dl').parentElement.scrollTop=0")
    }
    await js("window.plan.prompt=window.shortPrompt;window.refreshPlans()")
    await settle()
    win.setContentSize(1090,780)
    await js('document.documentElement.dataset.theme="light"')
    await click('编辑')
    await input('计划名称','保留修改')
    await js('window.rejectSave=true')
    await click('保存修改')
    assert.equal(await js('document.querySelector("[aria-label=计划名称]").value'), '保留修改')
    assert.ok(await js('document.querySelector("main").innerText.includes("模拟保存失败")'))
    await click('取消')
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '编辑')
    await js(`window.planCard=document.querySelector('aside button[aria-current=true]')
      window.planCard.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:350,clientY:280}))`)
    await settle()
    assert.equal(await js('document.activeElement.textContent.trim()'), '立即执行')
    const menuKey = key => js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"'+key+'"}))')
    await menuKey('ArrowDown')
    assert.equal(await js('document.activeElement.textContent.trim()'), '编辑计划')
    await menuKey('Escape')
    assert.ok(await js('document.activeElement===window.planCard && !document.querySelector("[role=menu]")'))
    await js(`window.extraPlan={...window.plan,id:'two',name:'日报'}
      window.refreshPlans()`)
    await settle()
    await js(`window.originalListener=window.refreshPlans
      window.otherSwitch=document.querySelector('[aria-label=暂停日报]')
      window.pauseChange=true
      document.querySelector('[aria-label=暂停周报]').click()`)
    await settle()
    assert.ok(await js('!otherSwitch.disabled && !planCard.disabled && document.querySelector("[aria-label=暂停周报]").ariaBusy==="true"'))
    await js('window.finishChange();window.pauseChange=false')
    await settle()
    assert.ok(await js('originalListener===window.refreshPlans && otherSwitch===document.querySelector("[aria-label=暂停日报]") && planCard.isConnected'))
    await wait(180) // Allow the switch background transition to finish.
    assert.deepEqual(await js(`(() => {
      const track = document.querySelector('[aria-label=启用周报]')
      return [track.offsetWidth, track.offsetHeight, track.firstElementChild.offsetWidth, getComputedStyle(track).backgroundColor]
    })()`), [38, 22, 16, 'rgb(228, 228, 228)'])
    assert.ok(await js('document.body.innerText.includes("已暂停")'))
    assert.ok(await js('document.querySelector("main dl").innerText.includes("暂停调度")'))
    assert.ok(await js('document.body.innerText.includes("每周一 09:00")'))
    await capture('automation')
    await js("otherSwitch.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:350,clientY:320}))")
    await settle()
    await click('暂停计划')
    assert.ok(await js('otherSwitch.getAttribute("aria-checked")==="false" && planCard.getAttribute("aria-current")==="true"'))
    await js('window.extraPlan=null;window.refreshPlans()')
    await settle()
    await js('window.rejectToggle=true')
    await click('启用周报')
    assert.ok(await js('document.querySelector("main [role=alert]").textContent.includes("模拟切换失败") && document.querySelector("[aria-label=启用周报]").ariaBusy==="false"'))
    await js('window.rejectToggle=false')
    await click('启用周报')
    assert.ok(await js('!!document.querySelector("main dl > div:nth-child(2) time")'))
    await click('立即执行')
    assert.ok(await js('document.querySelector("main").innerText.includes("已提交本次运行")'))
    await click('更多计划操作')
    await click('删除计划')
    assert.ok(await js('document.querySelector("dialog:modal").innerText.includes("周报")'))
    await js('document.querySelector("dialog footer button:first-child").click()')
    await settle()
    assert.ok(await js('!!document.querySelector("main dl")'))
    const badge = '[aria-label^=查看活动任务]'
    const moveTo = async selector => {
      const point = await js(`(() => {
        const rect = document.querySelector('${selector}').getBoundingClientRect()
        return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)}
      })()`)
      win.webContents.sendInputEvent({type:'mouseMove', ...point})
      await settle()
    }
    await js(`document.querySelector('[aria-label=搜索计划]').focus()
      window.setActiveTasks([{id:'new',title:'工作总结',scheduleId:'one',status:'running'},{id:'old',title:'较早记录',status:'pending'}])`)
    await settle()
    await moveTo(badge)
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'搜索计划')
    assert.deepEqual(await js('Array.from(document.querySelectorAll("[aria-label=活动任务] button"),b=>b.textContent)'),['周报进行中','较早记录排队中'])
    assert.deepEqual(await js('Array.from(document.querySelectorAll("[aria-label=活动任务] [role=img]"),icon=>icon.getAttribute("aria-label"))'), ['定时任务','普通任务'])
    await moveTo('[aria-label=活动任务] button:last-child')
    await wait(300)
    await click('较早记录排队中')
    assert.equal(await js('document.querySelector("main h1").title'),'较早记录')
    await click('定时计划')
    await js(`document.querySelector('${badge}').click()`)
    await settle()
    assert.equal(await js('document.activeElement.textContent'),'周报进行中')
    await menuKey('Escape')
    assert.ok(await js(`document.activeElement.matches('${badge}')`))
    await js("window.setActiveTasks([{id:'new',title:'工作总结',status:'waiting_for_approval'}])")
    await settle()
    await js('document.querySelector("[aria-label=打开设置]").focus()')
    for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Tab' })
    await settle()
    assert.ok(await js(`document.activeElement.matches('${badge}')`))
    await menuKey('ArrowUp')
    await settle()
    assert.equal(await js('document.activeElement.textContent'),'工作总结待审批')
    await click('工作总结待审批')
    assert.ok(await js('document.querySelector("main h1").title.startsWith("工作总结")'))
    await js("window.setActiveTasks(Array.from({length:18},(_,i)=>({id:String(i),title:i?'同名长任务'.repeat(12):'短任务',scheduleId:i===0?'one':undefined,status:'pending'})))")
    for (const [width, theme] of [[1000,'light'], [640,'dark']]) {
      win.setContentSize(width,600)
      await js('document.documentElement.dataset.theme='+JSON.stringify(theme))
      await wait(200)
      await js(`document.querySelector('${badge}').click()`)
      await settle()
      assert.ok(await js(`[...document.querySelectorAll('[aria-label=活动任务] button')].every(row=>row.offsetHeight===36)`))
      await moveTo('[aria-label=活动任务] button:first-child [data-tooltip-overflow]')
      await wait(480)
      assert.ok(await js('!document.querySelector("[role=tooltip]:popover-open")'))
      await moveTo('[aria-label=活动任务] button:nth-child(2) [data-tooltip-overflow]')
      await wait(480)
      assert.equal(await js('document.querySelector("[role=tooltip]:popover-open")?.textContent'),'同名长任务'.repeat(12))
      await menuKey('End')
      assert.ok(await js(`(() => {
        const menu = document.querySelector('[aria-label=活动任务]')
        const rect = menu.getBoundingClientRect()
        return rect.right <= innerWidth && rect.bottom <= document.querySelector('${badge}').getBoundingClientRect().top && menu.scrollWidth <= menu.clientWidth &&
          menu.scrollTop > 0 && menu.lastElementChild === document.activeElement
      })()`), 'Long task menu at '+width)
      await menuKey('Escape')
      await settle()
    }
    win.setContentSize(1090,780)
    await js('document.documentElement.dataset.theme="light"')
    await js('window.setCollapsed(true)')
    await settle()
    await js(`document.querySelector('${badge}').click()`)
    await settle()
    assert.ok(await js(`document.querySelector('${badge}').offsetWidth === 32 && document.activeElement.matches('[aria-label=活动任务] button')`))
    await menuKey('Escape')
    await js('window.setCollapsed(false);window.setActiveTasks([])')
    await settle()
    assert.ok(await js(`!document.querySelector('${badge}')`))
    await js("document.documentElement.style.removeProperty('--appearance-accent')")
  }
  async function checkLibrary() {
    await click('资料空间')
    await checkForeground('main h1', '[aria-label=资料分类] button[aria-pressed=false]', 'input[aria-label=搜索资料]')
    assert.ok(await js('document.querySelector("main h1").textContent === "资料空间"'))
    assert.ok(await js('!!document.querySelector("#app-sidebar [aria-label=资料空间][aria-current=page]")'))
    await click('更多')
    assert.ok(await js('!document.querySelector("#sidebar-more-menu").innerText.includes("资料空间")'))
    await js('document.querySelector("#sidebar-more-menu").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape", bubbles:true}))')
    await settle()
    for (const theme of ['light','dark']) {
      await js(`document.documentElement.dataset.theme='${theme}'`)
      const accent = theme === 'light' ? 'rgb(18, 104, 81)' : 'rgb(113, 215, 180)'
      await js(`document.documentElement.style.setProperty('--appearance-accent', '${accent}')`)
      await js('Promise.all(document.querySelector("main").getAnimations({subtree:true}).filter(a => a instanceof CSSTransition).map(a => a.finished)).then(() => true)')
      assert.equal(await js('getComputedStyle(document.querySelector("main header button")).backgroundColor'), accent)
      assert.deepEqual(await js('Array.from(document.querySelectorAll("main button[aria-pressed=true]"), button => getComputedStyle(button).color)'), [accent, accent])
      assert.deepEqual(await js('window.primaryButtonIssues("创建")'), [])
      for (const width of [1500,1000,660]) {
        win.setContentSize(width,600)
        await capture('library-' + theme + width)
        assert.ok(await js('document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth'))
      }
    }
    await js("document.documentElement.style.removeProperty('--appearance-accent')")
    for (const view of ['列表视图', '网格视图']) {
      await click(view)
      assert.ok(await js(`(() => {
        const list = document.querySelector('main ul[aria-label=资料]')
        const results = list.parentElement
        const header = document.querySelector('main header')
        const filters = document.querySelector('[aria-label=资料分类]')
        const top = el => el.getBoundingClientRect().top
        const before = [top(header), top(filters), top(list)]
        if (results.scrollTop !== 0) return false
        results.scrollTop = results.scrollHeight
        return results.scrollTop > 0 && top(list) < before[2] &&
          top(header) === before[0] && top(filters) === before[1] &&
          results.lastElementChild.getBoundingClientRect().bottom <= results.getBoundingClientRect().bottom
      })()`))
    }
    await click('加载更多')
    assert.equal(await js('document.querySelectorAll("main li").length'), 45)
    const textIcons = () => js('Array.from(document.querySelectorAll("main li svg[data-kind=text]"), icon => icon.textContent)')
    assert.deepEqual(await textIcons(), ['TXT', 'TXT'])
    await click('项目变更')
    assert.equal(await js('document.querySelectorAll("main li").length'), 2)
    assert.deepEqual(await textIcons(), ['TXT'])
    await click('文档')
    assert.deepEqual(await textIcons(), ['TXT'])
    await click('收藏 report.pdf')
    await click('收藏')
    assert.equal(await js('document.querySelectorAll("main li").length'), 1)
    await click('取消收藏 report.pdf')
    assert.ok(await js('document.body.innerText.includes("暂无收藏")'))
    await click('清除筛选')
    await capture('library-grid')
    await click('列表视图')
    await input('搜索资料', 'report')
    assert.ok(await js('document.body.innerText.includes("report.pdf") && !document.body.innerText.includes("other.png")'))
    await js('document.querySelector("main input").focus()')
    for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Tab'})
    await settle()
    assert.equal(await js('document.activeElement.textContent'), '创建')
    await js('document.querySelector("main li button").focus(); document.activeElement.click()')
    await settle()
    assert.ok(await js('document.body.innerText.includes("成果预览正文")'))
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '关闭预览')
    for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Escape'})
    await settle()
    assert.ok(await js('document.activeElement === document.querySelector("main li button")'))
    await js('document.activeElement.click()')
    await settle()
    await click('查看任务')
    assert.equal(await js('window.opened.taskId'), 'one')
    await js('window.electronAPI.automation.outputs = async () => { throw new Error("资料加载失败") }; void 0')
    await click('刷新资料')
    assert.ok(await js('document.body.innerText.includes("资料加载失败")'))
    await js('window.electronAPI.automation.outputs = async () => []; void 0')
    await click('重试')
    assert.ok(await js('document.body.innerText.includes("暂无资料")'))
    await click('创建')
    assert.ok(await js('window.created'))
    await js("document.documentElement.dataset.theme='light'")
    win.setContentSize(1090,780)
  }
  await win.loadURL(url)
  if (automationOnly) {
    for (let i = 0; i < 120 && !await js('!!document.querySelector("button")'); i++) await wait(50)
    await checkAutomation()
    await checkLibrary()
    assert.deepEqual(errors, [])
    console.log('Isolated automation checks passed', output)
    return app.exit(0)
  }
  for (let i = 0; i < 120 && !await js('!!document.querySelector("aside")'); i++) await wait(50)
  await settle()
  await js('document.querySelector("[role=separator]").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true}))')
  await settle()
  assert.equal(await js('document.querySelector("[role=separator]").getAttribute("aria-valuenow")'), '736')
  await capture('start')
  await click('项目文件')
  await js('window.readme = ' + JSON.stringify([
    '# task-summary', '', '## 文件', '', '| 文件 | 说明 |', '| --- | --- |',
    '| `example.js` | 示例脚本 |', '', '~~~js', 'const tasks = [' + '1, '.repeat(50) + '2]', '~~~',
  ].join('\n')))
  await click('README.md')
  for (const theme of ['light', 'dark']) {
    await js(`document.documentElement.dataset.theme = '${theme}'`)
    await capture('markdown-' + theme)
    assert.ok(await js(`(() => {
      const doc = document.querySelector('aside article.markdown-body')
      const size = tag => parseFloat(getComputedStyle(doc.querySelector(tag)).fontSize)
      return doc.querySelector('tbody td code').textContent === 'example.js' &&
        size('h1') > size('h2') && doc.scrollWidth <= doc.clientWidth &&
        getComputedStyle(doc.querySelector('pre code')).fontFamily.includes('monospace')
    })()`))
  }
  await js('delete document.documentElement.dataset.theme')
  await click('查看源码')
  assert.ok(await js('document.querySelector("aside pre").textContent.includes("| 文件 | 说明 |")'))
  await click('查看预览')
  await click('返回上级')
  await click('underwater.html')
  const localUrl = 'file:///' + output.replace(/\\/g, '/').replace(/^\/+/, '') + '/underwater.html'
  const localPath = output.replace(/\\/g, '/') + '/underwater.html'
  for (let i = 0; i < 80 && !await js(`document.querySelector("webview")?.getURL() === ${JSON.stringify(localUrl)} && !document.querySelector("webview").isLoading()`); i++) await wait(50)
  assert.equal(await js('document.querySelector("[aria-label=\\"预览地址\\"]").value'), localPath)
  assert.equal(await js('document.querySelector("webview").executeJavaScript("document.body.dataset.ready")'), 'yes')
  assert.ok(await js('document.querySelector("webview").getBoundingClientRect().height > document.querySelector("aside").clientHeight * .55'),
    await js('JSON.stringify({browser:document.querySelector("webview").getBoundingClientRect().toJSON(),surface:document.querySelector("[class*=browserSurface]").getBoundingClientRect().toJSON(),aside:document.querySelector("aside").getBoundingClientRect().toJSON()})'))
  await input('预览地址', 'javascript:alert(1)')
  await js('document.querySelector("[aria-label=\\"预览地址\\"]").form.requestSubmit()')
  assert.ok(await js('document.body.innerText.includes("请输入有效的 HTTP、HTTPS 地址或本地文件路径") && document.querySelector("webview").getURL().startsWith("file:///")'))
  const httpUrl = new URL('/build/logo.svg', url).href
  await input('预览地址', httpUrl)
  await js('document.querySelector("[aria-label=\\"预览地址\\"]").form.requestSubmit()')
  for (let i = 0; i < 80 && !await js(`document.querySelector("webview")?.getURL() === ${JSON.stringify(httpUrl)} && !document.querySelector("webview").isLoading()`); i++) await wait(50)
  assert.equal(await js('document.querySelector("webview").getURL()'), httpUrl)
  await click('后退')
  for (let i = 0; i < 80 && !await js(`document.querySelector("webview")?.getURL() === ${JSON.stringify(localUrl)} && !document.querySelector("webview").isLoading()`); i++) await wait(50)
  assert.equal(await js('document.querySelector("webview").getURL()'), localUrl)
  await capture('files')
  await click('新建标签页')
  await click('文件变更')
  assert.equal(await js('document.querySelectorAll("aside [role=tab]").length'), 2)
  await js('document.querySelector("aside [aria-selected=true]").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true}))')
  await settle()
  assert.equal(await js('document.querySelector("webview").getURL()'), localUrl)
  assert.ok(await js('document.querySelector("webview").getBoundingClientRect().height > 0'))
  await click('文件变更')
  assert.ok(await js('document.body.innerText.includes("本次对话还没有文件变更")'))
  assert.ok(await js(`(() => {
    const button = document.querySelector('aside header [aria-label="收起工作区"]')
    return button?.textContent.trim() === '' && button === button.parentElement.lastElementChild
  })()`))
  await click('收起工作区')
  assert.ok(await js('!document.querySelector("aside")'))
  await click('文件预览测试')
  await settle()
  assert.equal(await js('document.querySelector("iframe").getAttribute("sandbox")'), 'allow-scripts')
  assert.ok(await js('document.querySelector("iframe").srcdoc.includes("default-src")'))
  assert.ok(await js('document.querySelector("iframe").getBoundingClientRect().height > document.querySelector("aside").clientHeight * .55'))
  await click('查看源码')
  assert.ok(await js('document.querySelector("aside pre").textContent.includes("<h2>示例</h2>")'))
  await click('查看预览')
  await click('最大化预览')
  assert.ok(await js('document.querySelector("aside").dataset.maximized === "true"'))
  await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))')
  await settle()
  assert.ok(await js('document.querySelector("aside").dataset.maximized === "false"'))
  await capture('file-preview')
  for (const edit of ['第一轮', '第二轮']) {
    await js('window.pageContent=' + JSON.stringify(edit) + ';window.modifyPage()')
    await settle()
    assert.ok(await js('document.querySelector("iframe").srcdoc.includes(' + JSON.stringify(edit) + ')'))
    assert.equal(await js('document.querySelectorAll("aside [role=tab]").length'), 1)
  }
  await js('window.saveVersions()')
  await settle()
  await click('成果版本')
  await js('Array.from(document.querySelectorAll("[role=option]")).find(el=>el.textContent.includes("第 1 版")).click()')
  await settle()
  assert.ok(await js('document.querySelector("iframe").srcdoc.includes("快照-one")'))
  assert.ok(await js('document.body.innerText.includes("只读快照")'))
  await click('查看源码')
  assert.equal(await js('document.querySelector("aside pre").textContent'), '快照-one')
  await click('返回当前文件')
  await click('查看预览')
  assert.ok(await js('document.querySelector("iframe").srcdoc.includes("第二轮")'))
  await js('window.previewError=true')
  await click('重新加载')
  assert.ok(await js('document.body.innerText.includes("找不到文件")'))
  await js('window.previewError=false')
  await click('重试')
  assert.ok(await js('document.querySelector("iframe").srcdoc.includes("第二轮")'))
  await js('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))')
  await settle()
  assert.ok(await js('!document.querySelector("aside")'))
  await click('无项目工作区')
  assert.ok(await js('document.querySelector("aside [aria-selected=true]").textContent === "新标签页"'))
  assert.ok(await js('!document.querySelector("aside").innerText.includes("项目文件")'))
  win.setSize(640,700)
  await js("document.documentElement.dataset.theme='dark'")
  await wait(250)
  await capture('start-dark')
  assert.ok(await js('document.querySelector("aside").clientWidth >= 320'))
  assert.equal(await js('getComputedStyle(document.querySelector("[data-workbench-chat]")).display'), 'none')
  win.webContents.debugger.attach()
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
  await js('document.querySelector("[aria-label=收起工作区]").focus()')
  for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Tab'})
  await settle()
  assert.ok(await js('document.activeElement.getAttribute("aria-label")==="打开地址" && getComputedStyle(document.activeElement).boxShadow.includes("inset")'))
  win.webContents.debugger.detach()
  await input('打开地址',httpUrl)
  await js('document.querySelector("[aria-label=打开地址]").form.requestSubmit()')
  await settle()
  assert.ok(await js('!!document.querySelector("webview")'))
  await click('新建标签页')
  await click('文件变更')
  await click('关闭标签页 文件变更')
  assert.equal(await js('document.querySelectorAll("aside [role=tab]").length'), 1)
  await js('document.querySelector("aside [aria-label^=关闭标签页]").click()')
  await settle()
  assert.ok(await js('!!document.querySelector("[aria-label=打开地址]")'))
  await js("document.documentElement.dataset.theme='light'")
  win.setSize(1090,780)
  await click('插件')
  await checkForeground('h1', '[aria-label=插件类型] [aria-selected=false]')
  const checkCancelButton = async selector => {
    const [radius, height, background] = await js(`(() => {
      const button = document.querySelector('${selector} .ui-btn-cancel')
      const style = getComputedStyle(button)
      return [style.borderRadius, button.offsetHeight, style.backgroundColor]
    })()`)
    assert.equal(radius, '20px')
    assert.equal(height, 32)
    const rgb = background.match(/\d+/g).map(Number)
    assert.ok(rgb.length === 3 && Math.max(...rgb) - Math.min(...rgb) <= 6, background)
  }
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
  await click('创建技能')
  assert.equal(await js('document.activeElement.closest("label").querySelector("span").textContent'), '技能需求')
  assert.ok(await js('document.querySelector("dialog [type=submit]").disabled'))
  await click('手动填写')
  await capture('skill-create')
  await checkSkillDialog('手动创建技能')
  for (const [theme, accent] of [['light','rgb(104, 65, 174)'], ['dark','rgb(203, 174, 255)']]) {
    assert.equal(await js(`(() => {
      document.documentElement.dataset.theme = ${JSON.stringify(theme)}
      document.documentElement.style.setProperty('--appearance-accent', '${accent}')
      const control = document.querySelector('dialog [role="switch"]')
      const track = control.nextElementSibling
      if (track.offsetWidth !== 38 || track.offsetHeight !== 22 || track.firstElementChild.offsetWidth !== 16) return 'Unexpected switch size'
      control.nextElementSibling.style.transition = 'none'
      const active = getComputedStyle(control.nextElementSibling).backgroundColor
      control.click()
      const inactive = getComputedStyle(control.nextElementSibling).backgroundColor
      control.click()
      return active !== inactive ? active : ''
    })()`), accent)
    assert.deepEqual(await js('window.primaryButtonIssues("保存")'), [])
  }
  await js("document.documentElement.style.removeProperty('--appearance-accent')")
  await js('delete document.documentElement.dataset.theme')
  await input('技能名称', '代码审查')
  await input('自定义提示词', '检查代码质量')
  await click('保存')
  assert.equal(await js('!!document.querySelector("dialog:modal")'), false)
  win.setContentSize(1000, 540)
  await settle()
  assert.ok(await js(`![...document.querySelectorAll('article button')].some(item => item.textContent.trim() === '编辑')`))
  win.webContents.debugger.attach('1.3')
  const tab = async (shift = false) => {
    const options = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 }
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...options, type: 'keyDown' })
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...options, type: 'keyUp' })
    await settle()
  }
  const skillKey = async key => {
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }))`)
    await settle()
  }
  for (const [theme, width] of [['light', 1000], ['dark', 560]]) {
    win.setContentSize(width, 600)
    await js(`document.documentElement.dataset.theme = '${theme}'`)
    await click('更多操作')
    await capture('skill-menu-' + theme)
    assert.deepEqual(await js(`[...document.querySelectorAll('[role="menu"][aria-label$="的操作"] [role="menuitem"]')]
      .map(item => [item.textContent.trim(), !!item.querySelector('svg')])`), [['编辑', true], ['删除', true]])
    assert.equal(await js('document.activeElement.textContent.trim()'), '编辑')
    await skillKey('ArrowDown')
    assert.equal(await js('document.activeElement.textContent.trim()'), '删除')
    await skillKey('Escape')
    await tab(true)
    await tab()
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '更多操作')
  }
  await js('delete document.documentElement.dataset.theme')
  win.setContentSize(1000, 540)
  await click('更多操作')
  await click('编辑')
  await checkSkillDialog('编辑技能')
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
  win.setContentSize(760, 540)
  await click('创建技能')
  for (const theme of ['light', 'dark']) {
    await js(`document.documentElement.dataset.theme = '${theme}'`)
    await tab()
    assert.equal(await js('document.activeElement.textContent'), '手动填写')
    assert.deepEqual(await js('[document.activeElement.matches(":focus-visible"), getComputedStyle(document.activeElement).outlineStyle]'), [true, 'solid'])
    const idleBorder = await js('getComputedStyle(document.querySelector("dialog textarea")).borderTopColor')
    await tab(true)
    assert.ok(await js(`(() => {
      const input = document.activeElement
      if (input.tagName !== 'TEXTAREA') return false
      const field = getComputedStyle(input), label = getComputedStyle(input.parentElement)
      return input.matches(':focus-visible') && field.borderTopWidth === '1px' && field.boxShadow === 'none' &&
        field.borderTopColor !== ${JSON.stringify(idleBorder)} && label.borderTopWidth === '0px' && label.boxShadow === 'none'
    })()`))
    assert.deepEqual(await js('window.primaryButtonIssues("生成草稿")'), [])
    await checkCancelButton('dialog')
    await capture('skill-creator-' + theme)
  }
  win.webContents.debugger.detach()
  await input('技能需求', '整理会议记录')
  await js("document.documentElement.style.setProperty('--appearance-accent', 'light-dark(#67469a,#c7adff)')")
  assert.deepEqual(await js('window.primaryButtonIssues("生成草稿")'), [])
  assert.equal(await js('document.querySelector("dialog [type=submit]").disabled'), false)
  await js("document.documentElement.style.removeProperty('--appearance-accent')")
  await click('生成草稿')
  assert.equal(await js('document.querySelector("dialog [role=alert]")?.textContent'), '模型暂不可用')
  assert.equal(await js('document.querySelector("dialog textarea").value'), '整理会议记录')
  await click('生成草稿')
  assert.equal(await js('document.querySelector("dialog h3").textContent'), '确认技能草稿')
  assert.equal(await js('document.querySelector("dialog input[aria-label=技能名称]").value'), '会议纪要')
  assert.equal(await js('document.querySelector("dialog details").open'), false)
  assert.ok(await js('!window.savedSkills.some(skill => skill.name === "会议纪要")'))
  await capture('skill-draft-dark')
  await click('修改需求')
  assert.equal(await js('document.querySelector("dialog textarea").value'), '整理会议记录')
  await click('生成草稿')
  await click('保存')
  assert.equal(await js('!!document.querySelector("dialog:modal")'), false)
  assert.equal(await js('window.savedSkills.find(skill => skill.name === "会议纪要").keywords[0]'), '会议记录')
  assert.deepEqual(await js('window.composerSkills'),await js('window.savedSkills'))
  assert.equal(await js('document.querySelector("article h2").textContent'), '会议纪要')
  assert.equal(await js('document.querySelectorAll("article ol li").length'), 2)
  for (const theme of ['dark', 'light']) {
    await js(`document.documentElement.dataset.theme = '${theme}'`)
    await settle()
    for (const [width, height] of [[1000, 600], [1280, 800], [560, 600]]) {
      win.setContentSize(width, height)
      await capture('skill-detail-' + theme + '-' + width)
      assert.ok(await js(`[...document.querySelectorAll('[role=tabpanel] div, article')].every(el => el.scrollWidth <= el.clientWidth + 1)`))
    }
  }
  await click('源码')
  assert.ok(await js('document.querySelector("article pre").textContent.startsWith("## 工作步骤")'))
  await click('预览')
  await input('搜索技能', '代码')
  assert.equal(await js('document.querySelector("article h2").textContent'), '代码审查')
  await input('搜索技能', '不存在')
  await click('清除搜索')
  assert.equal(await js('document.querySelector("article h2").textContent'), '会议纪要')
  const pluginHeader = () => js(`(() => {
    const tabs = document.querySelector('[role=tablist][aria-label="插件类型"]')
    return [tabs.closest('header').querySelector('h1'), tabs, ...tabs.querySelectorAll('svg')].map(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return [x, y, width, height]
    })
  })()`)
  await js('window.emptyServers = true')
  for (const [theme, width] of [['light', 1000], ['dark', 600]]) {
    await js(`document.documentElement.dataset.theme = '${theme}'`)
    win.setContentSize(width, 600)
    await settle()
    assert.deepEqual(await js('window.primaryButtonIssues("创建技能")'), [])
    await js(`window.createSkillButton = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '创建技能')
      window.toggleGate = new Promise(resolve => { window.finishToggle = resolve })
      document.querySelector('[aria-label="启用技能 会议纪要"]').click()`)
    await settle()
    assert.ok(await js('document.querySelector("[aria-label=\\"启用技能 会议纪要\\"]").ariaBusy === "true"'))
    assert.ok(await js('window.createSkillButton.isConnected && !window.createSkillButton.disabled'))
    await click('创建技能')
    await click('手动填写')
    assert.ok(await js('document.querySelector("dialog [type=submit]").disabled'))
    await js('window.finishToggle()')
    await settle()
    assert.ok(await js('!document.querySelector("dialog [type=submit]").disabled'))
    await click('取消')
    const positions = await pluginHeader()
    await click('MCP 服务')
    assert.deepEqual(await pluginHeader(), positions, 'Empty MCP panel must keep the plugin heading and tabs in place')
    assert.equal(await js('document.querySelector("[aria-label^=普通对话自主调用]").checked'), false)
    await click('连接类型')
    await click('公网 HTTPS')
    await input('服务名', 'docs')
    await input('MCP 地址', 'https://example.com/' + 'long'.repeat(70))
    await click('认证方式')
    await click('Bearer Token')
    await input('凭据', 'fixture-key')
    await js(`document.querySelector('[aria-label="凭据"]').focus()`)
    for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Tab'})
    await settle()
    assert.equal(await js('document.activeElement.textContent.trim()'), '连接并读取工具')
    assert.ok(await js('document.querySelector("form").scrollWidth <= document.querySelector("form").clientWidth + 1'))
    await js("window.electronAPI.extensions.change = async () => { throw Error('认证失败') }; true")
    await click('连接并读取工具')
    assert.ok(await js('document.body.innerText.includes("认证失败")'))
    assert.equal(await js(`document.querySelector('[aria-label="凭据"]').value`), 'fixture-key')
    await input('MCP 地址', 'https://other.example.com/mcp')
    assert.equal(await js(`document.querySelector('[aria-label="凭据"]').value`), '')
    await click('连接类型')
    await click('局域网')
    await input('MCP 地址', 'http://192.168.1.10/mcp')
    await js(`document.querySelector('form button[type="submit"]').focus()`)
    await click('连接并读取工具')
    assert.ok(await js('!!document.querySelector("dialog[open]")'))
    for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Escape'})
    await settle()
    assert.equal(await js('document.activeElement.textContent.trim()'), '连接并读取工具')
    await js(`window.electronAPI.extensions.change = async ({name, scope, allowLan, url}) => {
      if (!allowLan || scope !== 'lan') throw Error('Missing consent')
      return [{ name, scope, url, generation: 'fixture', enabled: true, tools: ['echo'], description: '文本回显',
        toolDescriptions: { echo: '原样返回输入 ' + 'a'.repeat(600) } }]
    }; true`)
    await click('连接并读取工具')
    await click('允许并连接')
    assert.ok(await js('document.body.innerText.includes("/mcp docs")'))
    assert.ok(await js('document.body.innerText.includes("文本回显")'))
    assert.ok(await js('document.querySelector("dl dd").innerText.includes("原样返回输入")'))
    assert.ok(await js('document.querySelector("dl").scrollWidth <= document.querySelector("dl").clientWidth + 1'))
    await js(`window.electronAPI.extensions.change = async request => {
      if (request.action !== 'automatic' || request.generation !== 'fixture') throw Error('Wrong service')
      return [{name:request.name, generation:'new', enabled:true, automatic:request.enabled, tools:['echo'],
        url:'http://192.168.1.10/mcp', description:'文本回显', toolDescriptions:{echo:'原样返回输入'}}]
    }; true`)
    await js('document.querySelector("[aria-label^=允许在普通对话]").click()')
    await settle()
    assert.equal(await js('document.querySelector("[aria-label^=允许在普通对话]").checked'), true)
    assert.ok(await js('document.body.innerText.includes("全局开关已关闭")'))
    await js('document.querySelector("[aria-label^=普通对话自主调用]").click()')
    await settle()
    assert.ok(await js('document.body.innerText.includes("可自主调用")'))
    assert.deepEqual(await js('window.primaryButtonIssues("添加服务")'), [])
    await capture('mcp-tools-' + theme)
    await click('添加服务')
    await checkCancelButton('header')
    await click('取消')
    await click('技能')
    assert.deepEqual(await pluginHeader(), positions)
  }
  await js('window.emptyServers = false')
  await js("document.documentElement.dataset.theme='light'")
  win.setContentSize(1090, 780)
  await js(`document.querySelector('[role=tab][aria-selected=true]').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}))`)
  await settle()
  assert.equal(await js('document.activeElement.textContent'), 'MCP 服务')
  assert.ok(await js('document.body.innerText.includes("/mcp docs")'))
  assert.ok(await js('document.body.innerText.includes("刷新工具”获取")'))
  await js(`[...document.querySelectorAll('button')].find(b=>b.querySelector('strong')?.textContent==='library').click()`)
  await settle()
  assert.ok(await js('document.body.innerText.includes("查询依赖库的 API 和用法")'))
  assert.ok(await js('document.body.innerText.includes("/mcp library 查一下 Electron")'))
  assert.ok(await js('document.querySelector("dl dd").innerText.includes("按库 ID")'))
  await js('document.querySelector("[aria-label*=library][aria-label^=复制]").focus()')
  for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Tab'})
  await settle()
  assert.equal(await js('document.activeElement.tagName'), 'SUMMARY')
  for (const type of ['keyDown','keyUp']) win.webContents.sendInputEvent({type,keyCode:'Space'})
  await settle()
  assert.ok(await js('document.querySelector("details[open]").innerText.includes("Search documentation")'))
  await capture('mcp-guide')
  await click('添加服务')
  assert.equal(await js('document.querySelector("header [aria-expanded=true]").classList.contains("ui-btn-primary")'), false)
  await input('服务名', 'local')
  await click('取消')
  await click('添加服务')
  assert.equal(await js('document.querySelector("[aria-label=服务名]").value'), 'local')
  await click('取消')
  await checkAutomation()
  await checkLibrary()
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
  win.setContentSize(1000, 600)
  await click('项目执行测试')
  const history = 'details[aria-label="回答过程"]'
  const projectPanel = 'details[aria-label="项目执行过程"]'
  assert.equal(await js(`document.querySelector('${history}').open`), false)
  await js('document.querySelector("details[aria-label=回答过程] > summary").click()')
  await settle()
  assert.ok(await js('!document.body.innerText.includes("用时 2秒")'))
  assert.ok(await js('document.body.innerText.includes("正在读取") && document.body.innerText.includes("我先检查页面的光照配置。")'))
  assert.ok(await js('!document.querySelector("[aria-label=文件改动], button[aria-label^=预览]")'))
  await capture('project-in-progress')
  await js(`document.querySelector('${history} > summary').click()`)
  assert.ok(await js('!document.body.innerText.includes("我先检查页面的光照配置。")'))
  await click('完成项目执行')
  assert.ok(await js(`(() => {
    const link = document.querySelector('button[aria-label="预览 underwater.html"]')
    const card = document.querySelector('[aria-label=文件改动]')
    link.click()
    card.querySelector('[aria-haspopup=menu]').click()
    return card.contains(link) && window.previewed === 'underwater.html'
  })()`))
  await settle()
  assert.ok(await js('["查看变更","撤销本次修改","查看源码"].every(label=>document.querySelector("[role=menu]").textContent.includes(label))'))
  await js('document.querySelector("[role=menu]").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))')
  assert.equal(await js(`document.querySelector('${history}').open`), false, '保持用户主动收起的状态')
  assert.ok(await js(`!document.querySelector('${projectPanel}') && !document.body.innerText.includes('git status -sb')`))
  assert.ok(await js('document.body.innerText.includes("已更新海底页面") && !document.body.innerText.includes("DSML")'))
  win.setContentSize(600, 500)
  win.webContents.debugger.attach('1.3')
  for (const theme of ['light', 'dark']) {
    await js(`document.documentElement.dataset.theme = '${theme}'; document.querySelector('${history} > summary').focus()`)
    await capture('project-answer-' + theme)
    const replyBounds = () => js(`['details[aria-label=回答过程]', '.markdown-body'].map(selector => {
      const rect = document.querySelector('[data-message-id=project-answer] ' + selector).getBoundingClientRect()
      return [rect.left, rect.width]
    })`)
    const collapsedBounds = await replyBounds()
    const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r' })
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' })
    await settle()
    assert.deepEqual(await replyBounds(), collapsedBounds, '展开过程记录时标题与正文保持原位和宽度')
    assert.ok(await js(`document.querySelector('${history} > summary').matches(':focus-visible')`))
    await js(`document.querySelector('${projectPanel} > summary').click()`)
    const state = await js(`(() => {
      const panel = document.querySelector('${projectPanel}')
      const steps = [...panel.querySelectorAll("ol > li > details > summary")]
      return {open:panel.open,
        steps:steps.map(step => step.querySelector('span').textContent), hidden:[...panel.querySelectorAll('details')].every(item => !item.open)}
    })()`)
    assert.deepEqual(state, { open: true, steps: ['读取', '修改', '运行', '验证', '回读变更文件'], hidden: true })
    assert.ok(await js('document.body.innerText.includes("我先看一下现有页面。") && document.body.innerText.includes("git status -sb") && !document.body.innerText.includes("命令详细结果")'))
    assert.ok(await js('!document.body.innerText.includes("模型响应") && document.querySelector("details[aria-label=回答过程] > summary").textContent === "用时 2秒"'))
    await capture('project-execution-' + theme)
    await js(`document.querySelector('${history} > summary').click()`)
    await settle()
  }
  win.webContents.debugger.detach()
  await js(`document.querySelector('${history} > summary').click()`)
  await settle()
  await js(`const list = document.querySelector('${history} [aria-label=执行过程]');
    const check = Array.from(list.querySelectorAll(':scope > details > summary')).find(item => item.textContent.includes('已检查'));
    check.click()`)
  await settle()
  assert.ok(await js('document.body.innerText.includes("输出仅在展开后可见")'))
  await click('模型错误测试')
  for (const [theme, width] of [['light', 1000], ['dark', 460]]) {
    win.setContentSize(width, 600)
    await js("document.documentElement.dataset.theme = '" + theme + "'")
    await settle()
    assert.ok(await js('document.body.innerText.includes("当前模型不支持") && !document.body.innerText.includes("does not support tools")'))
    await js('document.querySelector("[aria-label=重试]").focus()')
    for (const label of ['复制消息', '更多回答操作']) {
      win.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'})
      win.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'})
      await settle()
      assert.equal(await js('document.activeElement.getAttribute("aria-label")'), label)
      assert.equal(await js('document.activeElement.textContent'), '')
    }
    await js('document.activeElement.click()')
    await settle()
    await click('错误详情')
    assert.ok(await js('document.body.innerText.includes("does not support tools") && document.body.scrollWidth <= innerWidth'))
    await capture('model-error-' + theme)
    await js('document.querySelector("[aria-label=关闭回答信息]").click()')
  }
  await click('重试')
  assert.equal(await js('window.retried'), 'failed')
  assert.deepEqual(errors, [])
  console.log('Workbench integration checks passed', output)
  app.exit(0)
}

const server = await createServer({ configFile: false, root, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
try {
  fs.writeFileSync(html, `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><div id="root"></div><script type="module" src="/scripts/${path.basename(fixture)}"></script></html>`)
  fs.writeFileSync(fixture, `
    import './check-primary-buttons.mjs'
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import AppTooltip from '../src/renderer/src/components/AppTooltip'
    import Dialog from '../src/renderer/src/components/AppDialogProvider'
    import Sidebar from '../src/renderer/src/components/Sidebar'
    import ChatArea from '../src/renderer/src/components/ChatArea'
    import desk from '../src/renderer/src/components/Workbench.module.css'
    import Workbench from '../src/renderer/src/components/Workbench'
    import ExtensionCenter from '../src/renderer/src/components/ExtensionCenter'
    import TaskPanel from '../src/renderer/src/components/TaskPanel'
    import OutputCenter from '../src/renderer/src/components/OutputCenter'
    import '../src/renderer/src/styles/global.css'
    const projectChange = {id:'change',filePath:'underwater.html',relativePath:'underwater.html',added:8,removed:2,reverted:false}
    let generationAttempts = 0
    window.savedSkills = []
    window.electronAPI = {
      projects: {
        directory:async()=>['underwater.html','README.md'].map(name=>({name,path:name})),
        read:async(_,path)=>({content:path==='README.md' ? window.readme : '<h2>示例</h2>'}),
      },
      files: { preview:async()=>{
        if(window.previewError) throw new Error('ENOENT')
        return {name:'underwater.html',kind:'html',content:window.pageContent || '<h2>示例</h2>'}
      } },
      changes: {status:async()=>[projectChange],preview:async id=>({kind:'html',name:'underwater.html',content:'快照-'+id})},
      importAgentSkill:async()=>({name:'ui-review',description:'测试技能说明',systemPrompt:'检查界面一致性'}),
      generateSkillDraft:async request=>{
        if (request !== '整理会议记录' || ++generationAttempts === 1) throw new Error('模型暂不可用')
        return {name:'会议纪要',description:'从会议记录提取决议',systemPrompt:'## 工作步骤\\n\\n1. 识别会议主题。\\n2. 列出决议、负责人和截止日期。',keywords:['会议记录','行动项清单']}
      },
      listSkills:async()=>window.savedSkills, saveSkills:async rows=>{await window.toggleGate;return window.savedSkills=rows}, extensions:{
        chatEnabled:async()=>false,setChatEnabled:async enabled=>enabled,list:async()=>window.emptyServers ? [] : [
        {name:'docs',url:'http://127.0.0.1:3000/mcp',tools:['echo'],enabled:true},
        {name:'library',url:'https://mcp.context7.com/mcp',scope:'public',tools:['query-docs','resolve-library-id'],
          enabled:true,toolDescriptions:{'query-docs':'Search documentation'}}
      ]},
      task:{list:async()=>{
        if(window.failHistoryOnce){window.failHistoryOnce=false;throw Error('history unavailable')}
        return [
        {result:'周报正文',steps:[],prompt:'生成工作总结',updatedAt:Date.now(),outputFiles:[],scheduleId:'one',id:'old',createdAt:Date.now()-86400000,status:'failed',title:'较早记录'},
        {result:'周报正文',steps:[],prompt:'生成工作总结',updatedAt:Date.now(),outputFiles:[],scheduleId:'one',id:'new',attempts:[{startedAt:1000,endedAt:139000,firstStep:0,resumed:false}],createdAt:Date.now()-60000,status:'completed',title:'工作总结'.repeat(40)}
      ]}, onUpdate:fn=>{window.taskUpdate=fn;return ()=>{window.taskUpdate=null}}},
      automation: {
        onChange:fn=>{window.refreshPlans=fn;return ()=>{window.refreshPlans=null}},
        list:async()=>window.plan ? [{...window.plan},...[window.extraPlan].filter(Boolean).map(plan=>({...plan}))] : [],
        change:async change=>{
          if (window.rejectSave && change.action==='save') throw Error('模拟保存失败')
          if (change.action==='save') window.plan={...change.plan,id:'one',enabled:true,next:Date.now()}
          if (change.action==='toggle') {
            if (window.rejectToggle) throw Error('模拟切换失败')
            if (window.pauseChange) await new Promise(resolve=>{window.finishChange=resolve})
            const plan=change.id==='one'?window.plan:window.extraPlan
            plan.enabled=!plan.enabled
            window.refreshPlans?.()
          }
          return [{...window.plan},...[window.extraPlan].filter(Boolean).map(plan=>({...plan}))]
        },
        preview:async()=>({format:'text',content:'成果预览正文'}),
        outputs:async()=>[{title:'report.pdf',taskId:'one',source:'每周报告',kind:'file',updated:Date.now()},{title:'other.png',kind:'image',source:'图片',updated:Date.now()},{title:'项目'.repeat(60)+'.xlsx',kind:'file',source:'来源'.repeat(60),path:'long.xlsx',updated:Date.now()},
          ...['note.txt', 'project/NOTE.TXT', 'project/app.ts'].map((title,i) => ({title, kind:i ? 'project' : 'file', path:title, source:'测试', updated:Date.now()})),
          ...Array.from({length:39}, (_,i) => ({title:'资料'+i,kind:'task',taskId:'library-'+i,source:'任务',updated:Date.now()}))]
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
    function ProjectRun(){
      const [running, setRunning] = React.useState(true)
      const run = (operation, command, note, target) => ({toolName:'run_project_command',input:{operation,command,note,target}})
      const result = output => ({toolName:'run_project_command',result:JSON.stringify({status:'completed',durationMs:12,output})})
      const calls = [run('read_file','read_file underwater.html','我先看一下现有页面。','underwater.html'),
        run('replace_in_file','replace_in_file underwater.html','已定位场景代码，接下来调整光线。','underwater.html'),
        run('run_project_command','git status -sb'),run('verify_command','git diff --check'),run('verify_changes')]
      const assistant = { id:'project-answer',role:'assistant',isStreaming:running,durationMs:2400,
        content:running ? '' : '已更新海底页面。\\n<||DSML||calls><||DSML||invoke name="run_project_command">内部命令</||DSML||invoke></||DSML||calls>',
        toolCalls:[{toolName:'project_model_round',input:{phase:'正在理解需求',startedAt:Date.now()}},...(running ? [run('read_file','read_file underwater.html','我先检查页面的光照配置。','underwater.html')] : calls)],
        toolResults:running ? [] : [{toolName:'project_model_round',result:JSON.stringify({status:'completed',durationMs:1200,output:'返回 5 个工具调用'})},result('原文件内容'),result('已保存'),result('命令详细结果'),result(''),result('输出仅在展开后可见')],
        fileChanges:[projectChange]
      }
      return <><button onClick={()=>setRunning(false)}>完成项目执行</button>
        <ChatArea projectMode onPreviewFile={change=>window.previewed=change.filePath} messages={[{id:'project-request',role:'user',content:'调整海底页面的光线'},assistant]} isLoading={running}/></>
    }
    function Demo(){
      const [tab,set]=React.useState('工作区')
      const [view,setView]=React.useState('chat')
      const [jump,setJump]=React.useState(0)
      const [selected,setSelected]=React.useState(null)
      const [active,setActive]=React.useState([{id:'new',title:'工作总结',status:'running'}])
      window.setActiveTasks=setActive
      const [collapsed,setCollapsed]=React.useState(false)
      window.setCollapsed=setCollapsed
      const [edits,setEdits]=React.useState([])
      window.saveVersions=()=>setEdits(['one','two'].map(id=>({id,fileChanges:[{id,filePath:${JSON.stringify(previewFile)}}]})))
      window.modifyPage=()=>setEdits([{fileChanges:[{id:'same', filePath:${JSON.stringify(previewFile)}}], isStreaming:true}])
      return <Dialog><div style={{height:'100vh',display:'flex',flexDirection:'column'}}>
        <div>{['工作区','无项目工作区','文件预览测试','插件','成果','侧栏测试',...chatTabs,'项目执行测试','模型错误测试'].map(t=><button key={t} onClick={()=>set(t)}>{t}</button>)}</div>
        {chatTabs.includes(tab) && <Conversation key={tab} tab={tab}/>}
        {tab==='项目执行测试' && <ProjectRun/>}
        {tab==='模型错误测试' && <ChatArea messages={[{id:'failed',role:'assistant',isError:true,content:'错误：'+'model'.repeat(80)+' does not support tools'}]} isLoading={false} onRegenerateMessage={id=>window.retried=id}/>}
        {(tab==='工作区' || tab==='无项目工作区' || tab==='文件预览测试') && <div className={desk.split}><div className={desk.chat} data-workbench-chat/><Workbench key={tab} project={tab==='工作区' ? {id:'one',name:'示例',root:${JSON.stringify(output)},createdAt:0} : null} preview={tab==='文件预览测试' ? {filePath:${JSON.stringify(previewFile)},requestId:1} : null} messages={edits} busy={false} onClose={()=>set('已收起')} /></div>}
        {tab==='插件' && <ExtensionCenter onSkillsSaved={skills=>window.composerSkills=skills}/>}
        {tab==='侧栏测试' && <div style={{display:'flex',flex:1,minHeight:0}}>
          <Sidebar collapsed={collapsed} activeTasks={active} onOpenTask={id=>{setSelected(id);setJump(n=>n+1);setView('task')}} projects={[]} conversations={[]} currentView={view} onViewChange={setView} />
          {view==='task' && <TaskPanel source={{modelConfig:{agent:{provider:'ollama',model:'local-test'},onlineProfiles:[{id:'cloud',name:'测试服务',provider:'OpenAI',models:['test-model'],baseUrl:''}]},localModels:['local-test']}} taskJump={jump} selectedTaskId={selected} onSelectedTaskIdChange={id=>{setSelected(id);window.historyTask=id}}/>}
          {view==='outputs' && <OutputCenter onCreate={()=>window.created=true} openSource={value=>window.opened=value}/>}
        </div>}
        {tab==='成果' && <OutputCenter onCreate={()=>window.created=true} openSource={value=>window.opened=value}/>}
      </div></Dialog>
    }
    createRoot(document.getElementById('root')).render(<><Demo/><AppTooltip/></>)
  `)
  await server.listen()
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/' + path.basename(html)
  fs.writeFileSync(electronFile, `(${check.toString()})(${JSON.stringify(url)},${JSON.stringify(output)},${process.argv.includes('--automation-only')}).catch(e=>{ console.error(e); require('electron').app.exit(1) })`)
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
