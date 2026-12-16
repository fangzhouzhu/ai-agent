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
const part = (index, content, final = false, filePath = 'index.html') => block('project-write-part', JSON.stringify({ filePath, index, content, final }))

function environment(replies = [], overrides = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'case-'))
  const project = path.join(dir, 'project')
  fs.mkdirSync(project)
  const file = path.join(project, 'input.css')
  fs.writeFileSync(file, '.thumbnail { width: 50px; }\n')
  const events = [], modelEvents = [], requests = [], approvals = []
  const load = createTsLoader({
    electron: { app: { getPath: () => path.join(dir, 'data'), getAppPath: () => process.cwd(), isPackaged: true } },
    '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: args => handler(config.schema.parse(args)) }) },
    './trace': { createTraceId: () => 'test', recordTrace: () => {}, previewTraceValue: String },
    './openaiCompatible': { ...definitions, invokeOpenAICompatibleChat: async options => {
      requests.push({ ...options, messages: options.messages.slice() })
      const reply = replies.shift() ?? '已检查。'
      return typeof reply === 'function' ? reply(options) : typeof reply === 'string' ? { content: reply } : reply
    } },
    ...overrides,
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
      onToken: text => events.push(['token', text]),
      onToolCall: (name, input) => (name === 'project_model_round' ? modelEvents : events).push(['call', name, input]),
      onToolResult: (name, result) => (name === 'project_model_round' ? modelEvents : events).push(['result', name, JSON.parse(result)]),
      confirmTool: confirm, ...extra,
    })
    return { answer, changes: [...currentProjectChanges().values()] }
  })
  return { project, file, approvals, requests, events, modelEvents, load, execute, run, parseProjectCommand }
}

const pageRequest = '创建一个html，使用three.js 模拟一个海底的环境'
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

test('native project tools execute ordered operations and send matched results back', async () => {
  const env = environment([
    { content: '读取相关样式。', toolCalls: [call('a', 'read_file', { filePath: 'input.css' })] },
    { content: '', toolCalls: [
      call('b', 'replace_in_file', { filePath: 'input.css', searchText: '50px', replaceText: '80px' }),
      call('c', 'write_file', { filePath: 'src/notes.md', content: '已更新样式' }),
    ] },
    '已修改样式和文档。',
  ])
  const { changes } = await env.run({ message: '修改样式并创建文档' })
  assert.equal(changes.length, 2)
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
  assert.equal(fs.readFileSync(path.join(env.project, 'src/notes.md'), 'utf8'), '已更新样式')
  const history = env.requests.at(-1).messages
  definitions.assertCompatibleToolHistory(history)
  assert.deepEqual(Array.from(history.filter(m => m.role === 'tool'), m => m.tool_call_id), ['a', 'b', 'c'])
  assert.ok(env.requests[0].tools.some(t => t.function.name === 'run_project_command'))
  assert.equal(env.events.filter(([kind]) => kind === 'call').length, 4)
})

test('a visual follow-up can read separate parts of a long page and edit the middle', async () => {
  const filePath = 'underwater.html'
  const readRange = (offset, limit) => call('read-' + offset, 'read_file', { filePath, offset, limit })
  const env = environment([
    { content: '', toolCalls: [readRange(1, 400), readRange(401, 400)] },
    { content: '', toolCalls: [readRange(234, 62), readRange(624, 45)] },
    { content: '', toolCalls: [readRange(414, 10)] },
    { content: '', toolCalls: [call('edit', 'replace_in_file', { filePath, searchText: 'line 414:', replaceText: 'sea grass:' })] },
    '已丰富海草细节。',
  ])
  const file = path.join(env.project, filePath)
  fs.writeFileSync(file, Array.from({ length: 773 }, (_, i) => 'line ' + (i + 1) + ': ' + 'x'.repeat(35)).join('\n'))
  const message = '我希望细节更丰富一些'
  const history = [{ role: 'user', content: '创建一个海底页面' }, { role: 'assistant', content: '已写入 underwater.html。' }]
  const { changes } = await env.run({ message, history })
  const { isProjectEditRequest } = env.load('src/main/projectAgent.ts')
  assert.ok(isProjectEditRequest('继续', [...history, { role: 'user', content: message }]))
  for (const question of ['只读分析，细节更丰富一些', '怎么让细节更丰富一些', '我希望细节更丰富一些，但不要修改']) {
    assert.equal(isProjectEditRequest(question, history), false)
  }
  assert.ok(env.requests[0].tools.some(tool => tool.function.name === 'replace_in_file'))
  assert.ok(env.requests[0].tools.find(tool => tool.function.name === 'read_file').function.parameters.properties.offset)
  const messages = env.requests[3].messages
  definitions.assertCompatibleToolHistory(messages)
  const outputs = messages.filter(m => m.role === 'tool').map(m => m.content)
  assert.match(outputs[0], /下一段 offset=/)
  assert.ok(outputs.every(output => !output.includes('中段省略')))
  for (const [i, line] of [1, 401, 234, 624, 414].entries()) assert.ok(outputs[i].includes('line ' + line + ':'))
  assert.equal(changes.length, 1)
  assert.match(fs.readFileSync(file, 'utf8'), /sea grass:/)
})

