import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-command-tests-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const definitions = createTsLoader()('src/main/openaiCompatible.ts')
const windows = process.platform === 'win32'
const read = windows ? 'Get-Content -LiteralPath input.css -Encoding utf8' : 'cat input.css'
const block = (kind, content) => '\u0060\u0060\u0060' + kind + '\n' + content + '\n\u0060\u0060\u0060'
const terminal = command => block(windows ? 'powershell' : 'sh', command)
const edit = block('project-edit', JSON.stringify({ filePath: 'input.css', searchText: 'width: 50px', replaceText: 'width: 80px' }))

function environment(replies = []) {
  const dir = fs.mkdtempSync(path.join(root, 'case-'))
  const project = path.join(dir, 'project')
  fs.mkdirSync(project)
  const file = path.join(project, 'input.css')
  fs.writeFileSync(file, '.thumbnail { width: 50px; }\n')
  const events = [], requests = [], approvals = []
  const load = createTsLoader({
    electron: { app: { getPath: () => path.join(dir, 'data'), getAppPath: () => process.cwd(), isPackaged: true } },
    '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: args => handler(config.schema.parse(args)) }) },
    './trace': { createTraceId: () => 'test', recordTrace: () => {}, previewTraceValue: String },
    './openaiCompatible': { ...definitions, invokeOpenAICompatibleChat: async options => {
      requests.push(options)
      return { content: replies.shift() ?? '已检查。' }
    } },
  })
  load('src/main/runtime/projects.ts').openProject(project)
  const { withProjectRoot, currentProjectChanges } = load('src/main/runtime/projectContext.ts')
  const { chatWithProjectAgent, parseProjectCommand } = load('src/main/projectAgent.ts')
  const { runProjectCommand } = load('src/main/runtime/projectCommandRunner.ts')
  const confirm = async request => { approvals.push(request); return true }
  const execute = (command, extra = {}) => withProjectRoot(project, () => runProjectCommand(command, { confirm, ...extra }))
  const run = (extra = {}) => withProjectRoot(project, async () => {
    const answer = await chatWithProjectAgent({
      history: [], message: '图片改为80px', systemPrompt: '', provider: 'openai-compatible', model: 'mock', settings: {}, attachments: [],
      onToken: text => events.push(['token', text]), onToolCall: (name, input) => events.push(['call', name, input]),
      onToolResult: (name, result) => events.push(['result', name, JSON.parse(result)]), confirmTool: confirm, ...extra,
    })
    return { answer, changes: [...currentProjectChanges().values()] }
  })
  return { file, approvals, requests, events, load, execute, run, parseProjectCommand }
}

test('project mode sends real command results back and preserves the edit card', async () => {
  const env = environment([`先读取缩略图样式。\n${terminal(read)}`, edit, terminal(read), '已改为 80px 并回读确认。'])
  const { answer, changes } = await env.run()
  assert.match(answer, /80px/)
  assert.equal(changes[0].relativePath, 'input.css')
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
  const calls = env.events.filter(([kind]) => kind === 'call')
  const results = env.events.filter(([kind]) => kind === 'result')
  assert.equal(calls.length, 3)
  assert.ok(calls.every(([, name]) => name === 'run_project_command'))
  assert.equal(calls[0][2].note, '先读取缩略图样式。')
  assert.equal(calls[0][2].command, read)
  assert.ok(results.every(([, , result]) => result.status === 'completed' && result.durationMs >= 0))
  assert.match(results[2][2].output, /80px/)
  assert.ok(env.requests[1].messages.some(message => message.content.includes('width: 50px')))
  assert.equal(env.approvals.length, 2)
})

test('parser hides private reasoning and rejects incomplete or multiple commands and script blocks', () => {
  const { parseProjectCommand } = environment()
  const result = parseProjectCommand(`<think>${terminal('hidden')}</think>\n检查项目。\n${terminal(read)}`)
  assert.equal(result.command, read)
  assert.equal(result.note, '检查项目。')
  assert.equal(parseProjectCommand(terminal(read).slice(0, -3)), null)
  assert.equal(parseProjectCommand(block('javascript', 'console.log(1)')), null)
  assert.throws(() => parseProjectCommand(`${terminal(read)}\n${terminal(read)}`), /每轮只输出一个/)
})

test('runner captures UTF-8, exit code, approval denial and timeout', async () => {
  const env = environment()
  const denied = await env.execute(read, { confirm: async () => false })
  assert.equal(denied.status, 'cancelled')
  await assert.rejects(env.execute(read, { confirm: undefined }), /需要用户确认/)
  const output = await env.execute(windows ? "Write-Output '中文'; exit 7" : "printf '中文'; exit 7")
  assert.equal(output.status, 'failed')
  assert.match(output.output, /中文/)
  assert.match(output.error, /7/)
  const timed = await env.execute(windows ? 'Start-Sleep -Seconds 20' : 'sleep 20', { timeoutMs: 100 })
  assert.equal(timed.status, 'failed')
  assert.match(timed.error, /超时/)
})

test('project edits still honor readonly intent and directory boundaries', async () => {
  const readonly = environment([edit, '已检查。'])
  await readonly.run({ message: '解释现在的图片样式' })
  assert.match(readonly.events.find(([kind]) => kind === 'result')[2].error, /只读/)
  assert.match(fs.readFileSync(readonly.file, 'utf8'), /50px/)
  const outside = environment([edit.replace('input.css', '../outside.css')])
  await outside.run()
  assert.match(outside.events.find(([kind]) => kind === 'result')[2].error, /超出当前项目/)
})

test('project agent does not claim success after answer-only output for edit requests', async () => {
  const env = environment(['已修改完成。'])
  const { answer } = await env.run()
  assert.match(answer, /尚未产生项目文件改动/)
  assert.equal(env.events.length, 1)
})
