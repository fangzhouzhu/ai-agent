import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const { replyDuration, elapsedLabel, pairToolRuns, cleanScene, toolRunState, toolTarget, readResultContent } = createTsLoader()('src/renderer/src/messagePresentation.ts')

test('public introductions survive round completion and commands without duplicating an answer', () => {
  const { replyActivity } = createTsLoader()('src/renderer/src/messagePresentation.ts')
  const model = preview => ({ toolName: 'project_model_round', input: { preview } })
  const command = note => ({ toolName: 'run_project_command', input: { note } })
  const intro = '我将按照要求制作页面。'
  const round = model('<think>private</think>' + intro + '<tool_call>private')
  const message = { isStreaming: true, toolCalls: [round], toolResults: [] }
  const render = (answer = '') => replyActivity(message, answer)
  assert.equal(render().draft, intro)
  message.toolResults.push({ toolName: round.toolName, result: '{}' })
  assert.equal(render().draft, intro)
  message.toolCalls.push(command('我将按照要求'), command('接下来检查布局。'), command('接下来检查布局。'))
  assert.equal(render().draft, '')
  assert.equal(render().items.filter(item => item.run).length, 3)
  const notes = answer => Array.from(render(answer).items, item => item.note).filter(Boolean)
  assert.deepEqual(notes(), [intro, '接下来检查布局。'])
  message.toolCalls.push(model('页面已生成'))
  assert.equal(render().draft, '页面已生成')
  message.isStreaming = false
  assert.deepEqual(notes('页面已生成。'), [intro, '接下来检查布局。'])
  assert.deepEqual(notes(''), [intro, '接下来检查布局。', '页面已生成'])
  assert.doesNotMatch(JSON.stringify(render().items), /private/)
})

test('a longer command note completes a partial preview and a different note preserves both', () => {
  const { replyActivity } = createTsLoader()('src/renderer/src/messagePresentation.ts')
  const model = { toolName: 'project_model_round', input: { preview: '我会先检查' } }
  const notes = note => Array.from(replyActivity({ toolCalls: [model,
    { toolName: 'run_project_command', input: { note } }] }, '').items, item => item.note).filter(Boolean)
  assert.deepEqual(notes('我会先检查目录。'), ['我会先检查目录。'])
  assert.deepEqual(notes('读取入口文件。'), ['我会先检查', '读取入口文件。'])
})

test('tool records contain one entry per actual call and pair results by name', () => {
  const calls = [
    { toolName: 'read_file', input: { filePath: 'first.ts' } },
    { toolName: 'write_file', input: { filePath: 'next.ts' } },
    { toolName: 'read_file', input: { filePath: 'last.ts' } },
  ]
  const results = [
    { toolName: 'write_file', result: 'written' },
    { toolName: 'read_file', result: 'first content' },
    { toolName: 'read_file', result: 'last content' },
  ]
  const runs = pairToolRuns(calls, results)
  assert.equal(runs.length, 3)
  assert.deepEqual(Array.from(runs, run => run.result), ['first content', 'written', 'last content'])
  assert.equal(results.length, 3)
})

test('a missing tool result does not borrow a different tool output', () => {
  const runs = pairToolRuns([
    { toolName: 'read_file', input: {} },
    { toolName: 'write_file', input: {} },
  ], [{ toolName: 'write_file', result: 'failed: denied' }])
  assert.equal(runs[0].result, undefined)
  assert.equal(runs[1].result, 'failed: denied')
})

test('diagnostic timings are separated from scene names including historical labels', () => {
  assert.equal(cleanScene('Agent/工具 · 路由 3 ms · 首字 8786 ms'), 'Agent/工具')
  assert.equal(cleanScene('知识库增强'), '知识库增强')
})

test('compact tool states distinguish failures, cancellation and missing results from returned content', () => {
  assert.equal(toolRunState('读取文件失败: ENOENT', false), 'failed')
  assert.equal(toolRunState('工具执行失败：未授权', false), 'failed')
  assert.equal(toolRunState('已取消写入文件', false), 'cancelled')
  assert.equal(toolRunState(undefined, true), 'pending')
  assert.equal(toolRunState(undefined, false), 'missing')
  assert.equal(toolRunState('文件读取成功：\n这是失败示例：error: timeout', false), 'returned')
  assert.equal(toolRunState('在项目中未找到匹配内容。', false), 'returned')
})

test('compact summaries show paths and search terms without exposing file bodies', () => {
  assert.equal(toolTarget({ filePath: 'src/input.tsx', content: 'very long source' }), 'src/input.tsx')
  assert.equal(toolTarget({ dirPath: '.', keyword: 'defaultWindow' }), 'defaultWindow · .')
  assert.equal(toolTarget({ content: 'very long source' }), '')
  assert.equal(toolTarget(null), '')
})