test('repeated reads across model rounds do not block later project edits', async () => {
  const fileArgs = { filePath: 'input.css' }
  const env = environment([
    { content: '读取文件。', toolCalls: [call('read-1', 'read_file', fileArgs)] },
    { content: '重新读取当前文件。', toolCalls: [call('read-2', 'read_file', fileArgs)] },
    { content: '再确认一次文件内容。', toolCalls: [call('read-3', 'read_file', fileArgs)] },
    { content: '调整样式。', toolCalls: [call('edit', 'replace_in_file', { filePath: 'input.css', searchText: 'width: 50px', replaceText: 'width: 80px' })] },
    '已完成样式调整。',
  ])
  const { answer, changes } = await env.run({ message: '请将样式调整为80px' })
  assert.match(answer, /已完成样式调整/)
  assert.ok(!env.requests[3].tools.some(tool => tool.function.name === 'read_file'))
  assert.ok(env.requests[4].tools.some(tool => tool.function.name === 'read_file'))
  assert.equal(changes.length, 1)
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
  const reads = env.events.filter(([kind, , input]) => kind === 'call' && input.operation === 'read_file')
  const edits = env.events.filter(([kind, , input]) => kind === 'call' && input.operation === 'replace_in_file')
  const results = env.events.filter(([kind, name]) => kind === 'result' && name === 'run_project_command')
  assert.equal(reads.length, 3)
  assert.equal(edits.length, 1)
  assert.equal(results.length, 5)
  assert.ok(results.every(([, , result]) => result.status === 'completed'))
})

test('project edit follow-ups can update an existing file after a prior read-only reply', async () => {
  const history = [{ role: 'user', content: '直接写入' }, { role: 'assistant', content: '环境是只读的' }]
  const env = environment([
    { content: '', toolCalls: [call('a', 'replace_in_file', { filePath: 'input.css', searchText: '50px', replaceText: '80px' })] },
    '无法直接写入',
  ])
  const { isProjectEditRequest } = env.load('src/main/projectAgent.ts')
  for (const text of ['做的好丑啊，能好看一点吗', '直接写入', '保存到文件']) assert.equal(isProjectEditRequest(text), true)
  for (const text of ['不要直接写入', '仅分析，别改', '为啥无法写入', 'do not overwrite']) assert.equal(isProjectEditRequest(text, history), false)
  assert.equal(isProjectEditRequest('重试', [...history, { role: 'user', content: '只读分析' }]), false)
  const { answer, changes } = await env.run({ message: '有啊，咋没有', history })
  assert.ok(env.requests[0].tools.some(t => t.function.name === 'write_file'))
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
  assert.equal(changes.length, 1)
  assert.match(answer, /^本轮已记录文件改动：input.css/)
})

test('direct write still requires a writable project, even with full approval', async () => {
  const env = environment([edit])
  env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  const workspaces = env.load('src/main/runtime/workspaces.ts')
  const grant = workspaces.listWorkspaces().find(item => !item.builtin)
  workspaces.updateWorkspace(grant.id, { allowWrite: false, allowDelete: false })
  const { answer } = await env.run({ message: '直接写入' })
  assert.match(answer, /未授权写入/)
  assert.equal(env.requests.length, 0)
  assert.match(fs.readFileSync(env.file, 'utf8'), /50px/)
})

