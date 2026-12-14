import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-script-tests-'))
let sequence = 0
after(() => { assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep)); fs.rmSync(root, { recursive: true, force: true }) })
const definitions = createTsLoader()('src/main/openaiCompatible.ts')
const code = source => ({ content: '\u0060\u0060\u0060javascript\n' + source + '\n\u0060\u0060\u0060', toolCalls: [] })
const editScript = `const fs = require('fs'); const content = fs.readFileSync('input.tsx','utf8'); fs.writeFileSync('input.tsx', content.replace('width: 800','width: 400')); console.log(fs.readFileSync('input.tsx','utf8'));`
function environment(respond = () => ({ content: '已检查。', toolCalls: [] }), overrides = {}) {
  const dir = path.join(root, String(sequence++)), project = path.join(dir, 'project')
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(project, 'input.tsx'), "import React from 'react';\nexport const input = <input style={{ width: 800 }} />;\n")
  fs.writeFileSync(path.join(project, 'AGENTS.md'), 'Read input.tsx before editing JSX styles.')
  const events = [], requests = [], approvals = []
  const load = createTsLoader({
    electron: { app: { getPath: () => path.join(dir, 'data'), getAppPath: () => process.cwd(), isPackaged: true }, shell: { trashItem: async file => fs.unlinkSync(file) } },
    '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: args => handler(config.schema.parse(args)) }) },
    './trace': { createTraceId: () => 'test', recordTrace: () => {}, previewTraceValue: value => String(value) },
    './openaiCompatible': { ...definitions, invokeOpenAICompatibleChat: async options => { requests.push(options); return respond(options) } },
    ...overrides,
  })
  load('src/main/runtime/projects.ts').openProject(project)
  const context = load('src/main/runtime/projectContext.ts'), agent = load('src/main/projectAgent.ts'), scripts = load('src/main/runtime/projectScriptRunner.ts')
  const options = { history: [], message: '将系统输入框宽度设置为400x', systemPrompt: '', provider: 'openai-compatible', model: 'mock', settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' }, attachments: [], onToken: text => events.push(['token', text]), onToolCall: (name, args) => events.push(['call', name, args]), onToolResult: (name, result) => events.push(['result', name, result]), confirmTool: async request => { approvals.push(request); return true } }
  const run = extra => context.withProjectRoot(project, () => agent.chatWithProjectAgent({ ...options, ...extra }))
  const execute = (script, extra = {}) => context.withProjectRoot(project, () => scripts.runProjectScript(script, { confirm: options.confirmTool, ...extra }))
  return { project, load, context, agent, options, scripts, events, requests, approvals, run, execute }
}

test('project conversations generate plain text scripts without function calling and apply real edits', async () => {
  let round = 0
  const env = environment(options => {
    assert.equal(options.tools, undefined)
    assert.equal(options.preserveMessages, true)
    assert.equal(options.messages.some(message => message.role === 'tool'), false)
    return round++ === 0 ? code(editScript) : { content: '已将输入框样式改为400px并回读。', toolCalls: [] }
  })
  assert.match(await env.run(), /已将输入框/)
  assert.match(fs.readFileSync(path.join(env.project, 'input.tsx'), 'utf8'), /width: 400/)
  assert.equal(env.events.filter(item => item[0] === 'call').every(item => item[1] === 'run_project_script'), true)
  assert.equal(env.approvals.length, 0)
  assert.equal(JSON.parse(env.events.find(item => item[0] === 'result')[2]).status, 'completed')
})

test('a fixed size request executes tagged search and edit scripts before showing a summary', async () => {
  const replies = [
    "<javascript>console.log(require('fs').readFileSync('chat.css','utf8'));</javascript>",
    "<javascript>const fs = require('fs'); const css = fs.readFileSync('chat.css', 'utf8'); fs.writeFileSync('chat.css', css.replaceAll('80px', '50px')); console.log(fs.readFileSync('chat.css', 'utf8'));</javascript>",
    '已把图片缩略图改为 50px。',
  ]
  const env = environment(() => ({ content: replies.shift(), toolCalls: [] }))
  const cssPath = path.join(env.project, 'chat.css')
  fs.writeFileSync(cssPath, '.thumbnail { width: 80px; height: 80px; }\n')

  assert.equal(await env.run({ message: '图片默认大小一致，固定50px' }), '已把图片缩略图改为 50px。')
  assert.equal(fs.readFileSync(cssPath, 'utf8'), '.thumbnail { width: 50px; height: 50px; }\n')
  assert.deepEqual(env.events.map(event => event[0]), ['call', 'result', 'call', 'result', 'token'])
  assert.match(env.requests[1].messages.find(item => item.content?.includes('系统实际执行结果')).content, /width: 80px/)
})