test('read previews preserve source text and unwrap both real and historical result punctuation', () => {
  const source = '  ipcLog: (message: string) => void;\n  on: (channel: string) => void;\nconst example = `\n```\n`;'
  for (const header of ['文件读取成功（5 行）：', '文件读取成功(5 行):']) {
    assert.equal(readResultContent(`${header}\n\`\`\`\n${source}\n\`\`\``), source)
  }
  assert.equal(readResultContent('JSON 读取成功：\n```json\n{ "a": 1 }\n```'), '{ "a": 1 }')
  assert.equal(readResultContent('读取文件失败: ENOENT'), '读取文件失败: ENOENT')
  assert.equal(readResultContent('key: value\nother: value'), 'key: value\nother: value')
})

test('timeline previews handle Markdown, attachment-only prompts and unfinished replies', () => {
  const { timelineSummary } = createTsLoader()('src/renderer/src/messagePresentation.ts')
  assert.equal(timelineSummary({ content: '## **测试** `demo`' }), '测试 demo')
  assert.equal(timelineSummary({ content: '', attachments: [{}] }), '图片 × 1')
  assert.equal(timelineSummary({ content: '', documentAttachments: [{ name: '方案.pdf' }] }), '方案.pdf')
  assert.equal(timelineSummary({ role: 'assistant', content: '<think>内部记录</think>结果' }), '结果')
  assert.equal(timelineSummary(), '等待回复…')
  assert.equal(timelineSummary({ content: '', isStreaming: true }), '正在回复…')
  assert.equal(timelineSummary({ content: '', isStopped: true }), '已停止')
})

test('bookmarks survive conversation serialization and old messages remain unmarked', () => {
  const { toStoredMessage } = createTsLoader()('src/renderer/src/types/conversation.ts')
  const question = { id: 'q', role: 'user', content: '测试' }
  const roundTrip = message => JSON.parse(JSON.stringify(toStoredMessage(message)))
  assert.deepEqual(roundTrip(question), question)
  assert.equal(roundTrip({ ...question, bookmarked: true }).bookmarked, true)
  assert.equal(roundTrip({ ...question, bookmarked: false }).bookmarked, false)
})

test('reply timing uses recorded totals, never first-token latency or an unfinished task', () => {
  const modelInfo = { diagnostics: { totalMs: 2500 } }
  assert.equal(replyDuration({ durationMs: 0, modelInfo }), 0)
  assert.equal(replyDuration({ durationMs: NaN, modelInfo }), 2500)
  assert.equal(replyDuration({ durationMs: -1, firstTokenMs: 600 }), undefined)
  assert.equal(replyDuration({ task: { attempts: [{ startedAt: 10 }] } }), undefined)
  assert.equal(replyDuration({ task: { attempts: [{ startedAt: 10 }, { startedAt: 20, endedAt: 7020 }] } }), 7000)
  assert.equal(elapsedLabel(500), '不到 1 秒')
  assert.equal(elapsedLabel(36500), '36秒')
  assert.equal(elapsedLabel(65000), '1分钟 5秒')
})

test('history keeps only public answer versions, excludes them from inference and protects tool runs', () => {
  const api = createTsLoader()('src/renderer/src/types/conversation.ts')
  const reply = {id:'reply',role:'assistant',content:'<think>private</think>answer',toolCalls:[{toolName:'write_file'}]}
  const versions = api.previousVersions('prompt',reply)
  assert.equal(versions[0].content,'answer')
  assert.doesNotMatch(JSON.stringify(versions),/private|write_file/)
  assert.equal(api.previousVersions('prompt',{...reply,versions,isError:true}),versions)
  assert.equal(api.toStoredMessage({...reply,versions}).versions,versions)
  assert.equal(api.modelHistory([{...reply,versions}])[0].versions,undefined)
  assert.ok(api.hasRecordedActions(reply))
  assert.ok(api.interruptedReplyContext(reply,api.hasRecordedActions(reply)))
  assert.equal(api.hasRecordedActions({toolCalls:[{toolName:'project_model_round'}]}),false)
})

test('release documents only after completion of the same unpinned draft', () => {
  const {shouldReleaseDocuments} = createTsLoader()('src/renderer/src/types/conversation.ts')
  const files = [{id:'one'}]
  assert.ok(shouldReleaseDocuments('done',undefined,false,files,files))
  for(const args of [['aborted'],['failed'],['done','resume'],['done',undefined,true]]) {
    assert.equal(shouldReleaseDocuments(args[0],args[1],args[2],files,files),false)
  }
  assert.equal(shouldReleaseDocuments('done',undefined,false,files,[...files]),false)
})