test('native read-only turns reject unexpected mutations and preserve code examples', async () => {
  const env = environment([{ content: '', toolCalls: [call('a', 'write_file', { filePath: 'new.txt', content: 'bad' })] }, block('css', 'input {}')])
  const { answer } = await env.run({ message: '解释项目中的样式' })
  assert.match(answer, /input \{\}/)
  assert.ok(!env.requests[0].tools.some(t => ['write_file', 'run_project_command'].includes(t.function.name)))
  assert.equal(fs.existsSync(path.join(env.project, 'new.txt')), false)
})

test('unsupported tool API switches to text without repeating any mutation', async () => {
  const env = environment([() => { throw new Error('tools not supported') }, edit, '已完成。'])
  const { changes } = await env.run()
  assert.equal(changes.length, 1)
  assert.equal(env.requests[1].tools, undefined)
  assert.equal(env.events.filter(([kind]) => kind === 'call').length, 2)
})

test('truncated native writes never execute the incomplete tool batch', async () => {
  const env = environment([{
    content: '', finishReason: 'length', toolCalls: [
      call('a', 'write_file', { filePath: 'unexpected.txt', content: 'not yet' }),
      { id: 'b', type: 'function', function: { name: 'write_file', arguments: '{"filePath":"broken.txt","content":"missing' } },
    ],
  }, part(1, 'ok', true, 'result.txt'), '已完成。'])
  const { changes } = await env.run({ message: '创建 result.txt' })
  assert.equal(changes.length, 1)
  assert.equal(changes[0].relativePath, 'result.txt')
  assert.equal(fs.existsSync(path.join(env.project, 'unexpected.txt')), false)
})

test('truncated native edits retry with the existing read result and apply only the complete replacement', async () => {
  for (const toolCalls of [[], [call('clipped', 'replace_in_file', { filePath: 'input.css', searchText: '50px', replaceText: '999px' })]]) {
    const env = environment([
      { content: '', toolCalls: [call('read', 'read_file', { filePath: 'input.css' })] },
      { content: '', finishReason: 'length', toolCalls },
      { content: '', toolCalls: [call('edit', 'replace_in_file', { filePath: 'input.css', searchText: '50px', replaceText: '80px' })] },
      '已完成。',
    ])
    const { changes } = await env.run()
    const retry = env.requests[2]
    definitions.assertCompatibleToolHistory(retry.messages)
    assert.ok(retry.tools.some(tool => tool.function.name === 'replace_in_file'))
    assert.match(retry.messages.at(-1).content, /沿用已有读取结果/)
    assert.match(retry.messages.find(message => message.tool_call_id === 'read').content, /50px/)
    assert.deepEqual(env.events.filter(([kind]) => kind === 'call').map(event => event[2].operation), ['read_file', 'replace_in_file', 'verify_changes'])
    assert.equal(changes.length, 1)
    assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
  }
})

test('DeepSeek text tool markup is executed through normal approval and records real validation output', async () => {
  const tag = '｜｜DSML｜｜'
  const markup = `<${tag}calls><${tag}invoke name="run_project_command"><${tag}parameter name="command" string="true">${read}</${tag}parameter><${tag}parameter name="purpose" string="true">verify</${tag}parameter></${tag}invoke></${tag}calls>`
  const rewritten = '/* 缩略图 */\n.thumbnail { width: 80px; }\n'
  const env = environment([
    { content: '先查看当前样式。', toolCalls: [call('r', 'read_file', { filePath: 'input.css' })] },
    { content: '', toolCalls: [call('w', 'rewrite_file', { filePath: 'input.css', content: rewritten })] },
    { content: '检查写入结果。\n' + markup, finishReason: 'stop' },
    '已修改并检查。',
  ])
  const { answer, changes } = await env.run()
  const calls = env.events.filter(([kind]) => kind === 'call')
  const results = env.events.filter(([kind]) => kind === 'result')
  assert.equal(answer, '已修改并检查。')
  assert.deepEqual(calls.map(event => event[2].operation), ['read_file', 'rewrite_file', 'verify_command', 'verify_changes'])
  assert.equal(calls[2][2].note, '检查写入结果。')
  assert.equal(env.approvals.length, 1)
  assert.match(results[2][2].output, /80px/)
  assert.match(results[3][2].output, /磁盘内容与变更记录一致/)
  definitions.assertCompatibleToolHistory(env.requests.at(-1).messages)
  assert.ok(!env.requests.at(-1).messages.some(message => String(message.content).includes('DSML')))
  assert.equal(fs.readFileSync(env.file, 'utf8'), rewritten)
  assert.equal(changes[0].removed, 1)
})

