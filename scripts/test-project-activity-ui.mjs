import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-project-activity-'))
const fixture = path.join(root, 'scripts', '.project-activity-' + process.pid + '.tsx')
const html = path.join(root, '.project-activity-' + process.pid + '.html')
const harness = path.join(temp, 'electron.cjs')
let server

try {
  fs.writeFileSync(html, '<meta charset="utf-8"><div id="root"></div><script type="module" src="/scripts/' + path.basename(fixture) + '"></script>')
  fs.writeFileSync(fixture, String.raw`
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ApprovalAction, useApprovals } from '../src/renderer/src/components/ApprovalInbox'
import AppDialogProvider, { projectWriteConfirmation, useAppDialog } from '../src/renderer/src/components/AppDialogProvider'
import { UIHost } from '../src/renderer/src/components/OpenUISurface'
import desk from '../src/renderer/src/components/Workbench.module.css'
import Workbench, { DocumentBody, FilePreview } from '../src/renderer/src/components/Workbench'
import DiagnosticReport from '../src/renderer/src/components/DiagnosticReport'
import TracePanel from '../src/renderer/src/components/TracePanel'
import { DraftAction } from '../src/renderer/src/components/MessageBlocks'
import MessageBubble from '../src/renderer/src/components/MessageBubble'
import { recordToolCall, toStoredMessage } from '../src/renderer/src/types/conversation'
import '../src/renderer/src/styles/global.css'

const command = input => ({ toolName: 'run_project_command', input })
const model = input => ({ toolName: 'project_model_round', input })
const result = (toolName, body) => ({ toolName, result: typeof body === 'string' ? body : JSON.stringify(body) })
const completed = { status: 'completed', durationMs: 40, output: '' }
const failed = { status: 'failed', durationMs: 260, exitCode: 2, output: '输出预览', error: '路径不存在' }
const longPath = 'src/' + 'module/'.repeat(12) + 'very-long-filename'.repeat(8) + '.ts'
const turns = [
  command({ operation: 'list_directory', command: 'list_files', phase: 'prepare', target: '.', startedAt: Date.now(), note: '先检查项目目录。' }),
  model({ label: '分析请求', startedAt: Date.now() }),
  command({ operation: 'search_file_content', command: 'rg -n value ' + longPath }),
  command({ operation: 'read_file', command: 'read_text', target: longPath }),
  command({ operation: 'read_file', command: 'read_text', target: 'src/fix.ts', phase: 'recover', note: '换用已确认的路径。' }),
  command({ operation: 'read_file', command: 'read_text', target: 'src/entry.ts', note: '核对项目入口。' }),
  command({ operation: 'verify_command', command: 'node --check src/fix.ts' }),
  model({ label: '总结已有结果', phase: '正在总结已有结果', startedAt: Date.now(), preview: '正在汇总证据', finalizing: true, filesRead: 9, reusedReads: 16 }),
]
const results = [
  result('run_project_command', { ...completed, elapsedMs: 90, output: 'src/\npackage.json' }),
  result('project_model_round', { ...completed, durationMs: 2200, output: '返回 2 个工具调用' }),
  result('run_project_command', failed),
  result('run_project_command', { ...completed, output: 'value = true\n'.repeat(100), readRange: { start: 9, end: 108 } }),
  result('run_project_command', { ...completed, readRange: { start: 1, end: 1 }, output: 'success' }),
  result('run_project_command', completed),
  result('run_project_command', { ...completed, exitCode: 0 }),
]

const change = { id: 'page', filePath: 'output/demo.html', relativePath: 'demo.html', added: 208, removed: 0 }
const files = [change, { ...change, id:'source', filePath:'output/demo.js', relativePath:'demo.js' },
  { ...change, id:'old', relativePath:'old.html', reverted:true }]
window.electronAPI = {
  changes: { status: async ids => files.filter(file => ids.includes(file.id)) },
  revealInFolder: async path => { window.revealed = path },
  openPath: async path => { window.opened = path; return window.openError },
}
const canvas = document.createElement('canvas')
canvas.width = 240
canvas.height = 144
const ctx = canvas.getContext('2d')
ctx.fillStyle = '#ade9ef'
ctx.fillRect(0, 0, 240, 144)
ctx.fillStyle = '#1b929e'
ctx.fillRect(0, 90, 240, 54)
ctx.fillStyle = '#ffcf53'
ctx.beginPath()
ctx.arc(182, 45, 30, 0, Math.PI * 2)
ctx.fill()
const intro = model({ startedAt: Date.now(), preview: '<think>私有内容</think>我将按照要求绘制动画。' })
const introduction = { id:'chat', role:'assistant', isStreaming:true, content:'', toolCalls:[intro] }
const received = result('project_model_round', completed)
const answer = '画面已生成。\n\n**画面内容**\n\n- 自行车沿着海岸向前行驶。\n- 车轮、脚踏和翅膀随节奏运动。\n\n**验证结果**\n\n已检查页面布局，脚本检查未通过。'
const chat = recordToolCall({
  id: 'chat', role: 'assistant', content: answer, durationMs: 149000, fileChanges: [change],
  modelInfo: { model: 'deepseek · deepseek-flash' },
  toolCalls: [intro,
    command({ operation:'write_file', command:'create_file', target:'demo.html', note:'我会把画面和动画放进一个独立的 HTML 文件。' }),
    command({ operation:'verify_command', command:'node --check ' + longPath, note:'文件已写入，我会检查脚本和页面布局。', notice:'受限验证，不写回项目。' }),
    command({ operation:'verify_command', command:'verify_html demo.html', note:'文件已写入，我会检查脚本和页面布局。' }),
    command({ operation:'verify_changes', target:'demo.html' }),
  ],
  toolResults: [received, ...[completed, failed, completed, completed].map(value => result('run_project_command', value))],
}, 'project_layout_preview', [{path:'demo.html',src:canvas.toDataURL('image/jpeg')}])
window.stored = JSON.stringify(toStoredMessage(chat))

function WriteApproval() {
  const { confirm } = useAppDialog()
  return <button id="approve" onClick={async () => {
    window.decision = await confirm(projectWriteConfirmation('创建 new.txt\n完整正文：\n' + 'x'.repeat(5000) + '\n<尾行>'))
  }}>预览</button>
}
window.electronAPI.projects = {preview:async(id,name)=>{
  window.previewRequest=[id,name]
  if(name.endsWith('.png')) return {name,kind:'image',dataUrl:document.createElement('canvas').toDataURL()}
  return {name,kind:'pdf',dataUrl:window.pdf}
}}
window.electronAPI.diagnostics = {getTrace:async id=>{
  if (window.delayTrace) await new Promise(resolve => {window.releaseTrace=resolve})
  if (window.failTrace) throw new Error('ECONNREFUSED')
  const events=[{type:'first_token',model:'ChatGPT 订阅 · user@example.com · gpt-6.3-astra',at:100,latencyMs:10}]
  if (id.startsWith('04888d63')) {
    const at=1798186137000
    const model=events[0].model
    return [{type:'model_start',model,messages:6,at:at-4320},{...events[0],at:at-3300,latencyMs:1020},
      {type:'model_end',model,durationMs:4320,at},{type:'request_end',outcome:'done',at}]
  }
  if (id==='trace1') events.push({type:'request_end',outcome:'done',at:300})
  return events
}}
function ApprovalFixture() {
  const [active, setActive] = useState('B')
  const inbox = useApprovals(active)
  return <main style={{width:310}}>
    <span>当前会话 {active}</span>
    <button onClick={()=>setActive("A")}>会话 A</button>
    <ApprovalAction inbox={inbox} conversationId={active}/>
  </main>
}
window.electronAPI.onToolApprovalRequest=fn=>{window.request=fn;return ()=>{}}
window.electronAPI.onToolApprovalCancelled=fn=>{window.cancelRequest=fn;return ()=>{}}
window.electronAPI.respondToolApproval=async(id,value,conversation,run)=>window.answers.push([id,value,conversation,run])
window.ask=(id,conversationId)=>window.request({
  requestId:id,conversationId,source:{title:'会话'+conversationId,project:'项目'+conversationId,root:'D:/QA/'+conversationId,runId:'run-'+id},
  toolName:'run_project_command',input:{command:'apply_patch'},preview:'README.md '+('长内容'.repeat(2000))
})
function OpenUIExample({mode}) {
  const [request, setRequest] = useState(null)
  const [state, setState] = useState(window.fields || {})
  const fence = String.fromCharCode(96).repeat(3)
  const live = mode==='openui-live'
  const body = ['root = Stack([head, trend, data, form, draft])','head = CardHeader("季度趋势","单位：件")',
    'trend = BarChart(["一月","二月"],[Series("销量",[12,18])])',
    'data = Table([Col("方案",["甲","乙"]),Col("耗时",[2,3],"number")])',
    'form = Form("需求",Buttons([Button("填入输入框")]),[FormControl("用途",Input("用途","请输入用途"))])',
    'draft = SageDraft("继续对比")'].join('\n')
  const content = '分析结果\n\n' + fence+'openui\n'+(live ? body.slice(0,body.indexOf('data =')+8) : body+'\n'+fence)
  const sales = ['root = Stack([header,overview,trend,comparison,details],"column")',
    'header = CardHeader("销售数据仪表盘","2026 年上半年 · 模拟数据")',
    'overview = Table([Col("核心指标",["销售总额","订单总量"]),Col("当前数值",["240 万","12,000 单"])])',
    'trend = Card([trendTitle,trendTabs])',
    'trendTitle = CardHeader("销售趋势分析","按渠道查看月度走势")',
    'trendTabs = Tabs([TabItem("all","全部渠道",[allTrend]),TabItem("online","线上销售",[onlineTrend])])',
    'allTrend = LineChart(["1月","2月","3月","4月","5月","6月"],[Series("销售额",[30,34,40,36,45,55]),Series("目标",[32,32,36,40,48,52])])',
    'onlineTrend = LineChart(["1月","2月"],[Series("线上",[10,20])])',
    'comparison = BarChart(["1月","2月"],[Series("销售额",[30,34])])',
    'details = Table([Col("月份",["一月","二月"]),Col("金额",[30,34],"number")])'].join('\n')
  const message = {id:'oui',role:'assistant',content:mode==='openui-sales'?sales:content,isStreaming:live,openUIState:state}
  if(mode.startsWith('openui-weather')) message.content = [
    'root = Stack([weather,source,actions])',
    'weather = SageWeather("上海",[["12月25日 · 周五","多云","8","0"],["周六","晴","6","-1"],["周日","小雨","8","2"],["周一","阴","9","3"],["周二","晴","11","4"]],"早晚偏冷，建议穿厚外套。")',
    'source = SageSource("预报来源","https://weather.example.test/forecast")',
    'actions = Buttons([Button("未来七天"),Button("穿衣建议")])'].join('\n')
  if(mode==='openui-missing') message.content = 'root = Stack([SageWeather("北京",[["今天","未知","待确认","待确认"]]),SageSource("无效来源","javascript:alert(1)")])'
  if(mode.startsWith('openui-products')) message.content = [
    'root = Stack([summary,products,source])',
    'summary = SageMetrics([["本月销量","2,380","环比 +12%"],["订单金额","¥ 32,500","同比 +6%"]])',
    'products = SageCompare([["通勤版","¥ 399","轻便，适合日常通勤","续航较短"],["旅行版","¥ 699","长续航，支持快充","重量略高"]])',
    'source = SageSource("产品参数对照","https://shop.example.test/specs","两款产品均提供一年保修。")'].join('\n')
  if(mode==='openui-simple') message.content = 'root = Stack([TextContent("普通说明"),Table([Col("名称",["A"]),Col("价格",[8])])])'
  if(mode==='openui-new') Object.assign(message,{content:body,answerView:'interactive'})
  if(mode==='openui-unsolicited') Object.assign(message,{content:'root = Stack([TextContent("保留的正文")])',answerView:'markdown'})
  if(mode==='openui-new-weather-narrow') Object.assign(message,{content:'|日期|天气|最高温|最低温|\n|---|---|---|---|\n|周五|晴|8|0|',answerView:'weather'})
  if(mode==='openui-new-chart-narrow') Object.assign(message,{content:'|月份|销量|\n|---|---|\n|一月|4|\n|二月|5|',answerView:'bar'})
  if(mode==='openui-new-table-narrow') Object.assign(message,{content:'|名称|链接|\n|---|---|\n|'+ '长文本'.repeat(60)+'|[原文](https://example.org)|',answerView:'markdown'})
  if(mode==='openui-history') Object.assign(message,{isError:true,content:'当前对话正在生成中，请先停止当前回复。',
    versions:[{prompt:'销售仪表盘',savedAt:1,content:'**模拟数据**\n\n'+fence+'openui\n'+sales.slice(0,sales.indexOf('32,32'))}]})
  const host = {open: surface=>setRequest({surface}),source:url=>window.cited=url,save:(surface,fields)=>{
    window.fields=toStoredMessage({...message,openUIState:{...state,[surface.key]:fields}}).openUIState
    setState(window.fields)
  }}
  return <UIHost.Provider value={host}><DraftAction.Provider value={value=>window.filled=value}>
    <div className={desk.split} style={{height:'100vh'}}>
      <div className={desk.chat} style={{overflow:'auto'}}>
        <main style={{width:mode.endsWith('-narrow')?310:'min(100%,680px)',margin:'auto'}}><MessageBubble message={message} isLast /></main>
      </div>
      {request && <Workbench messages={[message]} uiRequest={request} onClose={()=>setRequest(null)} />}
    </div>
  </DraftAction.Provider></UIHost.Provider>
}
function Fixture() {
  const [mode, setMode] = useState('done')
  const [, setRevision] = useState(0)
  window.setMode = setMode
  window.tick = () => setRevision(value => value + 1)
  if (mode === 'blocked-ui') return <MessageBubble isLast message={{id:'blocked', role:'assistant',
    content:'root = Stack([Button("不应执行", @OpenUrl("https://example.invalid"))])'}} />
  if (mode.startsWith('openui')) return <OpenUIExample mode={mode} />
  if (mode.startsWith('blocks')) {
    const fence = String.fromCharCode(96).repeat(3)
    const embed = data => fence + 'sage-ui\n' + JSON.stringify(data) + '\n' + fence
    const chart = embed({type:'chart',title:'访客变化',kind:'bar',unit:'人',points:[['周一',-4],['周二',0],['周三',12]]})
    const table = embed({type:'table',title:'活动汇总',columns:['城市','参加人数'],rows:[['上海',11],['杭州',2]]})
    const form = embed({type:'form',title:'补充需求',fields:[{type:'text',label:'用途',required:true},{type:'select',label:'尺寸',options:['小','大'],required:true}]})
    const choices = embed({type:'choices',title:'下一步',options:['继续调整','查看细节']})
    const live = mode === 'blocks-live'
    const content = ['以下是汇总。',chart,live ? table.slice(0,32) : [table,form,choices,embed({type:'unknown'})].join('\n\n')].join('\n\n')
    return <main style={{width:mode==='blocks-wide'?680:310,margin:'auto'}}>
      <DraftAction.Provider value={live ? null : text=>window.filled=text}>
        <MessageBubble key={mode} isLast message={{id:'blocks',role:'assistant',content,isStreaming:live}}/>
      </DraftAction.Provider>
    </main>
  }
  if (mode === 'png') return <main style={{width:310}}><FilePreview project={{id:'sample',root:'C:/test'}} path="test.png"/></main>
  if (mode === 'pdf') return <main style={{width:310}}><FilePreview project={{id:'sample',root:'C:/test'}} path="sample.pdf"/></main>
  if (mode === 'diagnostics') return <main style={{width:310}}>
    <DiagnosticReport conversationId="selected" currentFile="C:/logs/app.log" directory={'C:/logs/'+ 'long-path'.repeat(12)} build={{version:'1.2.3',commit:'abc123',builtAt:'2026-12-23T00:00:00Z',os:'win32'}}/>
  </main>
  if (mode === 'trace') return <main style={{width:310,height:540}}><TracePanel traceSummaries={Array.from({length:25},(_,i)=>({traceId:'trace'+i,updatedAt:300,eventCount:1,lastEventType:'first_token'}))}/></main>
  if (mode === 'trace-empty') return <main><TracePanel traceSummaries={[]}/></main>
  if (mode === 'trace-page') return <main style={{width:'calc(100% - 180px)',padding:24,background:'var(--ui-settings-background)'}}>
    <DiagnosticReport conversationId={null} currentFile="C:/Users/User/AppData/Roaming/sage/ai-agent/logs/app-2026-12-25.log"
      directory="C:/Users/User/AppData/Roaming/sage/ai-agent/logs" build={{version:'1.0.0',commit:'abc123',builtAt:'2026-12-23T00:00:00Z',os:'win32 10.0.26300 x64'}}/>
    <TracePanel traceSummaries={Array.from({length:5},(_,i)=>({traceId:'04888d63-2d3c-4d70-bac2-0b8f652f584'+i,updatedAt:1798186137000-i*60000,eventCount:4,lastEventType:'request_end'}))}/>
  </main>
  if (mode === 'documents') return <main style={{width:310}}>
    <DocumentBody ext=".md" content="# 说明 ![图片](https://example.invalid/image.png)" />
    <DocumentBody ext=".csv" content={'a,"b,c"'} />
    <DocumentBody ext=".json" content={'{"x":1}'} />
    <DocumentBody ext=".json" content="{" />
  </main>
  if (mode === 'versions') return <main style={{width:310}}><MessageBubble isLast message={{id:'v',role:'assistant',content:'当前答案'+String.fromCharCode(10,10)+'- [1] sync.txt',
    modelInfo:{model:'test',skill:'review',skillReason:'显式指定',
      context:{historyCount:4,knowledge:['QA-KB'],attachments:['note.txt'],traceId:'trace-id'},diagnostics:{toolCount:2},
      evidence:{mode:'retrieved',capturedAt:100,sources:['samples','other'].map((name,i)=>({
        source:'sync.txt',originalPath:'C:/'+name+'/sync.txt',documentId:name,chunkId:name,content:'example',version:'abc',index:i+1,updatedAt:100
      }))}},
    versions:['第一版','第二版'].map(content=>({content,prompt:'原始问题',savedAt:100}))}} /></main>
  if (mode === 'no-vision') return <MessageBubble isLast message={{id:'no-vision',role:'assistant',isError:true,content:'This model does not support image input'}} />
  if (mode === 'resume' || mode === 'review') return <main style={{width:310}}><MessageBubble
    isLast projectMode message={{ id:'stop', role:'assistant', isStopped:true, checkpoint:mode, content:'请核对变更。' }}
    onCheckpoint={command=>window.checkpoint=command} /></main>
  if (mode === 'inbox') return <AppDialogProvider><ApprovalFixture/></AppDialogProvider>
  if (mode === 'approval') return <AppDialogProvider><WriteApproval /></AppDialogProvider>
  if (mode.startsWith('example')) {
    const live = mode === 'example-live'
    const sample = { ...chat, isStreaming: live, durationMs: 20000,
      content: live ? '' : '海边骑行的动画已保存到 \x60demo.html\x60，可以直接预览。\n\n**动画效果**\n\n- 自行车向前行驶，车轮和脚踏同步旋转。\n- 背景中的海浪和云以不同速度移动。\n\n**验证结果**\n\n静态布局和脚本检查已通过，动画效果还需在预览中确认。',
      toolCalls: chat.toolCalls.slice(0, live ? 4 : 5),
      toolResults: [received, ...Array(live ? 2 : 4).fill(result('run_project_command',completed))],
      layoutPreview: live ? undefined : chat.layoutPreview }
    return <main style={{width:'min(100%, var(--fixture-width, 720px))', margin:'20px auto'}}>
      <MessageBubble message={{id:'question',role:'user',content:'用 SVG 做一个海边骑行的动画，生成 HTML 文件。'}} />
      <MessageBubble isLast message={sample} onPreviewFile={file=>window.previewed=file.filePath} />
    </main>
  }
  const runningCommand = mode === 'command-live'
  const current = { id: 'current', role: 'assistant', content: '', timestamp: 0, durationMs: 55000,
    toolCalls: runningCommand ? turns.slice(0, -1) : turns,
    toolResults: runningCommand ? results.slice(0, -1) : mode.endsWith('live') ? results
      : [...results, result('project_model_round', { ...completed, durationMs: 500, output: '收到模型回复',
          taskStatus: mode === 'covered' ? 'completed' : 'partial' })],
    isStreaming: mode.endsWith('live') }
  const legacy = { id: 'legacy', role: 'assistant', content: '', timestamp: 0, isStopped: true,
    toolCalls: [
      { toolName: 'run_project_script', input: { script: 'read_file src/old.ts' } },
      command({ command: 'old-command' }), command({ command: 'interrupted' }),
    ],
    toolResults: [result('run_project_script', { ...completed, output: '文件读取成功（第 2–4 行）\n旧记录' }), result('run_project_command', '旧版错误详情')] }
  if (mode === 'verified-page') return <main style={{width:310}}>
    <button id="before">前置按钮</button>
    <MessageBubble projectMode isLast onPreviewFile={file=>window.previewed=file.filePath} message={{id:'verified',role:'assistant',durationMs:4000,
      content:'📄 **新文件：\x60pelican-bike.html\x60**\n\n直接双击 [作品](./pelican-bike.html) 即可查看新作品。\n\n\x60missing.html\x60',
      toolCalls:[command({operation:'verify_command',command:'verify_html pelican-bike.html'})],
      toolResults:[result('run_project_command',{...completed,verification:{
        phase:'check',status:'passed',cwd:'D:\\demo',command:'verify_html pelican-bike.html'}})]}} />
  </main>
  return <main style={{ width: 'min(100%, var(--fixture-width, 720px))', margin: '0 auto' }}>
    <button id="before">前置按钮</button>
    {mode.startsWith('chat') ? <MessageBubble isLast key={mode === 'chat-history' ? 'history' : 'chat'}
      awaitingApproval={mode==='chat-approval'}
      onPreviewFile={file=>window.previewed=file.filePath} onCopy={value=>window.copied=value.content}
      message={mode==='chat-draft' ? introduction
        : ['chat-approval','chat-search'].includes(mode) ? {...introduction,createdAt:Date.now()-65000,
          toolCalls:[{toolName:'web_search',input:{query:'读书会'}}],
          toolResults:mode==='chat-search'?[result('web_search','联网搜索失败: '+ '结果详情\n'.repeat(100))]:[]}
        : mode==='chat-received' ? {...introduction,toolResults:[received]}
        : mode==='chat-writing' ? {...introduction,toolCalls:chat.toolCalls.slice(0,2),toolResults:[received]}
        : mode==='chat-live' ? {...chat,content:'',isStreaming:true,toolCalls:[...chat.toolCalls,model({preview:'<think>私有内容</think>画面已生成。'})]}
        : mode==='chat-history' ? JSON.parse(window.stored)
        : mode==='chat-files' ? {...chat,fileChanges:files}
        : mode==='chat-empty' ? {id:'empty',role:'assistant',content:''}
        : {...chat,toolCalls:[...chat.toolCalls,model({preview:'画面已生成。'})],toolResults:[...chat.toolResults, received]}} />
    : mode !== 'empty' && <MessageBubble projectMode isLast key={mode.startsWith('new-') ? 'new' : mode}
      message={mode === 'legacy' ? legacy : current} />}
    <button id="after">后续按钮</button>
  </main>
}
createRoot(document.getElementById('root')).render(<Fixture />)
`)
  server = await createServer({ configFile: false, root, cacheDir: 'node_modules/.vite-sage-activity', optimizeDeps: { include: ['@openuidev/react-lang','@openuidev/react-ui','@openuidev/react-headless','zod/v4', 'lucide-react'] }, plugins: [react()], server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
  await server.listen()
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/' + path.basename(html)
  fs.writeFileSync(harness, 'const url = ' + JSON.stringify(url) + '\n' + String.raw`
const assert = require('node:assert/strict')
const { app, BrowserWindow } = require('electron')
const path = require('node:path')
app.disableHardwareAcceleration()
app.setPath('userData', path.join(__dirname, 'profile'))
setTimeout(() => { console.error('Project activity UI timed out'); app.exit(1) }, 95000).unref()

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { sandbox: true, backgroundThrottling: false } })
  const errors = []
  win.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message) })
  const js = async code => {
    try { return await win.webContents.executeJavaScript(code) }
    catch (error) {
      console.error(code, errors.slice(-3), await win.webContents.executeJavaScript('document.body.innerText.slice(0,400)'))
      throw error
    }
  }
  const panel = 'document.querySelector("details[aria-label]")'
  const findSummary = text => 'Array.from(document.querySelectorAll("summary")).find(node => node.textContent.includes(' + JSON.stringify(text) + '))'
  const click = text => js(findSummary(text) + '.click()')
  const visible = text => js('document.body.innerText.includes(' + JSON.stringify(text) + ')')
  const paint = () => new Promise(resolve => setTimeout(resolve, 30))
  const mode = async value => { await js('window.setMode(' + JSON.stringify(value) + ')'); await paint() }
  try {
    await win.loadURL(url)
    for (let i = 0; i < 100 && !(await js('Boolean(window.setMode)')); i++) await new Promise(resolve => setTimeout(resolve, 30))
    win.webContents.debugger.attach('1.3')
    const press = async (key, code, modifiers = 0) => {
      for (const type of ['keyDown', 'keyUp']) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
        type, key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers,
        ...(key === 'Enter' && type === 'keyDown' ? { text: '\r', unmodifiedText: '\r' } : {}),
      })
      await paint()
    }

    assert.equal(await js(panel + '.open'), false)
    assert.equal(await js(panel + '.firstElementChild.textContent'), '用时 55秒')
    const replyMenu = async label => {
      await js('document.querySelector("[aria-label=更多回答操作]").click()')
      await paint()
      await js('Array.from(document.querySelectorAll("[role=menuitem]")).find(el=>el.textContent.includes('+JSON.stringify(label)+')).click()')
      await paint()
    }
    assert.equal(await visible('部分完成'), false)
    assert.equal(await visible('项目概况'), false)
    await js('document.getElementById("before").focus()')
    await press('Tab', 9)
    assert.equal(await js('document.activeElement === ' + panel + '.firstElementChild'), true)
    assert.equal(await js('getComputedStyle(document.activeElement).outlineWidth'), '1px')
    await press('Enter', 13)
    assert.equal(await js(panel + '.open'), true)
    assert.equal(await visible('部分完成'), true)
    assert.equal(await visible('模型请求'), false)
    assert.equal(await visible('操作用时'), false)
    assert.equal(await visible('返回 2 个工具调用'), false)
    assert.equal(await visible('先检查项目目录。'), true)
    assert.equal(await visible('换用已确认的路径。'), true)
    const index = 'document.querySelector("[aria-label=项目执行过程]")'
    await js(index + '.querySelector("summary").focus()')
    await press('Enter', 13)
    assert.deepEqual(await js('Array.from(document.querySelectorAll("ol[aria-label]"),list=>list.getAttribute("aria-label"))'),
      ['项目概况', '项目探索', '调整执行方案', '验证'])
    assert.match(await js(findSummary('项目探索') + '.textContent'), /3 项操作.*1 项失败/)
    assert.equal(await js(index + '.innerText.includes("先检查项目目录。")'), false)
    assert.equal(await js(index + '.innerText.includes("rg -n value")'), false)
    assert.equal(await visible('路径不存在'), false)
    await press('Tab', 9)
    assert.match(await js('document.activeElement.textContent'), /项目概况/)
    await press('Tab', 9)
    assert.match(await js('document.activeElement.textContent'), /项目探索/)
    await press('Enter', 13)
    assert.equal(await visible('核对项目入口。'), true)
    assert.equal(await js(index + '.innerText.includes("换用已确认的路径。")'), false)
    await press('Tab', 9)
    assert.match(await js('document.activeElement.textContent'), /搜索内容/)
    await press('Enter', 13)
    assert.equal(await visible('退出码 2'), true)
    assert.equal(await visible('路径不存在'), true)
    assert.equal(await visible('输出预览'), true)
    await press('Tab', 9)
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '输出')
    await press('Tab', 9, 8)
    assert.match(await js('document.activeElement.textContent'), /搜索内容/)
    const stageClick = text => js('Array.from(' + index + '.querySelectorAll("summary")).find(node => node.textContent.includes(' + JSON.stringify(text) + ')).click()')
    await stageClick('第 9–108 行')
    assert.equal(await visible('value = true'), true)
    await stageClick('验证')
    await stageClick('node --check')
    assert.equal(await visible('无输出'), true)

    for (const theme of ['light', 'dark']) {
      await js('document.documentElement.dataset.theme = ' + JSON.stringify(theme))
      for (const [width, height, content] of [[1200, 800, '720px'], [1000, 600, '310px']]) {
        win.setSize(width, height)
        await js('document.documentElement.style.setProperty("--fixture-width", ' + JSON.stringify(content) + ')')
        await paint()
        assert.equal(await js('document.querySelector("main").scrollWidth > document.querySelector("main").clientWidth'), false)
        assert.equal(await js('document.documentElement.scrollWidth > innerWidth'), false)
        assert.equal(await visible('路径不存在'), true)
      }
    }

    await mode('live')
    assert.equal(await js(panel + '.open'), false)
    assert.equal(await visible('正在整理结果'), true)
    assert.equal(await visible('正在汇总证据'), true)
    await click('正在整理结果')
    assert.equal(await visible('正在汇总证据'), true)
    await click('正在整理结果')
    await js('window.tick()')
    await paint()
    assert.equal(await js(panel + '.open'), false)
    await mode('new-live')
    assert.equal(await js(panel + '.open'), false)
    await mode('new-done')
    assert.equal(await js(panel + '.open'), false)
    await mode('covered')
    assert.equal(await js(panel + '.firstElementChild.textContent'), '用时 55秒')
    assert.equal(await visible('部分完成'), false)
    await click('用时 55秒')
    assert.equal(await visible('已读 9 个文件'), true)
    assert.equal(await visible('复用 16 次'), true)
    await mode('command-live')
    assert.equal(await js(panel + '.open'), false)
    await click('正在验证')
    assert.match(await js(panel + '.firstElementChild.textContent'), /正在验证/)
    assert.equal(await visible('运行 node --check'), true)
    await click('按阶段查看')
    assert.match(await js('document.querySelector("ol[aria-label=验证]").parentElement.firstElementChild.textContent'), /进行中/)

    await mode('legacy')
    assert.equal(await js(panel + '.open'), false)
    assert.equal(await visible('第 2–4 行'), false)
    await click('过程记录')
    await click('按阶段查看')
    await stageClick('项目探索')
    assert.equal(await visible('第 2–4 行'), true)
    await stageClick('src/old.ts')
    assert.equal(await visible('旧记录'), true)
    await stageClick('终端命令')
    await stageClick('old-command')
    assert.equal(await visible('旧版错误详情'), true)
    assert.equal(await visible('已停止'), true)
    assert.equal(await visible('NaN'), false)
    await mode('empty')
    assert.equal(await js(panel), null)
    await mode('chat-approval')
    assert.ok(await visible('等待你审批'))
    assert.ok(await visible('已用时 1分钟'))
    await mode('chat-search')
    await click('正在整理工具结果')
    await paint()
    await click('联网搜索')
    await paint()
    assert.ok(await visible('提供原文链接'))
    for (let i = 0; i < 20 && !await visible('查看更多输出'); i++) await paint()
    assert.ok(await visible('查看更多输出'))
    await js('document.querySelector("pre[aria-label=工具结果]").scrollTop=100000;document.querySelector("pre[aria-label=工具结果]").dispatchEvent(new Event("scroll"))')
    for (let i = 0; i < 20 && await visible('查看更多输出'); i++) await paint()
    assert.equal(await visible('查看更多输出'),false,await js('Array.from(document.querySelectorAll("pre")).map(n=>[n.scrollTop,n.clientHeight,n.scrollHeight]).join(";")'))
    await mode('empty')
    let draftLeft
    for (const step of ['chat-draft', 'chat-received', 'chat-writing']) {
      await mode(step)
      await js('document.querySelector("details[aria-label=回答过程]:not([open]) > summary")?.click()')
      await paint()
      assert.equal(await js('document.body.innerText.split("我将按照要求绘制动画。").length'), 2, step)
      const left = await js('document.querySelector("main p").getBoundingClientRect().left')
      draftLeft ??= left
      assert.equal(left, draftLeft, '说明文字转入执行过程时保持对齐')
      assert.equal(await visible('私有内容'), false)
    }
    assert.equal(await visible('进行中'), true)
    assert.equal(await visible('已创建'), false)
    assert.equal(await visible('用时'), false)
    await mode('chat-live')
    await js('document.querySelector("details[aria-label=回答过程]:not([open]) > summary")?.click()')
    await paint()
    assert.equal(await js('window.stored.includes("data:image")'), false)
    assert.equal(await visible('私有内容'), false)
    assert.equal(await visible('受限验证'), false)
    assert.equal(await visible('路径不存在'), false)
    assert.equal(await visible('正在回复'), true)
    assert.equal(await visible('画面已生成。'), true)
    assert.match(await js('document.body.innerText'), /独立的 HTML.*已创建 demo.html.*检查脚本和页面布局.*检查生成结果.*1 项失败.*已预览.*画面已生成/s)
    assert.equal(await js('document.body.innerText.split("检查脚本和页面布局").length'), 2)
    assert.ok(await js('document.querySelector("img[alt*=静态布局]").naturalWidth === 240'))
    await js('document.querySelector("button[aria-label^=预览]")?.click()')
    assert.equal(await js('window.previewed'), 'output/demo.html')
    await js('document.getElementById("before").focus()')
    await press('Tab', 9)
    assert.match(await js('document.activeElement.textContent'), /正在回复/)
    await press('Tab', 9)
    assert.match(await js('document.activeElement.textContent'), /已创建/)
    await press('Tab', 9)
    assert.match(await js('document.activeElement.textContent'), /检查生成结果/)
    await press('Enter', 13)
    await press('Tab', 9)
    assert.match(await js('document.activeElement.textContent'), /node --check/)
    await press('Enter', 13)
    assert.equal(await visible('路径不存在'), true)
    await js('window.tick()')
    await paint()
    assert.equal(await visible('路径不存在'), true)
    for (const theme of ['light','dark']) {
      await js('document.documentElement.dataset.theme = ' + JSON.stringify(theme))
      for (const width of [310,720]) {
        await js('document.documentElement.style.setProperty("--fixture-width", "' + width + 'px")')
        await paint()
        assert.equal(await js('document.querySelector("main").scrollWidth > document.querySelector("main").clientWidth'), false)
      }
    }
    await press('Escape', 27)
    assert.equal(await visible('路径不存在'), false)
    assert.match(await js('document.activeElement.textContent'), /node --check/)
    win.setContentSize(1000,600)
    await js('document.documentElement.dataset.theme = "light"; scrollTo(0,0)')
    await new Promise(resolve => setTimeout(resolve, 400))
    const capture = async name => require('node:fs').writeFileSync(path.join(__dirname,name + '.png'),(await win.webContents.capturePage()).toPNG())
    await capture('conversation')
    await js('document.documentElement.dataset.theme = "dark"')
    await new Promise(resolve => setTimeout(resolve, 300))
    await capture('dark')
    console.log('Activity capture', __dirname)
    await mode('chat-done')
    assert.equal(await js(panel + '.open'), false)
    assert.equal(await js('document.activeElement === ' + panel + '.firstElementChild'), true)
    assert.equal(await visible('已创建 demo.html'), false)
    await press('Enter', 13)
    assert.equal(await js('document.body.innerText.split("画面已生成。").length'), 2)
    assert.equal(await js('document.body.innerText.split("我将按照要求绘制动画。").length'), 2)
    assert.equal(await visible('正在思考'), false)
    assert.equal(await visible('画面已生成'), true)
    assert.equal(await visible('已创建 demo.html'), true)
    assert.equal(await js('document.querySelectorAll("[aria-label=文件改动]").length'), 1)
    assert.equal(await js(panel + '.open'), true)
    await press('Escape', 27)
    assert.equal(await js(panel + '.open'), false)
    assert.equal(await js('document.activeElement === ' + panel + '.firstElementChild'), true)
    await press('Tab', 9)
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '预览 demo.html')
    await js('window.previewed=null')
    await press('Enter', 13)
    assert.equal(await js('window.previewed'), 'output/demo.html')
    await press('Tab', 9)
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '更多操作 demo.html')
    await press('Enter', 13)
    await paint()
    for (let i=0; i<40 && !await js('document.activeElement.matches("[role=menuitem]")'); i++) await paint()
    assert.equal(await js('document.activeElement.textContent'), '复制文件路径')
    await press('ArrowDown', 40)
    assert.equal(await js('document.activeElement.textContent'), '在文件夹中显示')
    await press('Escape', 27)
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '更多操作 demo.html')
    await press('Tab', 9)
    await press('Enter', 13)
    assert.match(await js('window.copied'), /^画面已生成。/)
    assert.ok(await js('!document.querySelector("[role=menu]")'))
    assert.ok(await js('document.querySelector("[aria-label=文件改动]").offsetWidth > 300'))
    assert.equal(await visible('已复制'), true)
    await new Promise(resolve => setTimeout(resolve, 300))
    await capture('done')
    await mode('blocked-ui')
    assert.equal(await visible('交互内容未能显示'), true)
    assert.equal(await js('!!document.querySelector(".sage-openui")'), false)
    await mode('openui-unsolicited')
    assert.ok(await visible('保留的正文'))
    assert.equal(await visible('root = Stack'),false)
    assert.equal(await js('!!document.querySelector(".sage-openui")'),false)
    for(const theme of ['light','dark']){
      await js('document.documentElement.dataset.theme='+JSON.stringify(theme))
      await mode('openui-new-weather-narrow')
      assert.ok(await js('!!document.querySelector("main [aria-label=天气]")'))
      await mode('openui-new-chart-narrow')
      assert.ok(await visible('查看数据'))
      await mode('openui-new-table-narrow')
      assert.equal(await js('document.querySelector("main [aria-label=表格] a")?.textContent'),'原文')
      assert.ok(await js('document.querySelector("main").scrollWidth<=311'))
      assert.equal(await js('!!document.querySelector(".sage-openui")'),false)
    }
    await mode('openui-live')
    for (let i=0; i<750 && !(await visible('季度趋势')); i++) await paint()
    assert.ok(await visible('季度趋势'), JSON.stringify([await js('document.body.innerText'),errors]))
    assert.equal(await visible('在工作区打开'), false)
    await mode('openui-wide')
    await paint()
    const tap = label => js('Array.from(document.querySelectorAll("main button")).find(el=>el.textContent.includes('+JSON.stringify(label)+'))?.click()')
    assert.ok(await js('!!document.querySelector("main input")'), JSON.stringify([await js('document.body.innerText'),errors]))
    await js('document.querySelector("main input").focus()')
    await win.webContents.insertText('会议展示')
    await paint()
    await tap('填入输入框')
    assert.match(await js('window.filled'), /会议展示/)
    await tap('继续对比')
    assert.equal(await js('window.filled'), '继续对比')
    await tap('在工作区打开')
    await paint()
    await paint()
    assert.equal(await js('document.querySelector("aside input")?.value'), '会议展示')
    assert.equal(await js('document.querySelectorAll("aside [role=tab]").length'), 1)
    win.webContents.invalidate()
    await new Promise(resolve=>setTimeout(resolve,550))
    await js('window.scrollTo(0,0);document.querySelector("aside").scrollIntoView({block:"start"});document.activeElement.blur()')
    await new Promise(resolve=>setTimeout(resolve,400))
    await capture('openui-workspace')
    await js('document.querySelector("aside input").focus();document.querySelector("aside input").select()')
    await win.webContents.insertText('右侧修改')
    await paint()
    assert.equal(await js('document.querySelector("main input").value'), '右侧修改')
    await tap('在工作区打开')
    await paint()
    assert.equal(await js('document.querySelectorAll("aside [role=tab]").length'), 1)
    await mode('empty')
    await js('document.documentElement.dataset.theme="light"')
    await mode('openui-narrow')
    await paint()
    assert.equal(await js('document.querySelector("main input")?.value'), '右侧修改')
    assert.ok(await js('document.querySelector("main").scrollWidth <= 310'))
    win.webContents.invalidate()
    await new Promise(resolve=>setTimeout(resolve,550))
    assert.equal(await js('!!document.querySelector("[data-openui-devtools-auto-mount]")'), false)
    assert.ok(await js('performance.getEntriesByType("resource").every(item => !item.name.includes("cdn.jsdelivr.net"))'))
    await capture('openui-narrow')
    await mode('openui-simple')
    assert.ok(await visible('普通说明'))
    assert.equal(await visible('在工作区打开'), false)
    await mode('openui-missing')
    assert.ok(await visible('暂未获取到可靠'), JSON.stringify([await js('document.body.innerText'),errors]))
    assert.equal(await visible('待确认'), false)
    assert.equal(await js('!!document.querySelector("main article button")'),false)
    for (const tone of ['light','dark']) {
      await js('document.documentElement.dataset.theme='+JSON.stringify(tone))
      for (const suffix of ['', '-narrow']) {
        await mode('openui-weather'+suffix)
        await paint()
        assert.ok(await visible('早晚偏冷'),JSON.stringify([await js('document.body.innerText'),errors]))
        assert.equal(await visible('在工作区打开'),false)
        assert.ok(await js('document.querySelector("main").scrollWidth<=document.querySelector("main").clientWidth'))
        assert.ok(await js('document.querySelector("[aria-label=上海天气]").scrollWidth<=document.querySelector("main").clientWidth'))
        win.webContents.invalidate()
        await new Promise(resolve=>setTimeout(resolve,250))
        await capture('weather-'+tone+suffix)
        await tap('预报来源')
        assert.equal(await js('window.cited'),'https://weather.example.test/forecast')
        await tap('未来七天')
        assert.equal(await js('window.filled'),'未来七天')
        await mode('openui-products'+suffix)
        await paint()
        for (const text of ['2,380','通勤版','旅行版','一年保修','在工作区打开']) assert.ok(await visible(text),text)
        assert.ok(await js('document.querySelector("[aria-label=商品对比]").scrollWidth<=document.querySelector("main").clientWidth'))
        win.webContents.invalidate()
        await new Promise(resolve=>setTimeout(resolve,250))
        await capture('products-'+tone+suffix)
      }
    }
    await js('document.documentElement.dataset.theme="light"')
    await mode('openui-new')
    assert.equal(await js('!!document.querySelector("main .sage-openui")'),false)
    await tap('在工作区打开')
    await paint()
    await paint()
    assert.ok(await js('!!document.querySelector("aside .sage-openui")'))
    await mode('openui-sales')
    await new Promise(resolve=>setTimeout(resolve,800))
    assert.ok(await visible('销售数据仪表盘'), JSON.stringify([await js('document.body.innerText'),errors]))
    assert.equal(await visible('root = Stack'),false)
    assert.equal(await js('document.querySelectorAll("main table").length'),2)
    await capture('openui-sales')
    await mode('openui-history')
    await replyMenu('历史回答')
    await click('销售仪表盘')
    await paint()
    assert.ok(await visible('销售数据仪表盘'),JSON.stringify([await js('document.body.innerText'),errors]))
    assert.equal(await visible('root = Stack'),false)
    assert.ok(await visible('上一轮回复仍在生成'))
    assert.ok(await js('!!document.querySelector("main table")'))
    await tap('在工作区打开')
    await paint()
    assert.ok(await js('!!document.querySelector("aside table")'))
    await mode('blocks-live')
    assert.equal(await visible('正在生成交互内容'), true)
    assert.equal(await js('document.querySelectorAll("svg[role=img]").length'), 1)
    assert.equal(await visible('sage-ui'), false)
    for (const state of ['blocks-wide','blocks-narrow']) {
      await js('document.documentElement.dataset.theme=' + JSON.stringify(state === 'blocks-wide' ? 'light' : 'dark'))
      await mode(state)
      await paint()
      assert.equal(await visible('无法显示交互内容'), true)
      assert.ok(await js('document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth'))
      await js('document.querySelector("input[type=range]").focus()')
      await press('ArrowLeft', 37)
      assert.ok(await visible('周二'))
      await js('document.querySelectorAll("th button")[1].click()')
      await paint()
      assert.equal(await js('document.querySelector("tbody td").textContent'), '杭州')
      await js('document.querySelector("form input").focus()')
      await win.webContents.insertText('设计演示')
      await press('Tab', 9)
      assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '尺寸')
      await press('Enter', 13)
      await paint()
      await press('ArrowDown', 40)
      await press('Enter', 13)
      await js('document.querySelector("form button[type=submit]").click()')
      assert.match(await js('window.filled'), /用途：设计演示.*尺寸：大/s)
      await js('Array.from(document.querySelectorAll("button")).find(button=>button.textContent==="继续调整").click()')
      assert.equal(await js('window.filled'), '继续调整')
      await js('window.scrollTo(0,0)')
      win.webContents.invalidate()
      await new Promise(resolve=>setTimeout(resolve,200))
      await capture(state)
    }
    await mode('chat-history')
    assert.equal(await js('document.querySelector("main img:not([aria-hidden])")'), null)
    assert.equal(await visible('已创建 demo.html'), false)
    await click('用时 2分钟 29秒')
    assert.equal(await visible('已创建 demo.html'), true)
    await mode('chat-files')
    assert.equal(await visible('old.html'), false)
    await js('document.querySelector("button[aria-label=\\"预览 demo.js\\"]").click()')
    assert.equal(await js('window.previewed'), 'output/demo.js')
    await mode('chat-empty')
    assert.equal(await visible('未收到回复正文'), true)
    assert.ok(await js('!!document.querySelector("button[aria-label=重试]")'))
    await mode('verified-page')
    assert.equal(await js(panel + '.open'), false)
    assert.equal(await js('document.querySelectorAll(".markdown-body button, .markdown-body a").length'), 0)
    assert.equal(await visible('双击'), false)
    assert.equal(await visible('missing.html'), true)
    await js('document.getElementById("before").focus()')
    await press('Tab', 9)
    await press('Tab', 9)
    assert.equal(await js('document.activeElement.getAttribute("aria-label")'), '预览 pelican-bike.html')
    await press('Enter', 13)
    assert.equal(await js('window.previewed'), 'D:\\demo\\pelican-bike.html')
    assert.notEqual(await js('window.opened'), 'D:\\demo\\pelican-bike.html')
    await press('Tab', 9)
    await press('Enter', 13)
    await paint()
    await js('Array.from(document.querySelectorAll("[role=menuitem]")).find(item => item.textContent === "在外部打开").click()')
    assert.equal(await js('window.opened'), 'D:\\demo\\pelican-bike.html')
    for (const theme of ['light', 'dark']) {
      await js('document.documentElement.dataset.theme = ' + JSON.stringify(theme))
      for (const width of [310, 720]) {
        await js('document.documentElement.style.setProperty("--fixture-width", "' + width + 'px")')
        await mode('empty')
        await mode('example-live')
        assert.equal(await visible('正在验证'), true)
        assert.equal(await js(panel + '.open'),false)
        await click('正在验证')
        for (const state of ['live','collapsed','finished']) {
          if (state === 'collapsed') await mode('example-done')
          if (state === 'finished') await click('用时 20秒')
          await paint()
          assert.equal(await js('document.querySelector("main").scrollWidth > document.querySelector("main").clientWidth'), false)
          assert.equal(await js(panel + '.open'), state !== 'collapsed')
          const arrow = panel + '.firstElementChild.querySelector("svg")'
          assert.equal(await js('getComputedStyle(' + arrow + ').transform === "none"'), state === 'collapsed')
          if (state !== 'live') {
            assert.equal(await js('document.querySelectorAll(".markdown-body button").length'), 0)
            await js('window.opened=null; window.previewed=null; document.querySelector("[aria-label=文件改动] button").click()')
            assert.equal(await js('window.previewed'), 'output/demo.html')
            assert.equal(await js('window.opened'), null)
            const answer = 'Array.from(document.querySelectorAll("main p")).find(p => p.textContent.startsWith("海边骑行"))'
            assert.equal(await js('getComputedStyle(' + panel + '.firstElementChild.querySelector("span")).fontSize'),
              await js('getComputedStyle(' + answer + ').fontSize'))
            assert.equal(await js(panel + '.firstElementChild.querySelector("span").getBoundingClientRect().left'),
              await js(answer + '.getBoundingClientRect().left'))
          }
          if (width === 720) {
            win.setContentSize(1000, state === 'finished' ? 900 : state === 'live' ? 500 : 600)
            win.webContents.invalidate()
            await new Promise(resolve => setTimeout(resolve, 250))
            await capture(theme + '-' + state)
          }
        }
      }
    }
    for (const theme of ['light','dark']) {
      win.setContentSize(1000,600)
      await js('document.documentElement.dataset.theme = ' + JSON.stringify(theme))
      await mode('inbox')
      await js('window.answers=[];window.ask("one","A")')
      await paint()
      assert.equal(await visible('待审批 1'),false)
      assert.equal(await js('!!document.querySelector("dialog[open]")'),false)
      await js('window.ask("two","B")')
      await paint()
      assert.ok(await visible('D:/QA/B'))
      assert.equal(await visible('D:/QA/A'),false)
      assert.equal(await js('document.activeElement.innerText'),'取消')
      await press('Escape',27)
      for(let i=0;i<20 && !await js('window.answers.length');i++) await paint()
      assert.deepEqual(await js('window.answers'),[['two',false,'B','run-two']])
      await js('document.querySelector("main button").click()')
      await paint()
      assert.ok(await visible('项目A'))
      assert.ok(await visible('当前会话 A'))
      assert.ok(await visible('D:/QA/A'))
      assert.ok(await visible('run-one'))
      await js('window.cancelRequest("one")')
      await paint()
      assert.equal(await js('!!document.querySelector("dialog[open]")'),false)
      assert.deepEqual(await js('window.answers'),[['two',false,'B','run-two']])
      await js('window.ask("three","A")')
      await paint()
      await js('document.querySelector("dialog footer button:last-child").click()')
      await paint()
      assert.deepEqual(await js('window.answers'),[['two',false,'B','run-two'],['three',true,'A','run-three']])
      await mode('documents')
      assert.equal(await js('document.querySelector("h1").textContent'), '说明 图片')
      assert.equal(await js('document.images.length'),0)
      assert.equal(await js('document.querySelectorAll("td")[1].textContent'),'b,c')
      assert.ok(await js('document.querySelector("pre").innerText.includes("  ")'))
      assert.ok(await visible('JSON 格式无效'))
      await mode('png')
      await js('document.querySelector("img").decode()')
      assert.deepEqual(await js('window.previewRequest'),['sample','test.png'])
      assert.ok(await visible('系统打开'))
      if (theme === 'light') {
        const pdf = await win.webContents.printToPDF({})
        await js('window.pdf="data:application/pdf;base64,'+pdf.toString('base64')+'"')
        await mode('pdf')
        assert.deepEqual(await js('window.previewRequest'),['sample','sample.pdf'])
        assert.ok(await visible('系统打开'))
        const readerLoaded = () => win.webContents.mainFrame.framesInSubtree.some(frame=>frame.url.startsWith('chrome-extension://'))
        for (let i=0; i<60 && !readerLoaded(); i++) await paint()
        assert.ok(readerLoaded(), 'Electron PDF reader did not load')
      }
      await mode('versions')
      assert.equal(await visible('回答上下文'),false)
      assert.equal(await js('!!document.querySelector("[aria-label=重试],[aria-label=继续回答]")'), false)
      await replyMenu('回答详情')
      await click('回答上下文')
      for(const text of ['QA-KB','note.txt','工具调用 · 2 次','历史消息 · 4 条','samples/sync.txt','other/sync.txt']) assert.ok(await visible(text),text)
      await click('review')
      assert.ok(await visible('显式指定'))
      await press('Escape',27)
      assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'更多回答操作')
      assert.equal(await visible('回答上下文'),false)
      await js('document.querySelector("[data-citation-mark]").click()')
      await paint()
      assert.ok(await visible('更新于'))
      await js('document.querySelector("button[title*=samples]").click()')
      assert.equal(await js('window.revealed'),'C:/samples/sync.txt')
      await press('Escape',27)
      await replyMenu('历史回答')
      await click('原始问题')
      assert.ok(await visible('第二版'))
      const button = label => js('Array.from(document.querySelectorAll("button")).find(b=>b.innerText.includes('+JSON.stringify(label)+')).click()')
      await js('document.querySelectorAll("section[aria-label=历史回答] > details > summary")[1].click()')
      await paint()
      assert.ok(await visible('第一版'))
      assert.ok(await visible('当前答案'))
      await js('window.electronAPI.diagnostics.exportReport = async id => { window.reportId=id; if (!window.retryReport) throw Error(); return true }; window.retryReport=false')
      await mode('diagnostics')
      assert.ok(await visible('abc123'))
      assert.ok(await js('document.querySelector("main").scrollWidth <= 310'))
      await button('导出脱敏诊断报告')
      await paint()
      assert.equal(await js('window.reportId'),'selected')
      assert.ok(await visible('导出失败'))
      await js('window.retryReport=true')
      await button('重试导出')
      await paint()
      assert.ok(await visible('已导出脱敏诊断报告'))
      await js('window.failTrace=true')
      await mode('trace')
      await paint()
      assert.ok(await visible('服务拒绝连接'))
      await click('技术详情')
      assert.ok(await visible('ECONNREFUSED'))
      await js('window.failTrace=false')
      await button('重试')
      await paint()
      assert.ok(await visible('暂无结束记录'))
      await button('trace1')
      await paint()
      assert.ok(await visible('执行完成'))
      assert.ok(await js('document.querySelector("main").scrollWidth <= 310'))
      await js('window.delayTrace=true;window.failTrace=true')
      await button('刷新详情')
      await paint()
      assert.ok(await visible('执行完成'))
      assert.ok(await js('!!document.querySelector("button[aria-busy=true]:disabled")'))
      await js('window.releaseTrace();window.delayTrace=false')
      await paint()
      assert.ok(await visible('服务拒绝连接'))
      assert.ok(await visible('执行完成'))
      await js('window.failTrace=false')
      await mode('trace-empty')
      assert.ok(await visible('暂无运行记录'))
      await mode('trace-page')
      await paint()
      assert.ok(await visible('4320 ms'))
      await win.webContents.capturePage()
      await capture('diagnostics-'+theme)
      await js('document.querySelector("[aria-label=运行记录] button:last-child").focus()')
      await press('Tab',9)
      assert.equal(await js('document.activeElement.textContent'),'刷新详情')
      await mode('no-vision')
      assert.equal(await visible('当前模型不支持图片输入'), true)
      for (const stage of ['resume', 'review']) {
        await mode(stage)
        assert.equal(await visible('继续任务'), stage === 'resume')
        assert.equal(await visible('放弃检查点'), true)
        assert.equal(await js('document.querySelector("main").scrollWidth <= 310'), true)
        await js('document.querySelector("[aria-label=检查点操作] button").focus()')
        await press('Enter', 13)
        assert.equal(await js('window.checkpoint'), stage === 'resume' ? '/resume' : '/checkpoint')
      }
    }
    await mode('approval')
    for (const theme of ['light', 'dark']) {
      win.setContentSize(1000, 600)
      await js('document.documentElement.dataset.theme = ' + JSON.stringify(theme))
      await js('document.querySelector("#approve").focus()')
      await press('Enter', 13)
      await paint()
      assert.equal(await js('document.activeElement.textContent'), '取消')
      await press('Tab', 9, 8)
      assert.equal(await js('document.activeElement.id'), 'confirm-description')
      await press('ArrowDown', 40)
      await paint()
      assert.equal(await js('document.activeElement.scrollHeight > document.activeElement.clientHeight'), true)
      assert.equal(await js('document.activeElement.scrollWidth <= document.activeElement.clientWidth'), true)
      assert.equal(await js('document.querySelector("dialog pre").textContent.endsWith("<尾行>")'), true)
      assert.equal(await js('document.querySelector("dialog footer").getBoundingClientRect().bottom <= innerHeight'), true)
      if (theme === 'light') await press('Escape', 27)
      else {
        await press('Tab', 9)
        await press('Tab', 9)
        assert.equal(await js('document.activeElement.textContent'), '应用变更')
        await press('Enter', 13)
      }
      await paint()
      assert.equal(await js('window.decision'), theme === 'dark')
      assert.equal(await js('document.activeElement.id'), 'approve')
    }
    assert.deepEqual(errors, [])
    console.log('Activity UI passed: OpenUI streaming, workspace, draft state, conversation progress, thumbnails, file links, project phases, grouped tools, keyboard focus, outputs, legacy and live states, light/dark and 1000×600 narrow layout.')
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
`)

  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const code = await new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [harness], { env, windowsHide: true, stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', resolve)
  })
  assert.equal(code, 0)
} finally {
  await server?.close()
  for (const file of [fixture, html]) fs.rmSync(file, { force: true })
}