test('aborted turn cannot publish late tokens, tools or done into replacement or parallel conversations',()=>{
  const {bindChatEvents}=createTsLoader()('src/main/runtime/chatEvents.ts')
  const events=[],target={send:(channel,data)=>events.push([channel,data.conversationId]),isDestroyed:()=>false}
  const requests=new Map()
  const start=id=>{
    const controller=new AbortController()
    requests.set(id,{controller})
    return bindChatEvents(requests,id,controller,target)
  }
  const old=start('a'),b=start('b')
  old('token',{})
  const next=start('a')
  for(const channel of ['token','tool','done','error']) old(channel,{})
  b('token',{conversationId:'a'})
  next('done',{})
  requests.delete('b')
  b('done',{})
  assert.deepEqual(events,[['token','a'],['token','b'],['done','a']])
})

test('model history keeps sent requests after stop, excluding incomplete replies and pending turns',()=>{
  const {modelHistory}=createTsLoader()('src/renderer/src/types/conversation.ts')
  const history=[
    {role:'user',content:'A',versions:[{content:'old'}]}, {role:'assistant',content:'B'},
    {role:'user',content:'cancelled'}, {role:'assistant',content:'partial',isStopped:true},
    {role:'user',content:'蓝色海豚'}, {role:'assistant',content:'',isStopped:true},
    {role:'user',content:'pending'}, {role:'assistant',content:'...',isStreaming:true},
    {role:'user',content:'file',ragContextId:'pin'}, {role:'assistant',content:'result',ragContextId:'pin'}
  ]
  assert.deepEqual(Array.from(modelHistory(history),m=>m.content),['A','B','cancelled','蓝色海豚'])
  assert.deepEqual(Array.from(modelHistory(history,'pin'),m=>m.content),['file','result'])
})

test('version snapshots retain their own public context without tool inputs or excerpts', () => {
  const { previousVersions } = createTsLoader()('src/renderer/src/types/conversation.ts')
  const context = { traceId:'trace', historyCount:4, attachments:['note.txt'], knowledge:['KB'] }
  const [version] = previousVersions('question', { role:'assistant', content:'answer',
    modelInfo: { context, model:'demo', skill:'review', diagnostics:{toolCount:2}, evidence:{content:'secret'} },
    toolCalls:[{input:'secret'}] })
  assert.equal(version.context.historyCount, 4)
  assert.equal(version.toolCount, 2)
  assert.equal(version.skill, 'review')
  assert.doesNotMatch(JSON.stringify(version), /secret/)
})

test('structured replies only accept bounded data for known display components', () => {
  const { parseMessageBlock } = createTsLoader()('src/shared/messageBlocks.ts')
  const chart = { type:'chart', kind:'line', title:'变化', points:[['一期',-2],['二期',0]] }
  const parse = value => parseMessageBlock(JSON.stringify(value))
  assert.equal(parse(chart).points[0][1], -2)
  assert.equal(parse({ ...chart, script:'run()' }), null)
  assert.equal(parse({ ...chart, points:Array(61).fill(['a',1]) }), null)
  assert.equal(parse({ ...chart, type:'iframe' }), null)
  assert.equal(parse({ type:'table', title:'比较', columns:['名称'], rows:[[1,2]] }), null)
  assert.equal(parse({ type:'form', title:'输入', fields:[{ type:'password', label:'密码' }] }), null)
  assert.equal(parse({ type:'choices', title:'选择', options:['A','A'] }), null)
  assert.equal(parseMessageBlock('{"type":"chart"'), null)
  assert.equal(parseMessageBlock(' '.repeat(64001)), null)
})