test('an unclosed tagged script is retried without being shown or executed', async () => {
  const replies = ['<javascript>console.log(1)', code('console.log("read")').content, '已读取。']
  const env = environment(() => ({ content: replies.shift(), toolCalls: [] }))

  assert.equal(await env.run({ message: '请解释项目文件。' }), '已读取。')
  assert.deepEqual(env.events.map(event => event[0]), ['call', 'result', 'token'])
  assert.equal(env.events[0][2].script, 'console.log("read")')
})

test('script runner preserves code validation, file changes and project boundaries', async () => {
  const env = environment()
  const before = fs.readFileSync(path.join(env.project, 'input.tsx'), 'utf8')
  const invalid = await env.execute(`const fs=require('fs'); fs.writeFileSync('input.tsx',fs.readFileSync('input.tsx','utf8').replace('import React', 'import React width="400px"'));`)
  assert.equal(invalid.status, 'failed'); assert.match(invalid.error, /语法校验失败/)
  assert.equal(fs.readFileSync(path.join(env.project, 'input.tsx'), 'utf8'), before)
  const outside = await env.execute(`require('fs').writeFileSync('../outside.ts','bad')`)
  assert.equal(outside.status, 'failed'); assert.match(outside.error, /超出当前项目/)
  assert.equal(fs.existsSync(path.join(env.project, '../outside.ts')), false)
  await env.context.withProjectRoot(env.project, async () => {
    const result = await env.scripts.runProjectScript(editScript, { confirm: env.options.confirmTool })
    assert.equal(result.status, 'completed')
    assert.equal(env.context.currentProjectChanges().size, 1)
  })
  assert.equal(fs.existsSync(path.join(env.project, '../data/ai-agent/file-revisions')), false)
})

test('trusted projects execute repeated scripts without a confirmation callback', async () => {
  const env = environment()
  assert.equal((await env.execute('console.log("read")', { confirm: undefined })).status, 'completed')
  assert.equal((await env.execute(editScript, { confirm: async () => { throw new Error('unexpected confirmation') } })).status, 'completed')
  assert.equal(env.approvals.length, 0)
  assert.match(fs.readFileSync(path.join(env.project, 'input.tsx'), 'utf8'), /width: 400/)
})

test('approval modes control script approval and persist across reloads', async () => {
  const env = environment(), modes = env.load('src/main/runtime/approvalMode.ts')
  assert.equal(modes.getApprovalMode(), 'auto')
  modes.setApprovalMode('ask')
  assert.equal((await env.execute(editScript, { confirm: async () => false })).status, 'cancelled')
  assert.match(fs.readFileSync(path.join(env.project, 'input.tsx'), 'utf8'), /width: 800/)
  modes.setApprovalMode('full')
  assert.equal((await env.execute(editScript, { confirm: undefined })).status, 'completed')
  const reload = createTsLoader({ electron: { app: { getPath: () => path.join(env.project, '..', 'data') } } })
  assert.equal(reload('src/main/runtime/approvalMode.ts').getApprovalMode(), 'full')
  assert.throws(() => modes.setApprovalMode('invalid'), /无效/)
})

test('cancelling approval, read-only requests and timeouts do not permit writes', async () => {
  const env = environment(), file = path.join(env.project, 'input.tsx')
  const access = env.load('src/main/runtime/workspaces.ts')
  const grant = access.listWorkspaces().find(item => item.root === env.project)
  access.updateWorkspace(grant.id, { allowWrite: false, allowDelete: false })
  assert.equal((await env.execute(editScript, { confirm: async () => false })).status, 'cancelled')
  await assert.rejects(env.execute(editScript, { confirm: undefined }), /需要预览确认/)
  access.updateWorkspace(grant.id, { allowWrite: true, allowDelete: false })
  const readOnly = await env.execute(editScript, { readOnly: true })
  assert.equal(readOnly.status, 'failed'); assert.match(readOnly.error, /只读分析/)
  const timedOut = await env.execute('while(true) {}', { timeoutMs: 100 })
  assert.equal(timedOut.status, 'failed'); assert.match(timedOut.error, /超时/)
  assert.match(fs.readFileSync(file, 'utf8'), /width: 800/)
})

test('native filesystem and external commands are not exposed by the script facade', async () => {
  const env = environment()
  const result = await env.execute(`require('node:child_process').execSync('echo unsafe')`)
  assert.equal(result.status, 'failed'); assert.match(result.error, /不支持模块/)
  const raw = await env.execute(`globalThis.process.getBuiltinModule('fs').writeFileSync('bypass.txt','bad')`)
  assert.equal(raw.status, 'failed'); assert.match(raw.error, /restricted|denied|permission/i)
  assert.equal(fs.existsSync(path.join(env.project, 'bypass.txt')), false)
})