test('an incomplete text tool call triggers correction and never executes a shell command', async () => {
  const env = environment([
    { content: '', toolCalls: [call('edit', 'replace_in_file', { filePath: 'input.css', searchText: '50px', replaceText: '80px' })] },
    { content: '我会校验。\n<||DSML||function_calls><||DSML||invoke name="run_project_command">' },
    '已完成文件修改。',
  ])
  const { answer } = await env.run()
  assert.equal(answer, '已完成文件修改。')
  assert.match(env.requests[2].messages.at(-1).content, /重新调用/)
  assert.equal(env.approvals.length, 0)
})

test('tool syntax quoted inside Markdown remains text', async () => {
  const snippet = block('xml', '<||DSML||calls><||DSML||invoke name="read_file"></||DSML||invoke></||DSML||calls>')
  const env = environment([snippet])
  const { answer } = await env.run({ message: '解释工具协议' })
  assert.equal(answer, snippet)
  assert.equal(env.events.filter(([kind]) => kind === 'call').length, 0)
})

test('the automatic readback reports a file changed before the turn finished', async () => {
  const env = environment([edit, () => {
    fs.writeFileSync(env.file, '后续改动')
    return { content: '已完成修改。' }
  }])
  const { answer } = await env.run()
  assert.match(answer, /文件回读检查失败/)
  assert.equal(env.events.findLast(([kind]) => kind === 'result')[2].status, 'failed')
  assert.equal(fs.readFileSync(env.file, 'utf8'), '后续改动')
})

test('declined terminal calls stop the remainder of a native batch', async () => {
  const env = environment([{ content: '', toolCalls: [
    call('a', 'run_project_command', { command: read }),
    call('b', 'write_file', { filePath: 'later.txt', content: 'blocked' }),
  ] }])
  const { answer, changes } = await env.run({ confirmTool: async () => false })
  assert.match(answer, /取消/)
  assert.equal(changes.length, 0)
  assert.equal(env.requests.length, 1)
})

test('only supported official DeepSeek project models opt out of default thinking', async () => {
  const requests = []
  const load = createTsLoader({}, { fetch: async (_url, init) => {
    requests.push(JSON.parse(init.body))
    return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] })
  } })
  const { invokeOpenAICompatibleChat } = load('src/main/openaiCompatible.ts')
  for (const [host, model, project] of [
    ['api.deepseek.com', 'deepseek-v4-pro', true],
    ['api.deepseek.com', 'deepseek-v4-flash', true],
    ['api.deepseek.com', 'deepseek-flash', true],
    ['api.deepseek.com', 'deepseek-flash', false],
    ['mock.invalid', 'deepseek-flash', true],
    ['api.deepseek.com', 'deepseek-reasoner', true],
  ]) {
    await invokeOpenAICompatibleChat({
      settings: { baseUrl: 'https://' + host + '/v1', apiKey: 'test' }, model, messages: [{ role: 'user', content: '读取目录' }],
      tools: definitions.OPENAI_COMPATIBLE_TOOLS, onProjectProgress: project ? () => {} : undefined,
    })
  }
  assert.deepEqual(requests.map(request => request.thinking?.type), ['disabled', 'disabled', 'disabled', undefined, undefined, undefined])
})

test('streamed tool arguments are merged by index across interleaved fragments', async () => {
  const chunks = [
    { tool_calls: [{ index: 0, id: 'a', function: { name: 'read_file', arguments: '{"file' } }] },
    { tool_calls: [{ index: 1, id: 'b', function: { name: 'list_directory', arguments: '{"dirPath":"."}' } }] },
    { tool_calls: [{ index: 0, function: { arguments: 'Path":"input.css"}' } }] },
  ]
  const body = chunks.map((delta, index) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: index === 2 ? 'tool_calls' : null }] }) + '\n\n').join('')
  const load = createTsLoader({}, { TextDecoder, fetch: async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }) })
  const response = await load('src/main/openaiCompatible.ts').invokeOpenAICompatibleChat({
    settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' }, model: 'mock',
    messages: [{ role: 'user', content: '读取目录' }], tools: definitions.OPENAI_COMPATIBLE_TOOLS, onProjectProgress: () => {},
  })
  assert.deepEqual(JSON.parse(JSON.stringify(response.toolCalls)), [call('a', 'read_file', { filePath: 'input.css' }), call('b', 'list_directory', { dirPath: '.' })])
})
const pageSource = '<!doctype html>\n<html lang="zh"><body><canvas></canvas></body></html>'