test('OpenUI examples parse with the official library for large and compact models', async () => {
  const { openUIPrompt } = createTsLoader()('src/main/prompts/agentPrompts.ts')
  const { openuiLibrary, openuiPromptOptions } = await import('@openuidev/react-ui')
  const official = openuiLibrary.prompt(openuiPromptOptions)
  const built = createTsLoader({}, { __OPENUI_PROMPT__: official })('src/main/prompts/agentPrompts.ts')
  assert.ok(built.openUIPrompt('帮我生成包含销售趋势的交互式仪表盘', 'gpt-5').startsWith(official))
  assert.equal(built.openUIPrompt('普通聊天', 'gpt-5'), '')
  for (const request of ['明天北京天气怎么样', '商品对比', '联网搜索最新资讯','核心指标','比较表格','折线图','仪表盘',
    '生成一个销售仪表盘','选择器和表单有什么区别','如何使用 OpenUI','OpenUI 有什么用途','OpenUI','Show me the OpenUI documentation','不要用 OpenUI 生成交互式表格',
    '请制作一个交互式图表的 HTML 文件','请生成交互式图表，只输出 Markdown','Can you explain interactive charts?']) {
    assert.equal(built.openUIPrompt(request, 'gpt-5'), '', request)
    assert.doesNotMatch(built.answerPrompt(request,'gpt-5'),/OpenUI|root =|SageWeather|SageSource/)
  }
  assert.match(built.answerPrompt('查询明天上海天气'),/最高温/)
  assert.match(built.answerPrompt('请画一张折线图'),/两列表格/)
  assert.equal(built.openUIPrompt('只输出 JSON 格式的天气预报'), '')
  const { createParser } = await import('@openuidev/react-lang')
  const parser = createParser(openuiLibrary.toJSONSchema())
  assert.equal(built.openUIPrompt('生成一个带有图表的 HTML 文件'), '')
  assert.equal(openUIPrompt('普通聊天'), '')
  assert.equal(openUIPrompt('只输出 JSON 格式的表格'), '')
  for (const request of ['交互表单', '请用 OpenUI 展示数据', '创建可排序表格', '请画交互式折线图', '生成交互式仪表盘','Show an interactive dashboard']) {
    for (const model of ['qwen:7b', 'gpt-5']) {
      const prompt = openUIPrompt(request, model)
      const match = /^root = Stack.*\ntitle = .*\nmain = .*/m.exec(prompt)
      const parsed = parser.parse(match[0])
      assert.ok(parsed.root)
      assert.deepEqual(parsed.meta.errors, [])
      assert.deepEqual(parsed.meta.unresolved, [])
      assert.equal(parsed.meta.incomplete, false)
      assert.equal(prompt.includes('简单组件'), model === 'qwen:7b')
    }
  }
})

test('OpenUI fields survive storage and never enter model history as unsubmitted data', () => {
  const { toStoredMessage, modelHistory, previousVersions } = createTsLoader()('src/renderer/src/types/conversation.ts')
  const message = { id: 'answer', role: 'assistant', content: 'root = Stack([])',
    openUIState: { 'block-0': { form: { name: { value: 'Draft only' } } } } }
  const stored = JSON.parse(JSON.stringify(toStoredMessage(message)))
  assert.deepEqual(stored.openUIState, message.openUIState)
  assert.equal(stored.answerView, undefined)
  const fresh = toStoredMessage({...message, answerView:'interactive'})
  assert.equal(fresh.answerView, 'interactive')
  assert.equal(previousVersions('prompt', fresh)[0].answerView, 'interactive')
  assert.equal(modelHistory([fresh])[0].answerView, undefined)
  assert.doesNotMatch(JSON.stringify(modelHistory([stored])), /Draft only/)
})

test('renderer reload releases only its own chat streams and keeps the workspace locked until file cleanup', () => {
  const { detachChatRuns, bindChatEvents } = createTsLoader()('src/main/runtime/chatEvents.ts')
  const owner = { isDestroyed: () => false, send: () => assert.fail('late token') }
  const chat = { controller: new AbortController(), webContents: owner, project: false }
  const project = { controller: new AbortController(), webContents: owner, project: true }
  const other = { controller: new AbortController(), webContents: {}, project: false }
  const runs = new Map([['chat', chat], ['project', project], ['other', other]])
  const send = bindChatEvents(runs, 'chat', chat.controller, owner)
  const dismissed = []
  detachChatRuns(runs, owner, id => dismissed.push(id))
  assert.deepEqual(dismissed, ['chat', 'project'])
  assert.equal(chat.controller.signal.aborted, true)
  assert.equal(project.controller.signal.aborted, true)
  assert.equal(other.controller.signal.aborted, false)
  assert.deepEqual([...runs.keys()], ['project', 'other'])
  runs.set('chat', { ...chat, controller: new AbortController() })
  send('chat:token', {})
})

test('stopped and truncated replies continue with visible text and tools disabled', () => {
  const { interruptedReplyContext } = createTsLoader()('src/renderer/src/types/conversation.ts')
  const { markTruncatedReply } = createTsLoader()('src/shared/assistantText.ts')
  for (const partial of [{ isStopped: true, content: '<think>secret</think>开头' }, { content: markTruncatedReply('开头') }]) {
    assert.deepEqual(JSON.parse(interruptedReplyContext(partial)), { reply: '开头', toolResults: [] })
  }
})

test('message creation time survives storage and legacy messages stay undated', () => {
  const { createMessage, toStoredMessage } = createTsLoader()('src/renderer/src/types/conversation.ts')
  const message = createMessage('user', 'hello')
  assert.ok(Number.isFinite(message.createdAt))
  assert.equal(JSON.parse(JSON.stringify(toStoredMessage(message))).createdAt, message.createdAt)
  assert.equal(toStoredMessage({ id: 'old', role: 'assistant', content: 'hello' }).createdAt, undefined)
})