test('promises, imports, directory entries and Unicode output work in real Node processes', async () => {
  const env = environment()
  const result = await env.execute(`import fs from 'node:fs'; const entries=fs.readdirSync('.',{withFileTypes:true}); console.log(entries.filter(x=>x.isFile()).map(x=>x.name)); const text=await fs.promises.readFile('input.tsx','utf8'); await fs.promises.writeFile('new.ts','export const 标题 = "中文";\\n'); console.log('中文',text.includes('800'));`)
  assert.equal(result.status, 'completed', result.error); assert.match(result.output, /中文 true/)
  assert.match(fs.readFileSync(path.join(env.project, 'new.ts'), 'utf8'), /标题 = "中文"/)
})

test('identical failed scripts stop, and answer-only output cannot claim completed changes', async () => {
  const env = environment(() => code(`require('fs').readFileSync('missing.ts','utf8')`))
  assert.match(await env.run(), /重复生成相同的失败脚本/)
  assert.equal(env.approvals.length, 0)
  const noEdit = environment(() => ({ content: '已修改完成。', toolCalls: [] }))
  assert.match(await noEdit.run(), /尚未产生项目文件改动/)
  assert.equal(noEdit.requests.length, 3)
})

test('script extraction ignores hidden reasoning and incomplete output', () => {
  const { extractProjectScript } = createTsLoader({ electron: { app: { getPath: () => root } } })('src/main/projectAgent.ts')
  assert.equal(extractProjectScript('<think>\u0060\u0060\u0060js\nunsafe()\n\u0060\u0060\u0060</think>\n\u0060\u0060\u0060javascript\nconsole.log(1)\n\u0060\u0060\u0060'), 'console.log(1)')
  assert.equal(extractProjectScript('\u0060\u0060\u0060javascript\nconsole.log(1)'), null)
  assert.throws(() => extractProjectScript(code('a()').content+'\n'+code('b()').content), /每轮只输出一个/)
})

test('binary input is refused and verbose script output is bounded', async () => {
  const env = environment()
  fs.writeFileSync(path.join(env.project, 'invalid.bin'), Buffer.from([0xc3, 0x28]))
  const invalid = await env.execute(`require('fs').readFileSync('invalid.bin','utf8')`)
  assert.equal(invalid.status, 'failed'); assert.match(invalid.error, /UTF-8/)
  const verbose = await env.execute(`console.log('x'.repeat(70000))`)
  assert.equal(verbose.status, 'completed'); assert.match(verbose.output, /已截断/)
  assert.ok(verbose.output.length < 66000)
})

test('directory-only tasks can complete and inspected no-op requests remain explicit', async () => {
  let round = 0
  const env = environment(() => round++ === 0 ? code(`require('fs').mkdirSync('created',{recursive:true}); console.log('目录已创建');`) : { content: '目录已创建。', toolCalls: [] })
  assert.match(await env.run({ message: '创建一个目录 created' }), /目录已创建/)
  assert.equal(fs.statSync(path.join(env.project, 'created')).isDirectory(), true)
  let read = 0
  const noop = environment(() => read++ === 0 ? code(`console.log(require('fs').readFileSync('input.tsx','utf8'))`) : { content: '无需修改，当前配置已符合要求。', toolCalls: [] })
  assert.match(await noop.run(), /^本轮未修改项目文件/)
})

test('agent permission gates still apply before launching a script process', async () => {
  const env = environment()
  const permissions = env.load('src/main/runtime/toolPermissions.ts')
  await permissions.withToolPermissions({ enabledToolNames: [], allowNetwork: false, allowWrite: true, allowDelete: true, requireConfirmationForRisky: true }, async () => {
    await assert.rejects(env.execute('console.log(1)'), /权限禁止调用工具/)
  })
  assert.equal(env.approvals.length, 0)
})

test('Ollama uses ordinary message invocation without binding tools', async () => {
  let round = 0
  class FakeOllama { async invoke() { return { content: round++ === 0 ? code(editScript).content : '已完成修改。' } } bindTools() { throw Error('Project scripts must not bind tools') } }
  const env = environment(() => { throw Error('Unexpected online call') }, { '@langchain/ollama': { ChatOllama: FakeOllama } })
  assert.match(await env.run({ provider: 'ollama' }), /已完成/)
})

test('agent entry point routes project tasks into script execution', async () => {
  let round = 0
  const env = environment(() => round++ === 0 ? code(editScript) : { content: '已完成。', toolCalls: [] })
  const { chatWithAgent } = env.load('src/main/agent.ts')
  const result = await env.context.withProjectRoot(env.project, () => chatWithAgent([], env.options.message, env.options.onToken, env.options.onToolCall, env.options.onToolResult, undefined, undefined, env.options.confirmTool, { provider: 'openai-compatible', model: 'mock' }))
  assert.match(result, /已完成/)
  assert.equal(env.events.some(item => item[0] === 'call' && item[1] !== 'run_project_script'), false)
})