test('empty project saves an ordinary HTML answer in one model round with a change card', async () => {
  const env = environment(['以下是网页。\n' + block('html', pageSource) + '\n保存后即可查看。'])
  fs.unlinkSync(env.file)
  const { answer, changes } = await env.run({ message: pageRequest, model: 'deepseek-v4-pro' })
  assert.equal(env.requests.length, 1)
  assert.equal(env.requests[0].model, 'deepseek-v4-pro')
  assert.equal(env.requests[0].maxTokens, 8192)
  assert.match(answer, /已创建 index.html/)
  assert.equal(changes[0].relativePath, 'index.html')
  assert.equal(fs.readFileSync(path.join(env.project, 'index.html'), 'utf8'), pageSource)
  assert.equal(env.events.filter(event => event[0] === 'call').length, 2)
})

test('standalone HTML resumes from complete lines without executing shell output', async () => {
  const env = environment([terminal(read), { content: '<!doctype html>\n<html>\n<bo', finishReason: 'length' }, '<body>海底</body></html>'])
  fs.unlinkSync(env.file)
  await env.run({ message: pageRequest })
  assert.equal(env.approvals.length, 0)
  assert.equal(fs.readFileSync(path.join(env.project, 'index.html'), 'utf8'), '<!doctype html>\n<html>\n<body>海底</body></html>')
})

test('standalone page generation respects existing project instructions and named destinations', async () => {
  for (const withInstructions of [true, false]) {
    const env = environment([block('html', pageSource)])
    fs.unlinkSync(env.file)
    if (withInstructions) fs.writeFileSync(path.join(env.project, 'AGENTS.md'), 'Use a specific folder')
    await env.run({ message: withInstructions ? pageRequest : '创建一个 HTML 文件，命名为 sea.html' })
    assert.equal(fs.existsSync(path.join(env.project, 'index.html')), false)
  }
})

test('model waiting is reported before inference finishes and chunk progress names the next part', async () => {
  const env = environment([() => {
    assert.match(env.modelEvents.at(-1)[2].phase, /理解需求/)
    return { content: part(1, '<html>') }
  }, () => {
    assert.match(env.modelEvents.at(-1)[2].phase, /第 2 段/)
    return { content: part(2, '</html>', true) }
  }, '文件已创建。'])
  await env.run({ message: '创建 index.html' })
  assert.deepEqual(env.modelEvents.map(event => event[0]), ['call', 'result', 'call', 'result', 'call', 'result'])
  assert.ok(env.modelEvents.filter(event => event[0] === 'result').every(event => event[2].durationMs >= 0))
})

test('slow model rounds have a deadline and end with an explicit status', async () => {
  const env = environment([], { './runtime/async': {
    runWithSignal: async (_work, options) => {
      assert.equal(options.timeoutMs, 300_000)
      throw new Error('本轮模型响应 超时（300s）')
    },
  } })
  const { answer } = await env.run()
  assert.match(answer, /模型响应 超时/)
  assert.equal(env.modelEvents.at(-1)[2].status, 'failed')
  assert.equal(env.events.filter(event => event[0] === 'call').length, 0)
})

test('streamed project output reports progress before completion and resumes only complete lines', async () => {
  const prefix = '<html>\n<body title="海底">\n'
  const partial = '\u0060\u0060\u0060project-write\n{"filePath":"index.html","content":' + JSON.stringify(prefix).slice(0, -1) + 'unfinished'
  const packet = (delta, finish_reason = null) => 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\r\n\r\n'
  const bytes = Buffer.from(packet({ reasoning_content: 'private' }) + packet({ content: partial }) + packet({}, 'length'))
  const split = bytes.indexOf(Buffer.from('海')) + 1
  const load = createTsLoader({}, { TextDecoder, fetch: async (_url, init) => {
    assert.equal(JSON.parse(init.body).stream, true)
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(bytes.subarray(0, split))
      controller.enqueue(bytes.subarray(split))
      controller.close()
    } }), { headers: { 'Content-Type': 'text/event-stream' } })
  } })
  const progress = []
  const result = await load('src/main/openaiCompatible.ts').invokeOpenAICompatibleChat({
    settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' }, model: 'mock',
    messages: [{ role: 'user', content: '创建网页' }], onProjectProgress: count => progress.push(count),
  })
  assert.deepEqual(progress, [0, partial.length])
  assert.equal(result.finishReason, 'length')
  assert.equal(result.content, partial)
  const env = environment([result, part(2, '</body></html>', true), '已完成。'])
  await env.run({ message: '创建 HTML' })
  assert.match(env.requests[1].messages.at(-1).content, /第 2 段/)
  assert.equal(fs.readFileSync(path.join(env.project, 'index.html'), 'utf8'), prefix + '</body></html>')
})

test('a disconnected stream never returns an executable partial response', async () => {
  const packet = JSON.stringify({ choices: [{ delta: { content: terminal(read) } }] })
  const load = createTsLoader({}, { TextDecoder, fetch: async () => new Response('data: ' + packet + '\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  }) })
  await assert.rejects(load('src/main/openaiCompatible.ts').invokeOpenAICompatibleChat({
    settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' }, model: 'mock',
    messages: [{ role: 'user', content: '读取目录' }], onProjectProgress: () => {},
  }), /中断/)
})

test('truncated full-file output recovers as ordered chunks and creates and verifies one file', async () => {
  const first = '<!doctype html>\n<html lang="zh"><body>\n'
  const second = '<canvas aria-label="海底"></canvas>\n'
  const last = '</body></html>\n'
  const clipped = '\u0060\u0060\u0060project-write\n{"filePath":"index.html","content":"discarded'
  const env = environment([terminal(read), { content: clipped, finishReason: 'length' }, part(1, first),
    { content: part(2, 'also discarded'), finishReason: 'length' }, part(2, second), part(3, last, true), '已创建并回读 index.html。'])
  const { answer, changes } = await env.run({ message: '创建一个模拟海底的 HTML 文件' })
  assert.match(answer, /已创建/)
  assert.equal(fs.readFileSync(path.join(env.project, 'index.html'), 'utf8'), first + second + last)
  assert.deepEqual(changes.map(({ relativePath }) => relativePath), ['index.html'])
  const results = env.events.filter(([kind]) => kind === 'result')
  assert.equal(results.length, 3)
  assert.match(results[1][2].output, /已回读/)
  assert.match(env.requests[2].messages.at(-1).content, /project-write-part 第 1 段/)
  assert.match(env.requests[4].messages.at(-1).content, /第 2 段/)
  assert.ok(!env.requests.at(-1).messages.some(({ content }) => String(content).includes('discarded')))
})

test('a missing part cannot create a partial file or be reported as success', async () => {
  const env = environment([part(1, '<html>'), part(3, '</html>', true), '文件已经写入。', '已完成。'])
  const { answer, changes } = await env.run({ message: '创建 index.html' })
  assert.match(answer, /未收齐的文件没有写入/)
  assert.equal(changes.length, 0)
  assert.equal(fs.existsSync(path.join(env.project, 'index.html')), false)
  assert.equal(env.events.filter(([kind]) => kind === 'call').length, 0)
})

test('new-file commands cannot replace existing files', async () => {
  const env = environment([block('project-write', JSON.stringify({ filePath: 'input.css', content: 'overwrite' })), part(1, 'overwrite', true, 'input.css')])
  const { changes } = await env.run({ message: '创建新文件' })
  assert.match(env.events.find(([kind]) => kind === 'result')[2].error, /文件已经存在/)
  assert.match(fs.readFileSync(env.file, 'utf8'), /50px/)
  assert.equal(changes.length, 0)
})

test('project mode sends real command results back and preserves the edit card', async () => {
  const env = environment([`先读取缩略图样式。\n${terminal(read)}`, edit, terminal(read), '已改为 80px 并回读确认。'])
  const { answer, changes } = await env.run()
  assert.match(answer, /80px/)
  assert.equal(changes[0].relativePath, 'input.css')
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
  const calls = env.events.filter(([kind]) => kind === 'call')
  const results = env.events.filter(([kind]) => kind === 'result')
  assert.equal(calls.length, 4)
  assert.ok(calls.every(([, name]) => name === 'run_project_command'))
  assert.equal(calls[0][2].note, '先读取缩略图样式。')
  assert.equal(calls[0][2].command, read)
  assert.ok(results.every(([, , result]) => result.status === 'completed' && result.durationMs >= 0))
  assert.match(results[2][2].output, /80px/)
  assert.ok(env.requests[1].messages.some(message => message.content.includes('width: 50px')))
  assert.equal(env.approvals.length, 2)
})

test('Windows runs literal Git queries directly and leaves PowerShell expressions to the shell', { skip: !windows }, async () => {
  const env = environment()
  const { projectShell } = env.load('src/main/runtime/projectCommandRunner.ts')
  const direct = projectShell("git log -1 -- 'file name.txt'")
  assert.match(direct.executable, /git\.exe$/i)
  assert.deepEqual([...direct.args], ['log', '-1', '--', 'file name.txt'])
  for (const command of ['git status | Select-Object -First 1', 'git log $branch', 'git status; Write-Output done']) {
    assert.match(projectShell(command).executable, /powershell\.exe$/i)
  }
  const result = await env.execute('git status -sb')
  assert.equal(env.approvals.length, 1)
  assert.equal(result.status, 'failed')
  assert.match(result.output, /not a git repository/i)
})

test('HTML checks from the snowmountain conversation use the built-in parser across both protocols', async () => {
  const filePath = 'snowmountain.html'
  const content = '<script type="importmap">{"imports":{"three":"./three.js"}}</script><script type="module">import * as THREE from "three"; throw Error("must never run")</script>'
  const commands = [
    `node -e "const s=require('fs').readFileSync('snowmountain.html','utf8');new Function(s)"`,
    'node --check snowmountain.html',
    `node -e "const s=fs.readFileSync('snowmountain.html','utf8');new Function(s.slice(0))"`,
  ]
  const env = environment([
    { content: '', toolCalls: [call('write', 'write_file', { filePath, content })] },
    ...commands.map((command, i) => ({ content: '', toolCalls: [call('check' + i, 'run_project_command', { command, purpose: 'verify' })] })),
    terminal('node.exe -c "snowmountain.html"'),
    '已完成。',
  ])
  const { answer } = await env.run({ message: '新建一个 HTML 模拟雪山' })
  assert.equal(answer, '已完成。')
  assert.equal(env.approvals.length, 0)
  const calls = env.events.filter(([kind]) => kind === 'call')
  assert.deepEqual(calls.map(event => event[2].operation), ['write_file', ...Array(4).fill('check_html'), 'verify_changes'])
  const checks = env.events.filter(([kind]) => kind === 'result').slice(1, 5)
  for (const [, , result] of checks) {
    assert.equal(result.status, 'completed')
    assert.match(result.output, /1 段内嵌 JavaScript 已通过/)
  }
  definitions.assertCompatibleToolHistory(env.requests.at(-1).messages)
})

test('HTML verification reports syntax errors and honors project boundaries', async () => {
  const env = environment([
    { content: '', toolCalls: [call('bad', 'check_html', { filePath: 'broken.html' })] },
    { content: '', toolCalls: [call('outside', 'run_project_command', { command: 'node --check ../outside.html' })] },
    '检查失败。',
  ])
  fs.writeFileSync(path.join(env.project, 'broken.html'), '<script>const x = ;</script>')
  await env.run({ message: '运行检查' })
  const results = env.events.filter(([kind]) => kind === 'result')
  assert.match(results[0][2].error, /语法校验失败/)
  assert.match(results[1][2].error, /超出当前项目/)
  assert.equal(env.approvals.length, 0)
})

test('HTML edits check module syntax before saving and can recover without shell commands', async () => {
  const filePath = 'underwater.html'
  const write = source => call('write', 'write_file', { filePath, content: '<script type="importmap">{"imports":{}}</script><script type="module">' + source + '</script>' })
  const env = environment([
    { content: '', toolCalls: [write('const fish = ;')] },
    { content: '', toolCalls: [write("import * as THREE from 'three'; const fish = [];")] },
    '已完成。',
  ])
  const { changes } = await env.run({ message: '创建 underwater.html' })
  assert.match(env.requests[1].messages.at(-1).content, /语法校验失败/)
  assert.equal(env.approvals.length, 0)
  assert.equal(changes.length, 1)
  assert.match(fs.readFileSync(path.join(env.project, filePath), 'utf8'), /const fish = \[\]/)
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
