import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-command-tests-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const definitions = createTsLoader()('src/main/openaiCompatible.ts')
const windows = process.platform === 'win32'
const read = windows ? 'Get-Content -LiteralPath input.css -Encoding utf8' : 'cat input.css'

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
  const grant = load('src/main/runtime/projects.ts').openProject(project)
  load('src/main/runtime/workspaces.ts').updateWorkspace(grant.id, { allowWrite: true, allowDelete: true, execution: 'host' })
  const { withProjectRoot, currentProjectChanges } = load('src/main/runtime/projectContext.ts')
  const { chatWithProjectAgent } = load('src/main/projectAgent.ts')
  const { runProjectCommand } = load('src/main/runtime/projectCommandRunner.ts')
  const confirm = async request => { approvals.push(request); return true }
  const execute = (command, extra = {}) => withProjectRoot(project, () => runProjectCommand(command, { confirm, ...extra }))
  const run = ({ root = project, ...extra } = {}) => withProjectRoot(root, async () => {
    const answer = await chatWithProjectAgent({
      history: [], message: '图片改为80px', systemPrompt: '', provider: 'openai-compatible', model: 'mock', settings: {}, attachments: [],
      onToken: text => events.push(['token', text]),
      onToolCall: (name, input) => (name === 'project_model_round' ? modelEvents : events).push(['call', name, input]),
      onToolResult: (name, result) => (name === 'project_model_round' ? modelEvents : events).push(['result', name, JSON.parse(result)]),
      confirmTool: confirm, ...extra,
    })
    return { answer, changes: [...currentProjectChanges().values()] }
  })
  const logs = () => {
    const directory = path.join(dir, 'data', 'ai-agent', 'logs')
    return fs.readdirSync(directory).flatMap(name =>
      fs.readFileSync(path.join(directory, name), 'utf8').trim().split('\n').map(line => JSON.parse(line)))
  }
  return { project, file, approvals, requests, events, modelEvents, load, execute, run, logs }
}

const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

test('semantic tool resolves interface callers with a visible fallback in local-only mode', async () => {
  const env = environment([{content:'',toolCalls:[call('s','project_symbols',{action:'references',file:'api.ts',line:1,column:18})]}, '已检查'])
  fs.writeFileSync(path.join(env.project,'api.ts'),'export interface User { id:number }')
  fs.writeFileSync(path.join(env.project,'use.ts'),"import { User } from './api'\nconst u:User={id:1}")
  await env.run({ message:'查接口影响', localOnly:true })
  assert.match(env.requests[1].messages.at(-1).content,/内置 JS\/TS 索引[\s\S]*use.ts:2:/)
  assert.equal(env.approvals.length,0)
})

test('project plan follows actual edits and checks without accumulating old plans', async () => {
  const env = environment([
    { content: '', toolCalls: [call('read', 'run_project_command', { command: 'read_text', filePath: 'input.css' })] },
    { content: '', toolCalls: [call('edit', 'run_project_command', { command: 'replace_text', filePath: 'input.css', search: '50px', stdin: '80px' })] },
    '已调整。',
  ])
  await env.run()
  const plans = env.requests.map(req => req.messages.filter(m => m.content?.startsWith?.('任务计划（')))
  assert.ok(plans.every(items => items.length === 1))
  assert.match(plans[0][0].content, /定位相关文件.*图片改为80px/)
  assert.match(plans[2][0].content, /input.css.*verify_changes.*passed/)
})

test('project registry offers relevant read tools and preserves wire call IDs', async () => {
  const env = environment([{ content: '', toolCalls: [call('g', 'project_git', { action: 'review' })] }, '已审查。'])
  const { execFileSync } = await import('node:child_process')
  execFileSync('git', ['init', '-q'], { cwd: env.project })
  await env.run({ message: '审查当前变更' })
  assert.deepEqual(Array.from(env.requests[0].tools, t => t.function.name), ['run_project_command', 'project_git'])
  const messages = env.requests[1].messages
  assert.equal(messages.find(m => m.tool_calls)?.tool_calls[0].function.name, 'project_git')
  assert.ok(messages.some(m => m.tool_call_id === 'g' && m.content.includes('审查')))
  assert.equal(env.approvals.length, 0)
  const tools = env.load('src/main/runtime/projectTools.ts').selectProjectTools('查找接口引用', true)
  assert.equal(tools.definitions[0].function.name, 'project_symbols')
  const invalid = call('bad', 'project_symbols', { action: 'delete', command: 'ls' })
  assert.equal(tools.normalize(invalid), invalid)
})

test('auto project creates and checks SVG HTML without host prompts and still asks for untrusted verification', async () => {
  const html = '<html><body><svg width="20" height="20"></svg></body></html>'
  const previews = []
  const env = environment([
    { content: '', toolCalls: [call('create', 'run_project_command', { command: 'create_file', filePath: 'bird.html', stdin: html })] },
    { content: '', toolCalls: [call('inspect', 'run_project_command', { command: 'inspect_environment' })] },
    { content: '', toolCalls: [call('verify', 'run_project_command', { command: 'verify_html', filePath: 'bird.html', purpose: 'verify' })] },
    '已完成页面。',
  ], { './browserCheck': { previewLocalHtml: async source => { previews.push(source); return '隔离浏览器已加载静态布局' } } })
  const workspace = env.load('src/main/runtime/workspaces.ts')
  workspace.updateWorkspace(workspace.listWorkspaces().find(item => item.root === env.project).id, 'auto')
  await env.run({ message: '生成一个包含 SVG 的 HTML 页面' })
  assert.equal(fs.readFileSync(path.join(env.project, 'bird.html'), 'utf8'), html)
  assert.equal(env.approvals.length, 0)
  assert.deepEqual(previews, [html, html])
  assert.ok(env.events.some(([type, , result]) => type === 'result' && result.output?.includes('cairosvg')))
  const result = await env.execute('npm install', { confirm: async () => false })
  assert.equal(result.status, 'cancelled')
})

test('a project stream failure keeps the partial answer and does not replay completed commands', async () => {
  const env = environment([
    { content: '', toolCalls: [call('write', 'run_project_command', { command: 'create_file', filePath: 'network.txt', stdin: 'created once' })] },
    options => {
      options.onProjectProgress(25, '文件已创建，正在整理结果。<think>private');
      const { ModelTransportError } = env.load('src/main/runtime/modelTransport.ts');
      throw new ModelTransportError('模型连接在输出完成前中断。', false, 'STREAM_DISCONNECTED');
    },
  ])
  await assert.rejects(env.run(), { code: 'STREAM_DISCONNECTED' })
  assert.equal(env.requests.length, 2)
  assert.equal(fs.readFileSync(path.join(env.project, 'network.txt'), 'utf8'), 'created once')
  assert.equal(env.events.filter(([type, name, input]) =>
    type === 'call' && name === 'run_project_command' && input.command === 'create_file').length, 1)
  assert.deepEqual(env.events.filter(([type]) => type === 'token'), [['token', '文件已创建，正在整理结果。']])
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

test('GLM-5.3 requests always send a supported thinking effort', async () => {
  const requests = []
  const load = createTsLoader({}, { fetch: async (_url, init) => {
    const body = JSON.parse(init.body)
    requests.push(body)
    if (body.model.startsWith('glm-5.3') && (body.thinking?.type !== 'enabled' || !['low', 'high', 'max'].includes(body.reasoning_effort))) {
      return Response.json({ error: { code: '1210', message: '该模型始终思考，不支持关闭思考' } }, { status: 400 })
    }
    return Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] })
  } })
  const { invokeOpenAICompatibleChat, streamOpenAICompatibleChat } = load('src/main/openaiCompatible.ts')
  const settings = { provider: 'zhipu', baseUrl: 'https://mock.invalid/v1', apiKey: 'fixture' }
  for (const send of [invokeOpenAICompatibleChat, streamOpenAICompatibleChat]) {
    for (const model of ['glm-5.3', 'glm-5.3-flash', 'glm-5.3-flashx', 'glm-4.7']) {
      for (const thinkingLevel of [undefined, 'auto', 'disabled', 'low', 'high', 'max']) {
        await send({ settings, model, thinkingLevel, messages: [{ role: 'user', content: 'hi' }], onToken: () => {} })
      }
      const sent = requests.splice(0)
      if (model === 'glm-4.7') {
        assert.deepEqual(sent.map(r => r.thinking.type), ['disabled', 'disabled', 'disabled', 'low', 'high', 'max'])
        assert.ok(sent.every(r => r.reasoning_effort === undefined))
      } else {
        assert.ok(sent.every(r => r.thinking.type === 'enabled'))
        assert.deepEqual(sent.map(r => r.reasoning_effort), ['low', 'low', 'low', 'low', 'high', 'max'])
      }
    }
  }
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
test('a disconnected stream never returns an executable partial response', async () => {
  const partial = call('read', 'run_project_command', { command: read })
  const packet = JSON.stringify({ choices: [{ delta: { tool_calls: [{ ...partial, index: 0 }] } }] })
  const load = createTsLoader({}, { TextDecoder, fetch: async () => new Response('data: ' + packet + '\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  }) })
  await assert.rejects(load('src/main/openaiCompatible.ts').invokeOpenAICompatibleChat({
    settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' }, model: 'mock',
    messages: [{ role: 'user', content: '读取目录' }], onProjectProgress: () => {},
  }), /中断/)
})

test('project completions collect the routed model and the usage frame after finish_reason', async () => {
  const usage = { prompt_tokens: 120, completion_tokens: 8192, total_tokens: 8312, completion_tokens_details: { reasoning_tokens: 8190 } }
  const end = { finish_reason: 'length', native_finish_reason: 'MAX_TOKENS' }
  const packets = [
    { id: 'gen-test', model: 'vendor/actual-model', provider: 'Upstream', choices: [{ delta: { reasoning: 'hidden' } }] },
    { choices: [end] },
    { choices: [], usage },
  ]
  const requests = []
  const body = [...packets.map(packet => JSON.stringify(packet)), '[DONE]'].map(data => 'data: ' + data + '\n\n').join('')
  const load = createTsLoader({}, { TextDecoder, fetch: async (_url, init) => {
    requests.push(JSON.parse(init.body))
    if (requests.length === 1) return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    return Response.json({ ...packets[0], choices: [{ ...end, message: { content: '' } }], usage })
  } })
  const invoke = load('src/main/openaiCompatible.ts').invokeOpenAICompatibleChat
  for (let index = 0; index < 2; index++) {
    const reply = await invoke({
      settings: { baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'test' }, model: 'openrouter/auto-beta',
      messages: [{ role: 'user', content: '继续' }], onProjectProgress: () => {},
    })
    assert.equal(reply.finishReason, 'length')
    assert.deepEqual(JSON.parse(JSON.stringify(reply.metadata)), {
      actualModel: 'vendor/actual-model', actualProvider: 'Upstream', responseId: 'gen-test', nativeFinishReason: 'MAX_TOKENS',
      inputTokens: 120, outputTokens: 8192, reasoningTokens: 8190, totalTokens: 8312,
    })
  }
  assert.deepEqual(requests[0].stream_options, { include_usage: true })
})

test('Windows runs literal Git queries directly and leaves PowerShell expressions to the shell', { skip: !windows }, async () => {
  const env = environment()
  const { projectShell } = env.load('src/main/runtime/projectCommandRunner.ts')
  assert.match(projectShell('node --check calc.js').executable, /node\.exe$/i)
  assert.match(projectShell('node --check calc.js; echo done').executable, /powershell\.exe$/i)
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

test('Windows uses PowerShell for Java searches when rg is absent', { skip: !windows }, async () => {
  const env = environment([], { 'node:fs': { ...fs, statSync: (file, options) =>
    typeof file === 'string' && /[\\/]rg\.exe$/i.test(file) ? undefined : fs.statSync(file, options) } })
  const source = path.join(env.project, 'src', 'nested')
  fs.mkdirSync(source, { recursive: true })
  fs.writeFileSync(path.join(source, 'Task Name.java'), 'class Task {}\n// 采集 [job]')
  fs.writeFileSync(path.join(source, 'Other.java'), '// other')
  fs.writeFileSync(path.join(source, 'ignored.txt'), '// 采集 [job]')
  const files = await env.execute('rg --files src -g "*.java" -g "!Other.java"')
  assert.equal(files.status, 'completed', files.output)
  assert.equal(files.fallback, 'powershell')
  assert.equal(files.output, 'src/nested/Task Name.java')
  const match = await env.execute('rg -nF "采集 [job]" src -g "*.java"')
  assert.equal(match.status, 'completed', match.output)
  assert.equal(match.output, 'src/nested/Task Name.java:2:// 采集 [job]')
  const noMatch = await env.execute('rg -n "missing" src -g "*.java"')
  assert.equal(noMatch.exitCode, 1)
  assert.equal(noMatch.output, '')
  const { projectShell } = env.load('src/main/runtime/projectCommandRunner.ts')
  assert.equal(projectShell('rg --files src | Select-Object -First 1').fallback, undefined)
})

test('project searches accept empty optional arguments and inspection intent', async () => {
  const env = environment([
    commandReply('find', { command: 'rg --files . -g "*.css"', purpose: 'search', filePath: null, stdin: null }),
    '已找到 input.css。',
  ], { './runtime/projectCommandRunner': { runProjectCommand: async () => ({
    status: 'completed', output: 'input.css', durationMs: 5, exitCode: 0,
  }) } })
  await env.run({ message: '搜索 CSS 文件' })
  assert.match(env.requests[1].messages.at(-1).content, /completed[\s\S]*input\.css/)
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

const setupFile = process.platform === 'win32'
  ? "Set-Content -LiteralPath 'index.html' -NoNewline -Encoding UTF8 -Value ([Console]::In.ReadToEnd())"
  : 'cat > index.html'
const readFile = windows ? "Get-Content -LiteralPath 'index.html' -Encoding UTF8" : 'cat index.html'
const editFile = windows
  ? "$file = 'index.html'; $text = Get-Content -LiteralPath $file -Raw -Encoding UTF8; Set-Content -LiteralPath $file -Value ($text.Replace('雪山', '雁过雪线')) -NoNewline -Encoding UTF8"
  : "sed 's/雪山/雁过雪线/' index.html > updated.html && mv updated.html index.html"
const checkFile = windows
  ? "if ((Get-Content -LiteralPath 'index.html' -Raw -Encoding UTF8) -notmatch '</html>') { exit 1 }; Write-Output 'HTML closing tag found'"
  : "grep -q '</html>' index.html && printf 'HTML closing tag found'"

const commandReply = (id, args, content = '') => ({ content, toolCalls: [call(id, 'run_project_command', args)] })

test('real shell commands create, read, edit and verify HTML with an execution record and undo snapshot', async () => {
  const env = environment([
    commandReply('write', { command: setupFile, stdin: '<!doctype html><html><title>雪山</title></html>\n', filePath: 'index.html' }, '正在创建网页。'),
    commandReply('read', { command: readFile }),
    commandReply('edit', { command: editFile, filePath: 'index.html' }),
    commandReply('check', { command: checkFile, purpose: 'verify' }, '正在检查网页。'),
    '已创建网页并检查闭合标签。',
  ])
  const { answer, changes } = await env.run({ message: '新建一个 HTML，读取、修改并检查它' })
  const artifact = path.join(env.project, 'index.html')
  assert.match(answer, /已创建网页/)
  assert.match(fs.readFileSync(artifact, 'utf8'), /雁过雪线/)
  assert.equal(changes.length, 1)
  assert.equal(changes[0].filePath, artifact)
  assert.equal(env.approvals.length, windows ? 3 : 4)
  for (const request of env.requests) assert.deepEqual(Array.from(request.tools, tool => tool.function.name),
    ['apply_patch','replace_text','create_file','read_text','stage_file','run_project_command'])
  definitions.assertCompatibleToolHistory(env.requests.at(-1).messages)
  const calls = env.events.filter(([kind]) => kind === 'call').map(([, , input]) => input)
  assert.deepEqual(calls.map(input => input.command), [setupFile, undefined, readFile, editFile, undefined, checkFile])
  assert.equal(calls.filter(item => item.operation === 'verify_changes').length, 2)
  assert.ok(!Object.hasOwn(calls[0], 'stdin'))
  const results = env.events.filter(([kind]) => kind === 'result').map(([, , result]) => result)
  assert.ok(results.every(result => result.status === 'completed' && result.durationMs >= 0 && (result.exitCode == null || result.exitCode === 0)))
  assert.match(results[2].output, /雪山/)
  assert.match(results[5].output, /HTML closing tag found/)
  assert.equal(results[0].filePath, artifact)
})

test('new pages preserve originals, report the actual filename and allow fast reads', async () => {
  const env = environment([
    commandReply('create', { command: setupFile, filePath: 'index.html', stdin: '<p>new</p>' }),
    commandReply('list', { command: 'list_files' }),
    commandReply('read', { command: 'read_text', filePath: 'index-3.html' }),
    '已完成。',
  ])
  for (const name of ['index.html', 'index-2.html']) fs.writeFileSync(path.join(env.project, name), 'original')
  const { changes } = await env.run({ message: '在这个项目下创建一个 HTML' })
  for (const name of ['index.html', 'index-2.html']) assert.equal(fs.readFileSync(path.join(env.project, name), 'utf8'), 'original')
  assert.deepEqual(changes.map(change => change.relativePath), ['index-3.html'])
  const outputs = env.events.filter(([kind]) => kind === 'result').map(event => event[2].output)
  assert.match(outputs[0], /index-3.html/)
  assert.match(outputs[1], /已核对/)
  assert.match(outputs[2], /index-3.html/)
  assert.equal(outputs[3], '<p>new</p>')
})

test('exclusive creation survives approval races and rejected writes never ask again in full mode', async () => {
  const env = environment([
    commandReply('create', { command: 'create_file', filePath: 'race.txt', stdin: 'new' }),
    commandReply('overwrite', { command: 'echo danger > input.css', filePath: 'input.css' }),
    commandReply('shell', { command: 'echo danger > input.css' }),
  ])
  const mode = env.load('src/main/runtime/approvalMode.ts')
  let reviews = 0
  await assert.rejects(env.run({ message: '创建一个文件', confirmTool: async request => {
    if (++reviews === 1) {
      fs.writeFileSync(path.join(env.project, 'race.txt'), 'original')
      mode.setApprovalMode('full')
      return true
    }
    assert.fail('full mode must not prompt')
  } }), /未声明目标/)
  assert.equal(reviews, 1)
  assert.equal(fs.readFileSync(path.join(env.project, 'race.txt'), 'utf8'), 'original')
  assert.match(fs.readFileSync(env.file, 'utf8'), /50px/)
})

test('unsupported tools only fall back for chat and cannot run commands in the fallback', async () => {
  const unsupported = () => { throw new Error('model does not support tools') }
  const env = environment([unsupported, commandReply('bad', { command: 'echo danger' }, '普通回复'), unsupported])
  assert.equal((await env.run({ message: '你好' })).answer, '普通回复')
  assert.equal(env.requests[1].tools, undefined)
  await assert.rejects(env.run({ message: '创建一个 HTML' }), /does not support tools/)
  assert.equal(env.requests.length, 3)
  assert.equal(env.approvals.length, 0)
})

test('a round flushes its last public sentence before a tool supplies a different progress note', async () => {
  const env = environment([options => {
    options.onProjectProgress(3, '我将按')
    return { content: '<think>hidden</think>我将按照现有样式调整尺寸。<tool_call>private</tool_call>',
      toolCalls: [call('read', 'run_project_command', { command: 'read_text', filePath: 'input.css', progress: '读取样式文件。' })] }
  }, '已查看样式。'])
  await env.run({ message: '查看 input.css' })
  const updates = env.events.filter(event => event[1] === 'project_model_progress')
  assert.equal(updates.at(-1)[2].preview, '我将按照现有样式调整尺寸。')
  assert.doesNotMatch(JSON.stringify(updates), /hidden|private/)
})

test('round updates expose counts without reasoning or partial calls', async () => {
  const env = environment([options => {
    options.onProjectProgress(123, '<think>hidden</think>正在检查源文件。<tool_call>partial')
    return { content: '<think>hidden</think>回复' }
  }])
  await env.run({ message: '你好' })
  const progress = env.events.find(event => event[1] === 'project_model_progress')[2]
  assert.equal(progress.characters, 123)
  assert.equal(progress.preview, '正在检查源文件。')
  assert.equal(progress.startedAt, env.modelEvents[0][2].startedAt)
  assert.doesNotMatch(JSON.stringify(env.events), /hidden/)
})

test('full mode inspects the project, recovers a failed tool and verifies multiple edits without approval', async () => {
  const fail = commandReply('first', { command: windows ? "Write-Output 'Invalid name: demo'; exit 1" : "echo 'Invalid name: demo'; exit 1" })
  const env = environment([
    commandReply('list', { command: 'dir', purpose: 'verify' }),
    fail, { ...fail, toolCalls: [{ ...fail.toolCalls[0], id: 'again' }] },
    { content: '我会沿用现有配置，创建源码和测试。', toolCalls: ['main.ts', 'test.ts'].map(filePath =>
      call(filePath, 'run_project_command', { command: 'create_file', filePath, stdin: 'export const ok = true' })) },
    commandReply('verify', { command: 'node --version', purpose: 'verify' }),
    '已完成。',
  ])
  env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  fs.writeFileSync(path.join(env.project, 'AGENTS.md'), 'use typescript')
  fs.writeFileSync(path.join(env.project, 'package.json'), '{"scripts":{"test":"node --test"}}')
  const result = await env.run({ message: '创建一个项目文件并验证' })
  assert.equal(env.approvals.length, 0)
  assert.equal(result.changes.length, 2)
  const context = env.requests[0].messages.at(-2).content
  assert.match(context, /use typescript/)
  assert.match(context, /node --test/)
  assert.match(env.requests[2].messages.at(-1).content, /默认包名/)
  assert.match(env.requests[3].messages.at(-1).content, /已跳过重复/)
  assert.match(env.requests[4].messages.at(-1).content, /main.ts 语法检查通过/)
  assert.match(env.requests[4].messages.at(-1).content, /test.ts 语法检查通过/)
  assert.equal(env.events.filter(e => e[0] === 'call' && e[2].command?.includes('Invalid name')).length, 1)
  assert.equal(env.events.filter(e => e[2]?.operation === 'list_directory').length, 1)
  assert.match(env.requests[1].messages.at(-1).content, /不要重复列目录/)
  definitions.assertCompatibleToolHistory(env.requests.at(-1).messages)
})

test('literal PowerShell reads with filePath stay read-only during new tasks and never launch a shell', async () => {
  const commands = ['Get-Content -LiteralPath input.css -TotalCount 100', 'Get-Content -LiteralPath ./input.css -TotalCount 1', "Get-Content -LiteralPath 'input.css' -TotalCount 1 | Out-String"]
  const env = environment([
    ...commands.map((command, index) => commandReply('read' + index, { command, filePath: 'input.css' })),
    commandReply('write', { command: 'create_file', filePath: 'other.css', stdin: 'p{}' }),
    '完成',
  ])
  fs.appendFileSync(env.file, 'second line')
  env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  const { changes } = await env.run({ message: '创建一个 CSS 文件', settings: {baseUrl:'https://api.deepseek.com/v1'}, model: 'deepseek-flash' })
  assert.equal(env.requests[0].maxTokens, 16384)
  assert.equal(env.approvals.length, 0)
  assert.equal(env.events.filter(e => e[2]?.operation === 'read_file').length, 1)
  assert.match(env.requests[1].messages.at(-1).content, /second line/)
  const cached = env.requests[3].messages.find(message => message.tool_call_id === 'read2')
  assert.doesNotMatch(cached.content, /second line/)
  assert.match(cached.content, /已复用/)
  assert.deepEqual(changes.map(c => c.relativePath), ['other.css'])
  assert.equal(fs.readFileSync(env.file, 'utf8'), '.thumbnail { width: 50px; }\nsecond line')
  const { literalProjectRead } = env.load('src/main/runtime/projectWorkflow.ts')
  assert.equal(literalProjectRead('Get-Content -LiteralPath .\\index.html -TotalCount 100').lines, 100)
  assert.deepEqual({ ...literalProjectRead("Get-Content -LiteralPath 'input.css' -Encoding UTF8 | Select-Object -Skip 1 -First 2 | Out-String") },
    { target: 'input.css', startLine: 2, lines: 2 })
  for (const suffix of ['; Remove-Item input.css', ' > input.css', ' | Set-Content input.css', ' && echo bad']) {
    assert.equal(literalProjectRead(commands[0] + suffix), undefined)
  }
})

test('Chinese project names recover from npm init without launching it or overwriting the original', async () => {
  const command = windows ? 'npm.cmd init -y' : 'npm init -y'
  const env = environment([
    commandReply('init', { command, purpose: 'verify' }),
    commandReply('retry', { command, progress: '重试初始化' }),
    commandReply('write', { command: 'create_file', filePath: 'index.html', stdin: '<html><script>const scene = 1</script></html>' }),
    '已另存。',
  ])
  const root = path.join(env.project, '测试工程能力')
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(root, 'index.html'), 'original')
  const nested = env.load('src/main/runtime/projects.ts').openProject(root)
  env.load('src/main/runtime/workspaces.ts').updateWorkspace(nested.id, { allowWrite: true, allowDelete: false })
  env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  const { changes } = await env.run({ root, message: '在这个项目下创建一个HTML，然后使用three.JS生成一个森林场景' })
  assert.equal(env.approvals.length, 0)
  assert.equal(env.events.filter(e => e[0] === 'call' && e[2].command === command).length, 1)
  assert.match(env.requests[1].messages.at(-1).content, /默认包名/)
  assert.match(env.requests[2].messages.at(-1).content, /已跳过重复/)
  assert.match(env.requests[3].messages.at(-1).content, /静态语法检查/)
  assert.equal(fs.existsSync(path.join(root, 'package.json')), false)
  assert.equal(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), 'original')
  assert.equal(changes[0].relativePath, 'index-2.html')
})

test('an edit can recover from static failure and run an actual project check', async () => {
  const env = environment([
    commandReply('write', { command: 'create_file', filePath: 'calc.js', stdin: 'const value = ;' }),
    commandReply('repair', { command: 'replace_text', filePath: 'calc.js', search: 'value = ;', stdin: 'value = 42;' }),
    commandReply('verify', { command: 'node --check calc.js', purpose: 'verify' }),
    '修复并验证完成。',
  ])
  env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  const result = await env.run({ message: '创建 calc.js 文件并验证' })
  assert.equal(result.changes.length, 1)
  assert.equal(fs.readFileSync(path.join(env.project, 'calc.js'), 'utf8'), 'const value = 42;')
  assert.match(env.requests[1].messages.at(-1).content, /语法校验失败/)
  assert.match(env.requests[2].messages.at(-1).content, /语法检查通过/)
  assert.match(env.requests[3].messages.at(-1).content, /退出码 0/)
  assert.equal(env.approvals.length, 0)
})

test('a failed static check cannot be reported as successful', async () => {
  const env = environment([commandReply('create', { command: 'create_file', filePath: 'bad.ts', stdin: 'const x = ;' }), '已完成', '已完成'])
  await assert.rejects(env.run({ message: '新建一个 bad.ts 文件' }), /语法校验失败/)
  assert.match(env.requests[1].messages.at(-1).content, /修复后重新检查/)
})

const createPageRequest = '帮我在这个项目下创建一个 HTML，用 Three.js 做一个海边场景'
const useOnlineLibrary = '使用在线的threejs库就行'

test('read-only project commands tolerate an empty optional file path', async () => {
  const env = environment([
    commandReply('read', { command: read, filePath: '' }),
    '已读取样式。',
  ])
  const { answer, changes } = await env.run({ message: '读取 input.css' })
  assert.equal(answer, '已读取样式。')
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 1)
  assert.equal(env.approvals.length, windows ? 0 : 1)
  assert.equal(changes.length, 0)
  const result = env.events.find(([kind]) => kind === 'result')[2]
  assert.equal(result.status, 'completed')
  assert.match(result.output, /width: 50px/)
})

test('a project dependency follow-up retries once when the model only describes the operation', async () => {
  const html = '<!doctype html><html><script type="module" src="https://cdn.example/three.module.js"></script></html>'
  const env = environment([
    '我将创建 index.html 并使用在线库。\n}',
    commandReply('write', { command: setupFile, stdin: html, filePath: 'index.html' }),
    '已创建网页。',
  ])
  const { answer, changes } = await env.run({
    message: useOnlineLibrary,
    history: [{ role: 'user', content: createPageRequest }, { role: 'assistant', content: '本轮未成功执行命令。' }],
  })
  assert.equal(answer, '已创建网页。')
  assert.equal(env.requests.length, 3)
  assert.match(env.requests[1].messages.at(-1).content, /run_project_command/)
  assert.equal(env.approvals.length, 1)
  assert.equal(changes.length, 1)
  assert.ok(fs.readFileSync(path.join(env.project, 'index.html'), 'utf8').endsWith(html))
})

test('a missing project call after the retry reports failure while ordinary chat can answer directly', async () => {
  const env = environment(['我将创建文件。', '接下来会写入。', '你好！'])
  const { answer } = await env.run({ message: createPageRequest })
  assert.match(answer, /本轮未成功执行命令[\s\S]*未经验证[\s\S]*我将创建文件/)
  assert.equal(env.modelEvents.at(-1)[2].taskStatus, 'partial')
  assert.equal(env.requests.length, 2)
  assert.equal(env.approvals.length, 0)
  assert.equal((await env.run({ message: '你好', history: [{ role: 'user', content: createPageRequest }] })).answer, '你好！')
  assert.equal(env.requests.length, 3)
})

test('older file tool calls and paths outside the workspace are rejected before execution', async () => {
  const env = environment([
    { content: '', toolCalls: [call('legacy', 'write_file', { filePath: 'legacy.html', content: 'old' })] },
    commandReply('outside', { command: setupFile, stdin: 'outside', filePath: '../outside.html' }),
    '写入失败。',
  ])
  await env.run()
  assert.equal(env.approvals.length, 0)
  assert.equal(fs.existsSync(path.join(env.project, 'legacy.html')), false)
  assert.equal(fs.existsSync(path.join(env.project, 'index.html')), false)
  assert.ok(env.events.filter(([kind]) => kind === 'result').every(([, , result]) => result.status === 'failed'))
})

test('a truncated project response retains only visible text and never executes a partial tool batch', async () => {
  const truncated = {
    ...commandReply('write', { command: setupFile, filePath: 'index.html' }, '<think>hidden</think>收到的正文'),
    finishReason: 'length',
  }
  const env = environment([truncated, { ...truncated, content: '<think>hidden again</think>', finishReason: 'max_tokens' }])
  const { answer } = await env.run({ message: '新建一个 HTML' })
  assert.equal(answer, '收到的正文\n\n输出已截断，已保留收到的正文。')
  assert.deepEqual(env.requests.map(request => request.maxTokens), [8192, 16384])
  assert.equal(env.approvals.length, 0)
  assert.equal(fs.existsSync(path.join(env.project, 'index.html')), false)
})

test('a length retry keeps completed tool results and logs both model rounds', async () => {
  const env = environment([
    commandReply('read', { command: read }),
    {
      ...commandReply('partial', { command: setupFile, filePath: 'index.html' }),
      finishReason: 'length',
      metadata: { actualModel: 'vendor/actual', nativeFinishReason: 'MAX_TOKENS', inputTokens: 140, outputTokens: 8192, totalTokens: 8332 },
    },
    { ...commandReply('write', { command: setupFile, stdin: '<p>OK</p>', filePath: 'index.html' }), finishReason: 'tool_calls' },
    { content: '已创建页面。', finishReason: 'stop' },
  ])
  const result = await env.run({ message: '新建一个 HTML' })
  assert.equal(result.answer, '已创建页面。')
  assert.equal(fs.readFileSync(path.join(env.project, 'index.html'), 'utf8').replace(/^\uFEFF/, ''), '<p>OK</p>')
  assert.deepEqual(env.requests.map(request => request.maxTokens), [8192, 8192, 16384, 8192])
  const retryMessages = env.requests[2].messages
  assert.equal(retryMessages.filter(message => message.role === 'tool').length, 1)
  assert.equal(retryMessages.find(message => message.role === 'tool').tool_call_id, 'read')
  assert.ok(!retryMessages.some(message => message.tool_calls?.some(tool => tool.id === 'partial')))
  assert.deepEqual(env.events.filter(([kind]) => kind === 'call').map(([, , input]) => input.command), [read, setupFile, undefined])
  const logs = env.logs().filter(entry => entry.scope === 'project-model')
  assert.equal(logs.length, 4)
  assert.equal(new Set(logs.map(entry => entry.extra.runId)).size, 1)
  const { level, extra: truncated } = logs[1]
  assert.equal(level, 'warn')
  assert.equal(truncated.actualModel, 'vendor/actual')
  assert.equal(truncated.requestedMaxOutputTokens, 8192)
  assert.equal(truncated.outputTokens, 8192)
  assert.equal(truncated.finishReason, 'length')
  assert.equal(truncated.nativeFinishReason, 'MAX_TOKENS')
  assert.equal(truncated.willRetry, true)
  assert.equal(logs[2].extra.isTruncationRetry, true)
  assert.equal(logs[3].extra.finishReason, 'stop')
})

test('declining shell approval stops the rest of a batch', async () => {
  const env = environment([{
    content: '',
    toolCalls: ['first', 'second'].map(id => call(id, 'run_project_command', { command: setupFile, filePath: 'index.html', stdin: id })),
  }])
  const result = await env.run({ confirmTool: async () => false })
  assert.match(result.answer, /已取消/)
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 1)
  assert.equal(fs.existsSync(path.join(env.project, 'index.html')), false)
})

test('ordinary chat continues once on length without tools or repeating visible text', async () => {
  const requests = []
  const packets = [
    { delta: { reasoning_content: 'private provider reasoning' } },
    { delta: { content: '<thi' } },
    { delta: { content: 'nk>private tagged reasoning</think>雪山 ' } },
    { delta: { content: '正文' }, finish_reason: 'length' },
  ]
  const body = packets.map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\r\n\r\n').join('')
  const load = createTsLoader({}, { TextDecoder, fetch: async (_url, init) => {
    requests.push(JSON.parse(init.body))
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  } })
  const { streamOpenAICompatibleChat } = load('src/main/openaiCompatible.ts')
  const emitted = []
  const result = await streamOpenAICompatibleChat({
    settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test-key' }, model: 'mock',
    messages: [{ role: 'user', content: '写一段说明' }], onToken: chunk => emitted.push(chunk),
  })
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[0].messages, [{ role: 'user', content: '写一段说明' }])
  assert.equal(requests[1].tools, undefined)
  assert.deepEqual(requests[1].messages.at(-2), {role:'assistant', content:'雪山 正文'})
  assert.match(requests[1].messages.at(-1).content, /从截断处继续/)
  assert.equal(result, '雪山 正文\n\n输出已截断，已保留收到的正文。')
  assert.equal(emitted.join(''), result)
})

test('chat artifact verification reports the file and short failure without command source or stacks', async () => {
  const source = "node -e \"const fs=require('fs'); console.log(fs.readFileSync('pelican-bike.html','utf8'))\""
  const env = environment([
    commandReply('create', {command:'create_file', filePath:'pelican-bike.html', stdin:'<html><svg></svg></html>'}),
    commandReply('verify', {command:source, purpose:'verify'}),
    '操作结束。', '操作结束。'
  ], {
    './browserCheck': {previewLocalHtml: async (_, signal, thumbnail) => {
      thumbnail?.('data:image/jpeg;base64,fixture')
      return '静态布局已检查'
    }},
    './runtime/projectCommandRunner': {
      async runProjectCommand(command, options) {
        if (options.native) return env.load('src/main/runtime/projectCommandRunner.ts').runProjectCommand(command, options)
        return { status:'failed', durationMs:3, exitCode:1, error:'命令退出码：1',
          output:'stderr:\nnode:fs:484\nError: Access to this API has been restricted\n at node:internal/main\nERR_ACCESS_DENIED' }
      }
    }
  })
  const root = env.load('src/main/runtime/workspaces.ts').conversationWorkspace('chat')
  const {answer} = await env.run({root,message:'用 SVG 生成 HTML 页面'})
  assert.equal(env.approvals.length,0)
  assert.match(answer,/pelican-bike.html/)
  assert.ok(env.events.some(([,name,images]) => name === 'project_layout_preview' && images[0].path === 'pelican-bike.html'))
  assert.doesNotMatch(JSON.stringify(env.events.filter(([type]) => type === 'result')) + answer, /data:image/)
  assert.match(answer,/Node 脚本检查.*沙箱未授权/)
  assert.doesNotMatch(answer,/node -e|readFileSync|node:fs|node:internal|ERR_ACCESS_DENIED|退出码/)
  assert.ok(env.events.some(([type,,result]) => type === 'result' && result.output?.includes('ERR_ACCESS_DENIED')))
})

test('ordinary file requests reuse an isolated conversation workspace while normal questions do not route to commands', async () => {
  const env = environment([
    commandReply('write', { command: setupFile, stdin: '<html></html>', filePath: 'index.html' }),
    '网页已创建。',
  ])
  const { conversationWorkspace, artifactRoot } = env.load('src/main/runtime/workspaces.ts')
  const { wantsConversationCommands } = env.load('src/main/runtime/commandRouting.ts')
  const request = '新建一个html，使用three.js 模拟雪山'
  assert.equal(wantsConversationCommands(request, []), true)
  assert.equal(wantsConversationCommands('再加一点雾', [{ role: 'user', content: request }]), true)
  assert.equal(wantsConversationCommands(useOnlineLibrary, [{ role: 'user', content: request }]), false)
  assert.equal(wantsConversationCommands(useOnlineLibrary, [{ role: 'user', content: '如何创建 HTML？' }], { inProject: true }), false)
  assert.equal(wantsConversationCommands('读取 index.html', []), true)
  assert.equal(wantsConversationCommands('如何创建 HTML 文件？', []), false)
  assert.equal(wantsConversationCommands('分析下这个项目', [], { inProject: true }), true)
  assert.equal(wantsConversationCommands('不要分析这个项目', [], { inProject: true }), false)
  assert.equal(wantsConversationCommands("Don't review this repository", [], { inProject: true }), false)
  assert.equal(wantsConversationCommands('你好', []), false)
  assert.equal(wantsConversationCommands('增加 filterTasks、测试、README 和示例', [], { inProject: true }), true)
  assert.equal(wantsConversationCommands('请只回复 项目测试成功', [], { inProject: true }), false)
  const first = conversationWorkspace('first')
  assert.equal(first, conversationWorkspace('first'))
  const second = conversationWorkspace('../../second')
  assert.notEqual(first, second)
  assert.equal(path.dirname(second), path.join(artifactRoot(), 'conversations'))
  await env.run({ root: first, message: request })
  assert.equal(env.approvals.length, 0)
  assert.match(fs.readFileSync(path.join(first, 'index.html'), 'utf8'), /<html><\/html>/)
  assert.equal(fs.existsSync(path.join(second, 'index.html')), false)
})


test('project analysis prepares context, batches distinct files and reuses the authorized root listing', async () => {
  const env = environment([{
    content: '',
    toolCalls: [
      call('list', 'run_project_command', { command: 'list_files' }),
      call('style', 'run_project_command', { command: 'read_text', filePath: 'input.css' }),
      call('entry', 'run_project_command', { command: 'read_text', filePath: 'main.js' }),
    ],
  }, '入口在 main.js:1，样式在 input.css:1。'])
  fs.writeFileSync(path.join(env.project, 'main.js'), 'export const main = true;\n')
  fs.writeFileSync(path.join(env.project, 'AGENTS.md'), 'project conventions')
  env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  const { answer } = await env.run({ message: '分析下这个项目' })
  assert.match(answer, /main\.js:1/)
  assert.equal(env.requests.length, 2)
  assert.match(env.requests[0].messages.at(-2).content, /project conventions/)
  assert.equal(env.events.filter(([kind, , item]) => kind === 'call' && item.operation === 'list_directory').length, 1)
  assert.match(env.requests[1].messages.find(item => item.tool_call_id === 'list').content, /已复用/)
  assert.match(env.requests[1].messages.at(-1).content, /1: export const main/)
  assert.equal(env.approvals.length, 0)
  definitions.assertCompatibleToolHistory(env.requests[1].messages)
})

test('15 exploring rounds reserve a text-only summary with confirmed evidence', async () => {
  const replies = Array.from({ length: 15 }, (_, index) =>
    commandReply('read-' + index, { command: 'read_text', filePath: 'notes.txt', startLine: index + 1, lineCount: 1 }))
  const env = environment([...replies, options => {
    assert.equal(options.maxTokens, 16384)
    options.onProjectProgress(30, '<think>private</think>已读 notes.txt:15。')
    assert.match(env.events.find(([kind]) => kind === 'token')[1], /已读 notes.txt:15。/)
    return { content: '已读 notes.txt:15。其余范围待核实。' }
  }])
  fs.writeFileSync(path.join(env.project, 'notes.txt'), Array.from({ length: 20 }, (_, index) => 'line-' + (index + 1)).join('\n'))
  const { answer } = await env.run({ message: '分析下这个项目' })
  assert.match(answer, /部分工作.*探索轮次/)
  assert.match(answer, /notes\.txt:15/)
  const chunks = env.events.filter(([kind]) => kind === 'token').map(event => event[1])
  assert.equal(chunks.length, 2)
  assert.equal(chunks.join(''), answer)
  assert.doesNotMatch(answer, /private/)
  assert.equal(env.requests.length, 16)
  assert.equal(env.requests.at(-1).tools, undefined)
  assert.match(env.requests.at(-1).messages.at(-1).content, /15: line-15/)
  assert.ok(env.requests.at(-1).messages.every(item => !item.tool_calls && item.role !== 'tool'))
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 15)
  assert.equal(env.approvals.length, 0)
})

test('a repeated read at the exploration limit leaves room for new evidence and the normal answer', async () => {
  const file = index => ({ command: 'read_text', filePath: `note-${index}.txt` })
  const replies = Array.from({ length: 13 }, (_, index) => commandReply(`read-${index}`, file(index)))
  const env = environment([...replies,
    commandReply('repeat', { ...file(0), filePath: './note-0.txt', startLine: 2, lineCount: 1 }),
    commandReply('unread', file(14)),
    commandReply('repeat-at-limit', file(14)),
    '已核对。',
  ])
  for (let index = 0; index <= 14; index++) fs.writeFileSync(path.join(env.project, file(index).filePath), 'first\nsecond\n')
  const { answer } = await env.run({ message: '分析下这个项目' })
  assert.equal(answer, '已核对。')
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 14)
  assert.equal(env.approvals.length, 0)
  assert.match(env.requests[14].messages.at(-1).content, /2: second[\s\S]*已复用/)
  assert.ok(env.requests[16].tools?.length)
})

test('Windows batch reads reuse results across an intervening query and a renamed separator', { skip: !windows }, async () => {
  const batch = label => `Get-Content -LiteralPath input.css -Encoding UTF8; "${label}"; Get-Content -LiteralPath data.txt -Encoding UTF8`
  const env = environment([
    commandReply('batch', { command: batch('===== second') }),
    commandReply('query', { command: 'Get-ChildItem -LiteralPath . -Filter *.txt' }),
    commandReply('repeat', { command: batch('===== data') }),
    '已核对。',
  ])
  fs.writeFileSync(path.join(env.project, 'data.txt'), 'collected data')
  await env.run({ message: '读取 input.css 和 data.txt' })
  assert.equal(env.approvals.length, 1)
  assert.match(env.approvals[0].preview, /Get-ChildItem/)
  assert.match(env.requests.at(-1).messages.at(-1).content, /collected data[\s\S]*已复用/)
})

test('encoding-first PowerShell arrays retain all source lines through exploration and summary', async () => {
  const names = ['ViewReportCollectTask', 'ViewHistoryReportCollectTask', 'FailReportPushTask', 'COrderReportServiceImpl']
    .map(name => 'src/main/java/' + name + '.java')
  const read = paths => 'Get-Content -Encoding UTF8 ' + paths.join(', ')
  const env = environment([
    commandReply('tasks', { command: read(names.slice(0, 3)) }),
    commandReply('service', { command: read(names.slice(3)) }),
    commandReply('range', { command: read(names.slice(3)) + ' | Select-Object -Skip 125 -First 150' }),
    commandReply('again', { command: read(names.slice(1, 3)) }),
    '[COMPLETE]\n已核对调度与上报方法。',
  ])
  fs.mkdirSync(path.join(env.project, 'src/main/java'), { recursive: true })
  const sources = names.map((name, index) => {
    const lines = Array.from({ length: 280 }, (_, line) => 'public void collect' + index + '_' + line + '() { reportService.push(data); }')
    fs.writeFileSync(path.join(env.project, name), lines.join('\n'))
    return lines.map((line, i) => (i + 1) + ': ' + line).join('\n')
  })
  await env.run({ message: '只读分析项目采集流程', model: 'deepseek-flash' })
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 4)
  assert.equal(env.approvals.length, 0)
  assert.equal(env.requests.at(-1).tools, undefined)
  const exploration = env.requests[2].messages.filter(m => m.role === 'tool').map(m => m.content).join('\n')
  const summary = env.requests.at(-1).messages.at(-1).content
  for (const source of sources) {
    assert.ok(exploration.includes(source))
    assert.ok(summary.includes(source))
  }
  assert.match(env.requests[3].messages.at(-1).content, /126: public void collect3_125[\s\S]*已复用/)
  assert.match(summary, /已读 4 个文件，复用 3 次/)
  assert.doesNotMatch(summary, /输出已省略/)
  const { literalProjectReadList } = env.load('src/main/runtime/projectWorkflow.ts')
  for (const suffix of ['; echo extra', ' | Set-Content x', ', $path', ', *.java', ', $(echo x)']) {
    assert.equal(literalProjectReadList(read(names) + suffix), undefined)
  }
})

test('the final summary receives the middle and end of source evidence within a shared budget', async () => {
  const env = environment([
    commandReply('short', { command: 'read_text', filePath: 'short.txt' }),
    commandReply('long', { command: 'read_text', filePath: 'long.txt' }),
    commandReply('repeat-one', { command: 'read_text', filePath: 'long.txt' }),
    commandReply('repeat-two', { command: 'read_text', filePath: 'long.txt' }),
    '已根据证据汇总。',
  ])
  fs.writeFileSync(path.join(env.project, 'short.txt'), 'line\n'.repeat(400) + 'methodAfterFirstThousand\n' + 'line\n'.repeat(400))
  fs.writeFileSync(path.join(env.project, 'long.txt'), 'firstEvidence\n' + 'long line\n'.repeat(6000) + 'lastEvidence\n')
  await env.run({ message: '分析下这个项目' })
  const input = env.requests.at(-1).messages.at(-1).content
  assert.equal(env.requests.at(-1).tools, undefined)
  assert.match(input, /401: methodAfterFirstThousand/)
  assert.match(input, /1: firstEvidence[\s\S]*中间部分输出已省略[\s\S]*6002: lastEvidence/)
  assert.ok(input.length < 49_000)
})

test('large read batches stop at the command budget and a failed summary request keeps a local result', async () => {
  const reads = Array.from({ length: 48 }, (_, index) => call('read-' + index, 'run_project_command', {
    command: 'read_text', filePath: 'notes.txt', startLine: index + 1, lineCount: 1,
  }))
  const env = environment([{
    content: '', toolCalls: [...reads, call('late', 'run_project_command', { command: 'create_file', filePath: 'late.txt', stdin: 'do not write' })],
  }, () => { throw new Error('summary transport unavailable') }])
  fs.writeFileSync(path.join(env.project, 'notes.txt'), 'line\n'.repeat(50))
  const { answer } = await env.run({ message: '分析下这个项目' })
  assert.match(answer, /命令执行预算/)
  assert.match(answer, /已完成 48 项/)
  assert.match(answer, /notes\.txt.*48–48/)
  assert.equal(env.requests.length, 2)
  assert.equal(env.requests[1].tools, undefined)
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 48)
  assert.equal(env.approvals.length, 0)
  assert.equal(fs.existsSync(path.join(env.project, 'late.txt')), false)
})

test('a failed read can be corrected and an earlier failure does not block a later independent recovery', async () => {
  const bad = { command: 'read_text', filePath: 'missing.css' }
  const env = environment([
    commandReply('missing', bad),
    commandReply('repeat', bad),
    commandReply('recover', { command: 'read_text', filePath: 'input.css' }),
    '确认 input.css:1。',
  ])
  const { answer } = await env.run({ message: '分析下这个项目' })
  assert.equal(answer, '确认 input.css:1。')
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 2)
  assert.equal(env.approvals.length, 0)
  assert.match(env.requests[1].messages.at(-1).content, /确认相对路径/)
  assert.match(env.requests[2].messages.at(-1).content, /已跳过重复失败/)
  assert.equal(env.events.find(([kind, , item]) => kind === 'call' && item.target === 'input.css')[2].phase, 'recover')
})

const exploration = JSON.parse(fs.readFileSync(new URL('./fixtures/project-exploration.json', import.meta.url), 'utf8'))

function replayExploration(rounds, summary) {
  const replies = rounds.map((commands, round) => ({
    content: '', toolCalls: commands.map((command, index) =>
      call('round-' + round + '-' + index, 'run_project_command', { command })),
  }))
  const env = environment([...replies, summary])
  env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  for (const command of new Set(exploration.flat())) {
    if (!command.startsWith('Get-Content ')) continue
    const file = path.join(env.project, command.split(' ')[1])
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, '@Scheduled\n' + Array.from({ length: 270 }, (_, n) => '源码行' + (n + 2)).join('\n'))
  }
  return env
}

test('all 30 recorded operations reuse 16 numbered PowerShell reads across file ranges', { skip: !windows }, async () => {
  assert.deepEqual(exploration[0], ['list_files'])
  const env = replayExploration([exploration.slice(1).flat()], '已核对。')
  await env.run({ message: '只读分析这个项目的采集流程' })
  const calls = env.events.filter(([kind]) => kind === 'call').map(event => event[2])
  assert.equal(calls.length, 14)
  assert.equal(calls.filter(input => input.operation === 'read_file').length, 9)
  assert.equal(env.events.filter(([kind, , result]) => kind === 'result' && result.status !== 'completed').length, 0)
  const messages = env.requests[1].messages
  definitions.assertCompatibleToolHistory(messages)
  assert.equal(messages.filter(m => m.role === 'tool' && m.content.includes('已复用')).length, 16)
  assert.match(messages.at(-1).content, /31: 源码行31[\s\S]*105: 源码行105/)
  assert.doesNotMatch(messages.at(-1).content, /106: 源码行106/)
  assert.ok(messages.some(m => m.content?.includes('已读 9 个文件，复用 16 次')))
})

test('original exploration order stops the repeated rounds and evaluates coverage before publishing', { skip: !windows }, async () => {
  const env = replayExploration(exploration.slice(1, 9), options => {
    assert.equal(options.tools, undefined)
    options.onProjectProgress(4, '[COM')
    return { content: '[COMPLETE]\n已核实 ViewReportCollectTask.java:1 的 @Scheduled 入口。' }
  })
  const { answer } = await env.run({ message: '分析项目并确认 ViewReportCollectTask.java 的调度入口' })
  assert.match(answer, /^已核实/)
  assert.equal(env.requests.length, 9)
  assert.match(env.requests.at(-1).messages.at(-1).content, /已读 9 个文件，复用 3 次/)
  assert.equal(env.modelEvents.at(-1)[2].taskStatus, 'completed')
  assert.deepEqual(env.events.filter(([kind]) => kind === 'token'), [['token', answer]])
})

test('cached adjacent and overlapping ranges preserve numbering and reject non-literal pipelines', async () => {
  let diskReads = 0
  const env = environment([
    commandReply('a', { command: 'read_text', filePath: 'lines.txt', startLine: 2, lineCount: 4 }),
    commandReply('b', { command: 'read_text', filePath: './lines.txt', startLine: 5, lineCount: 3 }),
    commandReply('c', { command: 'read_text', filePath: 'lines.txt', startLine: 3, lineCount: 4 }),
    '已核对。',
  ], { 'node:fs': { ...fs, readFileSync(file, ...args) {
    if (path.basename(String(file)) === 'lines.txt') diskReads++
    return fs.readFileSync(file, ...args)
  } } })
  fs.writeFileSync(path.join(env.project, 'lines.txt'), '1\n2\n3\n4\n5\n6\n7\n8')
  await env.run({ message: '读取 lines.txt' })
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 2)
  assert.equal(env.approvals.length, 0)
  assert.equal(diskReads, 1)
  assert.match(env.requests.at(-1).messages.at(-1).content, /3: 3\n4: 4\n5: 5\n6: 6\n已复用/)
  const { literalProjectRead } = env.load('src/main/runtime/projectWorkflow.ts')
  const numbered = exploration[7][0]
  assert.equal(literalProjectRead(numbered).startLine, 26)
  for (const invalid of [numbered + '; echo extra', numbered.replace('$i=25', '$i=0'),
    numbered.replace('$i++;', '$i++; echo extra;'), numbered.replace('src/', '$folder/')]) {
    assert.equal(literalProjectRead(invalid), undefined)
  }
})

test('coverage declarations cannot override missing artifacts, incomplete evidence or truncation', async () => {
  const args = { command: 'read_text', filePath: 'input.css' }
  for (const [message, reply] of [
    ['创建一个 HTML 文件', '[COMPLETE]\n已查看 input.css。'],
    ['读取 input.css 和入口文件', '[PARTIAL]\n只查到 input.css，入口待核实。'],
    ['读取 input.css', { content: '[COMPLETE]\n已核对样式', finishReason: 'length' }],
  ]) {
    const env = environment([commandReply('a', args), commandReply('b', args), commandReply('c', args),
      ...(message.startsWith('创建') ? [commandReply('d', args)] : []), reply])
    const { answer } = await env.run({ message })
    assert.equal(env.modelEvents.at(-1)[2].taskStatus, 'partial')
    assert.doesNotMatch(answer, /\[(?:COMPLETE|PARTIAL)\]/)
  }
})

test('a read cache does not hide a file updated between model rounds', async () => {
  const args = { command: 'read_text', filePath: 'input.css' }
  const env = environment([
    commandReply('original', args),
    () => {
      fs.appendFileSync(env.file, '/* external update */\n')
      return commandReply('updated', args)
    },
    '已核对。',
  ])
  env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  await env.run({ message: '读取 input.css' })
  assert.match(env.requests[2].messages.at(-1).content, /external update/)
  assert.equal(env.events.filter(([kind, , input]) => kind === 'call' && input.operation === 'read_file').length, 2)
})

test('bounded ranged reads can recover from a file over 64 KiB and preserve the original line numbers', async () => {
  const env = environment([
    commandReply('too-large', { command: 'read_text', filePath: 'long.txt' }),
    commandReply('range', windows
      ? { command: "Get-Content -LiteralPath long.txt | Select-Object -Skip 3000 -First 1" }
      : { command: 'read_text', filePath: 'long.txt', startLine: 3001, lineCount: 1 }),
    '已定位。',
  ])
  fs.writeFileSync(path.join(env.project, 'long.txt'), 'item that fills the file\n'.repeat(3000) + 'target line\n')
  await env.run({ message: '读取 long.txt' })
  assert.match(env.requests[1].messages.at(-1).content, /超过 64 KiB/)
  assert.match(env.requests[2].messages.at(-1).content, /3001: target line/)
  assert.deepEqual(env.events.filter(([kind]) => kind === 'result').at(-1)[2].readRange, { start: 3001, end: 3001 })
})

test('duplicate writes and tool calls returned by the text-only model never replay a side effect', async () => {
  const write = { command: 'create_file', filePath: 'once.txt', stdin: 'written once' }
  const env = environment([
    { content: '', toolCalls: ['first', 'same-batch'].map(id => call(id, 'run_project_command', write)) },
    commandReply('first', { ...write, filePath: 'different.txt' }),
    commandReply('new-id', write),
    commandReply('bad-final', { ...write, filePath: 'late.txt' }),
  ])
  const { answer, changes } = await env.run({ message: '创建一个文件' })
  assert.match(answer, /连续两轮只收到重复操作/)
  assert.match(answer, /未能生成进一步总结/)
  assert.deepEqual(changes.map(change => change.relativePath), ['once.txt'])
  assert.equal(fs.readFileSync(path.join(env.project, 'once.txt'), 'utf8'), 'written once')
  assert.deepEqual(fs.readdirSync(env.project).sort(), ['input.css', 'once.txt'])
  assert.equal(env.approvals.length, 1)
  assert.equal(env.requests.at(-1).tools, undefined)
})

test('cancelling during approval stops the batch without a summary request or file changes', async () => {
  const controller = new AbortController()
  const env = environment([{
    content: '',
    toolCalls: ['a', 'b'].map(id => call(id, 'run_project_command', {
      command: 'create_file', filePath: id + '.txt', stdin: id,
    })),
  }])
  await assert.rejects(env.run({ message: '创建两个文件', signal: controller.signal, confirmTool: async () => {
    controller.abort(new Error('stop in approval'))
    return true
  } }), /stop in approval/)
  assert.equal(env.requests.length, 1)
  assert.deepEqual(fs.readdirSync(env.project), ['input.css'])
  assert.equal(env.events.find(([kind]) => kind === 'result')[2].status, 'cancelled')
})

test('cancelling the final model request never emits a fallback or runs more tools', async () => {
  const controller = new AbortController()
  const args = { command: 'read_text', filePath: 'input.css' }
  const env = environment([
    commandReply('read', args),
    commandReply('read', args),
    commandReply('read', args),
    () => { controller.abort(new Error('stop in summary')); return { content: 'late' } },
  ])
  await assert.rejects(env.run({ message: '分析下这个项目', signal: controller.signal }), /stop in summary/)
  assert.equal(env.requests.length, 4)
  assert.equal(env.events.filter(([kind, name]) => kind === 'call' && name === 'run_project_command').length, 1)
  assert.equal(env.approvals.length, 0)
  assert.equal(env.events.filter(([kind]) => kind === 'token').length, 0)
  assert.equal(env.modelEvents.at(-1)[2].status, 'cancelled')
})

test('a shell command that mutates files before failing is not replayed after a different edit', async () => {
  const command = windows ? "Add-Content -LiteralPath 'effects.txt' -Value once; exit 1" : "echo once >> effects.txt; exit 1"
  const env = environment([
    commandReply('failed-shell', { command }),
    commandReply('native-edit', { command: 'create_file', filePath: 'other.txt', stdin: 'other' }),
    commandReply('repeat-shell', { command, progress: 'try again' }),
    '已记录另一个文件，先前命令失败。',
  ])
  const { changes } = await env.run({ message: '运行命令并修改文件' })
  assert.equal(fs.readFileSync(path.join(env.project, 'effects.txt'), 'utf8').trim(), 'once')
  assert.equal(env.events.filter(([kind, , input]) => kind === 'call' && input.command === command).length, 1)
  assert.deepEqual(changes.map(change => change.relativePath), ['effects.txt', 'other.txt'])
  assert.match(env.approvals[0].preview, /未跟踪文件/)
  assert.match(env.requests[1].messages.find(message => message.tool_call_id === 'failed-shell').content, /effects.txt（未声明）/)
  assert.match(env.requests[1].messages.at(-1).content, /已核对 1 个文件/)
  await env.load('src/main/runtime/codeChanges.ts').undoCodeChanges(changes.map(change => change.id))
  assert.equal(fs.existsSync(path.join(env.project, 'effects.txt')), false)
  assert.equal(fs.existsSync(path.join(env.project, 'other.txt')), false)
  assert.match(env.requests.at(-1).messages.at(-1).content, /已跳过重复失败/)
})

test('an invalid model batch is rejected as a whole before recovery', async () => {
  const env = environment([{
    content: '',
    toolCalls: ['a.txt', 'b.txt'].map(filePath => call('duplicate', 'run_project_command', {
      command: 'create_file', filePath, stdin: 'data',
    })),
  }, commandReply('valid', { command: 'create_file', filePath: 'c.txt', stdin: 'ok' }), '已创建 c.txt。'])
  await env.run({ message: '创建一个文件' })
  assert.match(env.requests[1].messages.at(-1).content, /调用不完整/)
  assert.deepEqual(fs.readdirSync(env.project).sort(), ['c.txt', 'input.css'])
  assert.equal(env.approvals.length, 1)
})

test('the project agent applies a ten-file patch as one approval, verifies it and suppresses replay', async () => {
  const edits = Array.from({ length: 10 }, (_, i) => ({
    filePath: 'item-' + i + '.ts', action: 'replace', search: 'value = 1', content: 'value = 2',
  }))
  const patch = { command: 'apply_patch', edits }
  const env = environment([commandReply('patch', patch), commandReply('retry', patch), '已更新。'])
  for (const { filePath } of edits) fs.writeFileSync(path.join(env.project, filePath), '// local\r\nexport const value = 1;\r\n')
  const { changes } = await env.run({ message: '修改项目中关联的十个文件' })
  assert.equal(env.approvals.length, 1)
  assert.match(env.approvals[0].preview, /item-9.ts/)
  assert.equal(changes.length, 10)
  assert.match(env.requests[1].messages.at(-1).content, /item-9.ts 语法检查通过/)
  assert.match(env.requests[2].messages.at(-1).content, /已跳过重复/)
  for (const { filePath } of changes) assert.equal(fs.readFileSync(filePath, 'utf8'), '// local\r\nexport const value = 2;\r\n')
})

test('host command tracks undeclared edits, deletions and new files without needing a Git repository', async () => {
  const command = windows
    ? "Set-Content input.css 'changed' -Encoding ascii; Remove-Item removed.txt; Set-Content fresh.txt 'new' -Encoding ascii"
    : 'echo changed > input.css; rm removed.txt; echo new > fresh.txt'
  const env = environment([commandReply('host', { command }), '已完成。'])
  const removed = path.join(env.project, 'removed.txt')
  fs.writeFileSync(removed, 'untracked')
  const { changes } = await env.run({ message: '运行终端命令修改项目' })
  assert.deepEqual(changes.map(change => change.relativePath).sort(), ['fresh.txt', 'input.css', 'removed.txt'])
  await env.load('src/main/runtime/codeChanges.ts').undoCodeChanges(changes.map(change => change.id))
  assert.equal(fs.readFileSync(removed, 'utf8'), 'untracked')
  assert.equal(fs.readFileSync(env.file, 'utf8'), '.thumbnail { width: 50px; }\n')
  assert.equal(fs.existsSync(path.join(env.project, 'fresh.txt')), false)
})

const editWidth = (id, from, to) => commandReply(id, {
  command: 'replace_text', filePath: 'input.css', search: from + 'px', stdin: to + 'px',
})
const receipts = env => env.events.filter(([type, , data]) => type === 'result' && data.verification)
  .map(([, , data]) => data.verification)
const verifyCommand = 'node --test verify.test.cjs'

test('dynamic project rounds leave repair capacity for a late edit and cap extensions', async () => {
  const rounds = createTsLoader()('src/main/runtime/projectBudget.ts').projectRounds
  assert.equal(rounds(0, 0, 0, 0), 16)
  assert.equal(rounds(100, 100, 100, 100), 28)
  const reads = Array.from({ length: 14 }, (_, i) =>
    commandReply('r' + i, { command: 'read_text', filePath: 'notes.txt', startLine: i + 1, lineCount: 1 }))
  const env = verificationFixture([...reads, editWidth('late', 50, 70), '完成。', editWidth('repair', 70, 80), '已修复。'],
    (_, n) => n === 2 ? { status: 'failed', exitCode: 1, output: 'bad width', durationMs: 5 } : passedCheck())
  fs.writeFileSync(path.join(env.project, 'notes.txt'), Array.from({length: 14}, (_, i) => String(i)).join('\n'))
  const { answer } = await env.run()
  assert.match(answer, /npm run test 通过/)
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
  assert.equal(env.requests.length, 18)
})

test('automatic verification runs a real baseline and repairs a new test failure without a model verify call', async () => {
  const env = environment([editWidth('bad', 50, 70), '测试已通过', editWidth('repair', 70, 80), '已修复。'])
  fs.writeFileSync(path.join(env.project, 'verify.test.cjs'),
    "if (require('fs').readFileSync('input.css','utf8').includes('70px')) throw new Error('wrong width')")
  const { answer } = await env.run({ message: '修改 input.css 并执行 ' + verifyCommand })
  assert.ok(env.requests.some(req => req.messages.at(-1).content.includes('wrong width')))
  assert.match(answer, /node --test verify.test.cjs 通过/)
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
  const results = receipts(env).filter(item => item.command === verifyCommand)
  assert.deepEqual(results.map(r => [r.phase, r.status, r.exitCode]), [
    ['baseline', 'passed', 0], ['check', 'failed', 1], ['check', 'passed', 0],
  ])
  assert.equal(new Set(results.map(r => r.version)).size, 3)
  assert.ok(results.every(item => item.cwd === env.project && item.runId && item.durationMs >= 0))
})

function verificationFixture(replies, execute) {
  const commands = []
  const env = environment(replies, { './runtime/projectCommandRunner': {
    async runProjectCommand(command, options) {
      if (options.native) return env.load('src/main/runtime/projectCommandRunner.ts').runProjectCommand(command, options)
      commands.push(command)
      return execute(command, commands.length)
    },
  } })
  fs.writeFileSync(path.join(env.project, 'package.json'), JSON.stringify({ scripts: {
    test: 'node --test', lint: 'eslint .', build: 'tsc',
  } }))
  return { ...env, commands }
}
const passedCheck = () => ({ status: 'completed', exitCode: 0, output: 'ok', durationMs: 5 })

test('manual QA follow-up edits the named entry after a creation turn', async () => {
  const env = environment([commandReply('edit', {command:'replace_text',filePath:'sum.js',search:'old',stdin:'help'}),'完成'])
  const file = path.join(env.project,'sum.js')
  fs.writeFileSync(file,'// old')
  await env.run({history:[{role:'user',content:'新建 sum.js'}],message:'继续给 sum.js 加 --help 并补充测试'})
  assert.equal(fs.readFileSync(file,'utf8'),'// help')
})

test('manual QA explicit node tests and examples survive a later test edit', async () => {
  const env = verificationFixture([
    commandReply('example',{command:'node sum.js --json',purpose:'verify'}),
    commandReply('edit',{command:'replace_text',filePath:'sum.test.js',search:'old',stdin:'new'}),'[COMPLETE] 完成'
  ],command => ({...passedCheck(),output:command.includes('--json')?'{"总额":"15.40"}':'ok'}))
  fs.writeFileSync(path.join(env.project,'sum.test.js'),'// old')
  fs.writeFileSync(path.join(env.project,'package.json'),'{}')
  const {answer} = await env.run({message:'修改 sum.test.js，运行测试 node --test，并展示示例输出'})
  assert.doesNotMatch(answer,/部分工作|npm run test|重新提交/)
  assert.match(answer,/node --test 通过/)
  assert.match(answer,/修改前.*未重放/)
  assert.match(answer,/15\.40/)
  assert.equal(env.modelEvents.at(-1)[2].taskStatus,'completed')
  assert.equal(env.commands.filter(c=>c.includes('--json')).length,1)
})

test('manual QA separate file does not satisfy the requested entry edit', async () => {
  const env = environment([commandReply('other',{command:'create_file',filePath:'sum-help.js',stdin:'// help'}),'完成','完成'])
  fs.writeFileSync(path.join(env.project,'sum.js'),'// old')
  const {answer} = await env.run({message:'给 sum.js 加 --help'})
  assert.match(answer,/未记录到指定文件 sum\.js 的修改/)
})

test('manual QA runs real node tests and reports actual example output without a package script', async () => {
  const env = environment([
    commandReply('edit', { command: 'replace_text', filePath: 'sum.js', search: 'old', stdin: '总额' }),
    commandReply('example', { command: 'node sum.js sample.csv', purpose: 'verify' }),
    '[COMPLETE] 已验证',
  ])
  fs.writeFileSync(path.join(env.project, 'sum.js'), "console.log('old', Number(require('fs').readFileSync(process.argv[2], 'utf8')).toFixed(2))")
  fs.writeFileSync(path.join(env.project, 'sample.csv'), '15.4')
  fs.writeFileSync(path.join(env.project, 'sum.test.js'), "require('node:test')('format', () => require('node:assert').equal((15.4).toFixed(2), '15.40'))")
  const { answer } = await env.run({ message: '修改 sum.js，展示示例输出，运行测试 node --test' })
  assert.match(answer, /总额 15\.40/)
  assert.match(answer, /node --test 通过/)
  assert.doesNotMatch(answer, /npm run test|仅完成部分/)
  assert.equal(env.modelEvents.at(-1)[2].taskStatus, 'completed')
})

test('manual QA example remains pending after a source edit and explicit missing npm script still blocks', async () => {
  const env = verificationFixture([commandReply('example',{command:'node sum.js --help',purpose:'verify'}),
    commandReply('edit',{command:'replace_text',filePath:'sum.js',search:'old',stdin:'new'}),'完成'],passedCheck)
  fs.writeFileSync(path.join(env.project,'sum.js'),'// old')
  fs.writeFileSync(path.join(env.project,'package.json'),'{}')
  const {answer} = await env.run({message:'修改 sum.js，执行 npm test'})
  assert.match(answer,/部分工作/)
  assert.match(answer,/缺少脚本 test/)
  assert.match(answer,/修改后未重放/)
  assert.equal(env.commands.length,1)
})

test('automatic verification stops repeated diagnostics but permits a different repair', async () => {
  for (const same of [true, false]) {
    const env = verificationFixture([editWidth('first', 50, 60), '测试通过', editWidth('retry', 60, 70), '测试通过',
      editWidth('second', 70, 80), '完成。'], (_, n) => n === 1 || n === 4 ? passedCheck() :
      { status: 'failed', exitCode: 1, durationMs: n, output: (same || n === 2 ? 'width' : 'height') + ' failed in ' + n + 'ms' })
    const { answer } = await env.run()
    assert.equal(env.commands.length, same ? 3 : 4)
    assert.match(answer, same ? /相同诊断/ : /npm run test 通过/)
    if (same) assert.doesNotMatch(answer, /测试通过/)
    assert.match(fs.readFileSync(env.file, 'utf8'), same ? /70px/ : /80px/)
  }
})

test('automatic verification selects scripts, file types and project instructions on first pass', async () => {
  const env = verificationFixture([editWidth('edit', 50, 80), '完成。'], passedCheck)
  fs.writeFileSync(path.join(env.project, 'AGENTS.md'), 'Run npm run lint after edits.')
  const { answer } = await env.run({ message: '修改 input.css 后运行构建' })
  for (const script of ['test', 'build', 'lint']) {
    assert.equal(env.commands.filter(command => command.endsWith('run ' + script)).length, 2)
    assert.ok(answer.includes('npm run ' + script + ' 通过'))
  }
  assert.equal(receipts(env).filter(r => r.command === 'verify_changes').length, 1)
})

for (const [scenario, result, expected] of [
  ['existing', { status: 'failed', exitCode: 1, output: 'known assertion failure' }, /已有失败.*known assertion/],
  ['timeout', { status: 'failed', exitCode: null, output: '', error: '命令执行超时' }, /超时/],
  ['missing exit code', { status: 'completed', output: '' }, /未收到有效退出码/],
  ['missing dependency', { status: 'failed', output: '', error: '缺少依赖' }, /缺少依赖/],
]) {
  test('automatic verification blocks unsupported success claims for ' + scenario, async () => {
    const env = verificationFixture([editWidth('edit', 50, 80), '[COMPLETE] 测试全部通过'], () => ({ ...result, durationMs: 9 }))
    const { answer } = await env.run()
    assert.match(answer, /仅完成部分工作/)
    assert.match(answer, expected)
    assert.doesNotMatch(answer, /测试全部通过/)
    assert.equal(env.commands.length, 2)
  })
}

test('automatic verification respects skipped tests and never dispatches a model attempt to run them', async () => {
  const env = verificationFixture([editWidth('edit', 50, 80), commandReply('ignored', { command: 'npm test' }), '测试通过'], passedCheck)
  const { answer } = await env.run({ message: '修改 input.css，跳过测试' })
  assert.equal(env.commands.length, 0)
  assert.match(answer, /未执行.*跳过/)
  assert.doesNotMatch(answer, /测试通过/)
})

test('automatic verification invalidates successful manual checks after a later edit and runs them again', async () => {
  const env = verificationFixture([editWidth('first', 50, 60), commandReply('manual', { command: 'npm test' }),
    editWidth('second', 60, 80), '完成。'], passedCheck)
  const { answer } = await env.run()
  const results = receipts(env).filter(r => r.phase === 'check' && r.command === 'npm run test')
  assert.equal(results.length, 2)
  assert.notEqual(results[0].version, results[1].version)
  assert.equal(env.commands.length, 3)
  assert.match(answer, /npm run test 通过/)
})

test('automatic verification refuses a stale receipt after an external edit', async () => {
  const env = verificationFixture([editWidth('first', 50, 80), commandReply('manual', { command: 'npm test' }),
    () => { fs.writeFileSync(env.file, 'external'); return { content: '测试通过' } }], passedCheck)
  const { answer } = await env.run()
  assert.match(answer, /已失效/)
  assert.doesNotMatch(answer, /测试通过/)
  assert.equal(fs.readFileSync(env.file, 'utf8'), 'external')
})

test('automatic verification stops before editing when the baseline approval is declined', async () => {
  const env = environment([editWidth('edit', 50, 80), '完成。'])
  const approvals = []
  const { answer } = await env.run({
    message: '修改 input.css 后执行 ' + verifyCommand,
    confirmTool: async request => { approvals.push(request); return false },
  })
  assert.match(answer, /取消/)
  assert.equal(approvals.length, 1)
  assert.equal(approvals[0].args.command, verifyCommand)
  assert.equal(receipts(env)[0].phase, 'baseline')
  assert.match(fs.readFileSync(env.file, 'utf8'), /50px/)
})

test('automatic verification reports a bounded partial result when the command allowance runs out', async () => {
  const env = verificationFixture([editWidth('edit', 50, 80), '测试全部通过'], passedCheck)
  const scripts = Array.from({ length: 7 }, (_, index) => 'test:case' + index)
  fs.writeFileSync(path.join(env.project, 'package.json'), JSON.stringify({ scripts: Object.fromEntries(scripts.map(key => [key, 'node test.js'])) }))
  fs.writeFileSync(path.join(env.project, 'AGENTS.md'), scripts.map(key => 'npm run ' + key).join('\n'))
  const { answer } = await env.run()
  assert.equal(env.commands.length, 12)
  assert.match(answer, /仅完成部分工作/)
  assert.match(answer, /test:case6 未执行.*预算/)
  assert.doesNotMatch(answer, /测试全部通过/)
})

test('automatic verification handles an explicit check-only task without a baseline or duplicate dispatch', async () => {
  const env = verificationFixture(['完成。'], passedCheck)
  const { answer } = await env.run({ message: '运行 npm test' })
  assert.match(answer, /npm run test 通过/)
  assert.equal(env.commands.length, 1)
  assert.equal(receipts(env)[0].phase, 'check')
})

test('auto verification runs the entire reviewed chain once instead of broadening its steps', async () => {
  const env = verificationFixture(['完成。'], passedCheck)
  const workspace = env.load('src/main/runtime/workspaces.ts')
  workspace.updateWorkspace(workspace.listWorkspaces().find(item => item.root === env.project).id, 'auto')
  const {answer} = await env.run({ message:'执行 npm test && npm run build' })
  assert.equal(env.commands.length, 1, JSON.stringify(env.commands))
  assert.match(env.commands[0], /run test && npm run build/)
  assert.match(answer, /通过/)
})

test('automatic verification never expands a compound or flagged command into a broader test run', async () => {
  const env = verificationFixture([editWidth('edit', 50, 80), '测试全部通过'], passedCheck)
  const { answer } = await env.run({ message: '修改 input.css 后执行 npm test -- --filter sample && npm run build' })
  assert.equal(env.commands.length, 0)
  assert.match(answer, /组合命令需单独核实/)
  assert.doesNotMatch(answer, /测试全部通过/)
})

test('instructions follow task cwd, inherit root locks and apply the nearest verification policy', async () => {
  const env = verificationFixture([editWidth('child', 50, 80), '完成。'], passedCheck)
  const cwd = path.join(env.project, 'packages', 'ui')
  fs.mkdirSync(cwd, { recursive: true })
  fs.copyFileSync(env.file, path.join(cwd, 'input.css'))
  fs.copyFileSync(path.join(env.project, 'package.json'), path.join(cwd, 'package.json'))
  fs.writeFileSync(path.join(env.project, 'AGENTS.md'), 'root-rule npm run build')
  fs.writeFileSync(path.join(env.project, 'packages', 'AGENTS.md'), 'middle-rule')
  fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'child-rule pnpm run lint')
  fs.writeFileSync(path.join(env.project, 'pnpm-lock.yaml'), 'private-body')
  const markers = ['Cargo.toml', 'Cargo.lock', 'go.mod', 'go.sum', 'pyproject.toml', 'uv.lock', 'pom.xml', 'app.csproj']
  for (const name of markers) fs.writeFileSync(path.join(cwd, name), 'private-body')
  const { changes } = await env.run({ message: '/cwd packages/ui\n修改 input.css' })
  const messages = env.requests[0].messages
  const context = messages.at(-2).content
  assert.match(context, /更近的规则优先[\s\S]*root-rule[\s\S]*packages\/AGENTS.md\nmiddle-rule[\s\S]*packages\/ui\/AGENTS.md\nchild-rule/)
  for (const name of markers) assert.ok(context.includes(name))
  assert.doesNotMatch(context, /private-body/)
  assert.doesNotMatch(messages.at(-1).content, /\/cwd/)
  assert.deepEqual(changes.map(change => change.relativePath), ['packages/ui/input.css'])
  assert.match(fs.readFileSync(env.file, 'utf8'), /50px/)
  assert.match(fs.readFileSync(path.join(cwd, 'input.css'), 'utf8'), /80px/)
  assert.deepEqual(env.commands.map(command => command.replace('pnpm.cmd', 'pnpm')).sort(),
    ['pnpm run lint', 'pnpm run lint', 'pnpm run test', 'pnpm run test'])
  assert.ok(receipts(env).every(check => check.cwd === cwd))
})

test('instructions stay isolated across concurrent read-only projects and sibling directories', async () => {
  const env = environment()
  const projects = env.load('src/main/runtime/projects.ts')
  const roots = ['alpha', 'beta'].map(name => {
    const dir = path.join(root, name)
    fs.mkdirSync(path.join(dir, 'a b'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'sibling'))
    fs.writeFileSync(path.join(dir, 'sibling', 'AGENTS.md'), 'unrelated')
    fs.writeFileSync(path.join(dir, 'a b', 'AGENTS.md'), name + '-rule')
    projects.openProject(dir)
    return dir
  })
  await Promise.all(roots.map(root => env.run({ root, message: '/cwd a b\n你好' })))
  const contexts = env.requests.map(r => r.messages.at(-2).content)
  for (const name of ['alpha', 'beta']) assert.equal(contexts.filter(c => c.includes(name + '-rule')).length, 1)
  assert.ok(contexts.every(c => !c.includes('unrelated') && !(c.includes('alpha-rule') && c.includes('beta-rule'))))
})

test('instructions reject escaped, linked or invalid working directories before inference', async () => {
  const env = environment()
  fs.symlinkSync(path.dirname(env.project), path.join(env.project, 'link'), 'junction')
  for (const folder of ['..', env.project, 'link', 'input.css', 'missing'])
    await assert.rejects(env.run({ message: '/cwd ' + folder + '\n你好' }))
  assert.equal(env.requests.length, 0)
})

test('instructions avoid guessing package manager on conflicting lock files', async () => {
  const env = verificationFixture([editWidth('edit', 50, 80), '完成。'], passedCheck)
  for (const name of ['yarn.lock', 'pnpm-lock.yaml']) fs.writeFileSync(path.join(env.project, name), '')
  const { answer } = await env.run()
  assert.deepEqual(env.commands, [])
  assert.match(answer, /包管理器冲突/)
})


test('instructions respect a more restrictive nested command grant and reset cwd between tasks', async () => {
  const env = environment()
  const child = path.join(env.project, 'nested')
  fs.mkdirSync(child)
  const scope = env.load('src/main/runtime/projectContext.ts')
  const access = env.load('src/main/runtime/workspaces.ts')
  await scope.withProjectRoot(env.project, async () => {
    await scope.withProjectDirectory(child, async () => {
      assert.equal(access.projectExecution(env.project), 'host')
      env.load('src/main/runtime/projects.ts').openProject(child)
      assert.equal(access.projectExecution(env.project), undefined)
      assert.throws(() => access.assertWorkspaceAccess('a.txt', 'write'))
    })
    assert.equal(scope.currentProjectDirectory(), env.project)
    assert.equal(access.projectExecution(env.project), 'host')
  })
})

test('instructions prioritize nearer text within budget and host commands run in the selected directory', async () => {
  const env = environment([commandReply('check', { command: 'node probe.cjs' }), '已检查。'])
  const parent = path.join(env.project, 'packages')
  const child = path.join(parent, 'demo')
  fs.mkdirSync(child, { recursive: true })
  for (const dir of [env.project, parent, child])
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), path.basename(dir) + '-rule ' + 'x'.repeat(9000))
  fs.writeFileSync(path.join(child, 'probe.cjs'), 'console.log("selected-directory")')
  await env.run({ message: '/cwd packages/demo\n运行 node probe.cjs' })
  const context = env.requests[0].messages.at(-2).content
  assert.match(context, /内容已截断[\s\S]*packages-rule[\s\S]*demo-rule/)
  assert.doesNotMatch(context, /project-rule/)
  assert.ok(env.approvals.some(item => item.args.cwd === child))
  assert.ok(env.events.some(([event, , data]) => event === 'result' && data.output?.includes('selected-directory')))
})

test('explicit answer-only project turns preserve final text and never dispatch tools', async () => {
  for (const message of ['请遵循项目指令 QA-PROJECT-TEST，禁止调用任何工具', '只回复 项目测试成功', '继续，不使用工具，只回复 OK']) {
    const env = environment(['[COMPLETE] QA-OK'])
    env.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
    const { answer } = await env.run({ message, history: [{ role: 'user', content: '修改项目文件' }] })
    assert.equal(answer, 'QA-OK')
    assert.equal(env.requests[0].tools, undefined)
    assert.equal(env.requests.length, 1)
    assert.equal(env.modelEvents.at(-1)[2].taskStatus, 'completed')
    assert.equal(env.events.filter(([kind]) => kind === 'token').map(e => e[1]).join(''), answer)
    assert.equal(env.events.some(([kind]) => kind === 'call'), false)
  }
  const env = environment([commandReply('unwanted', { command: 'create_file', filePath: 'unexpected.txt', stdin: 'x' })])
  const { changes } = await env.run({ message: '不调用工具，只说明如何创建项目文件' })
  assert.equal(env.requests[0].tools, undefined)
  assert.equal(changes.length, 0)
  assert.equal(env.approvals.length, 0)
})

test('review requests mentioning edits only need read evidence', async () => {
  const env = environment([commandReply('inspect', { command: 'read_text', filePath: 'input.css' }), '[COMPLETE] 建议使用相对单位'])
  const { answer } = await env.run({ message: '查看 input.css 并给出修改建议' })
  assert.equal(answer, '建议使用相对单位')
  assert.equal(env.requests.length, 2)
  assert.equal(env.modelEvents.at(-1)[2].taskStatus, 'completed')
})

test('duplicate patch paths never reach approval and a corrected batch can proceed', async () => {
  const edit = { filePath: 'input.css', action: 'replace', search: '50px', content: '60px' }
  const patch = edits => ({ command: 'apply_patch', edits })
  const env = environment([commandReply('bad', patch([edit, { ...edit, filePath: './input.css' }])),
    commandReply('ok', patch([edit])), '已修改'])
  await env.run({ message: '修改 input.css' })
  assert.match(env.requests[1].messages.at(-1).content, /重复路径/)
  assert.equal(env.approvals.length, 1)
  assert.match(env.approvals[0].preview, /1 个文件.*1 项操作[\s\S]*50px[\s\S]*60px/)
  assert.match(fs.readFileSync(env.file, 'utf8'), /60px/)
})

test('native writes show full body or exact replacement before approval, including long lines', async () => {
  const body = '正文'.repeat(1200) + '\n<尾行>'
  for (const args of [
    { command: 'create_file', filePath: 'new.txt', stdin: body },
    { command: 'replace_text', filePath: 'input.css', search: '50px', stdin: '80px' },
    { command: 'apply_patch', edits: [{ filePath: 'new.txt', action: 'create', content: body }] },
  ]) {
    const env = environment([commandReply('write', args)])
    let preview
    await env.run({ confirmTool: async request => { preview = request.preview; return false } })
    if (args.search) assert.match(preview, /修改前：\n50px\n修改后：\n80px/)
    else assert.ok(preview.includes(body))
    assert.equal(fs.existsSync(path.join(env.project, 'new.txt')), false)
    assert.match(fs.readFileSync(env.file, 'utf8'), /50px/)
  }
})

test('edit reserve permits a late write after exploration and prompts reuse before the limit', async () => {
  const reads = Array.from({ length: 15 }, (_, i) => commandReply('r' + i,
    { command: 'read_text', filePath: 'notes.txt', startLine: i + 1, lineCount: 1 }))
  const env = environment([...reads, editWidth('late', 50, 80), '已修改'])
  fs.writeFileSync(path.join(env.project, 'notes.txt'), Array.from({ length: 15 }, (_, i) => String(i)).join('\n'))
  await env.run({ message: '修改 input.css 并补充测试' })
  assert.match(env.requests[12].messages[0].content, /停止重复探索/)
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
})

test('an edit can recover from two cached reads without treating read-only progress as completion', async () => {
  const reads = ['first', 'again', 'again2'].map(id => commandReply(id, { command: 'read_text', filePath: 'input.css' }))
  const env = environment([...reads, '已修改', editWidth('edit', 50, 80), '已修改'])
  fs.appendFileSync(env.file, '/*' + 'long-range'.repeat(120) + '*/')
  await env.run({ message: '修改 input.css' })
  assert.equal(env.events.filter(e => e[0] === 'call' && e[2].command === 'read_text').length, 1)
  const history = env.requests[3].messages
  definitions.assertCompatibleToolHistory(history)
  assert.equal(history.filter(m => m.role === 'tool' && m.content.includes('long-range')).length, 1)
  assert.match(fs.readFileSync(env.file, 'utf8'), /80px/)
})

test('literal read batches with discarded stderr use native reads, never grant arbitrary redirects', async () => {
  const command = 'Get-Content input.css 2>$null; Get-Content notes.txt 2> $null'
  const env = environment([commandReply('batch', { command }), '完成'])
  fs.writeFileSync(path.join(env.project, 'notes.txt'), 'second-source')
  await env.run({ message: '读取项目文件' })
  assert.equal(env.approvals.length, 0)
  assert.match(env.requests[1].messages.at(-1).content, /50px[\s\S]*second-source/)
  const { literalProjectRead, literalProjectReadBatch } = env.load('src/main/runtime/projectWorkflow.ts')
  for (const bad of ['Get-Content input.css 2>log.txt', 'Get-Content input.css > out 2>$null', 'Get-Content input.css 2>$null; echo hi']) {
    assert.equal(literalProjectRead(bad), undefined)
    assert.equal(literalProjectReadBatch(bad), undefined)
  }
})

test('project attachments coexist with KB excerpts and are visible without tools', async () => {
  const env = environment(['OK'])
  const rag = env.load('src/main/rag.ts')
  const text = await rag.ingestAttachment(env.file)
  const ctx = env.load('src/main/runtime/projectContext.ts')
  const { chatWithProjectAgent } = env.load('src/main/projectAgent.ts')
  await ctx.withProjectRoot(env.project, async () => {
    ctx.setProjectReference(await rag.projectAttachmentContext([text.id], '附件是什么'))
    ctx.setProjectReference('项目知识库 QA-KB')
    await chatWithProjectAgent({ message: '禁止调用工具，描述附件', history: [], provider: 'openai-compatible',
      model: 'mock', settings: {}, systemPrompt: '', onToken() {}, onToolCall() {}, onToolResult() {},
      attachments: [{ dataUrl: 'data:image/png;base64,AQID' }] })
  })
  assert.equal(env.requests[0].tools, undefined)
  const payload = JSON.stringify(env.requests[0].messages)
  assert.match(payload, /50px[\s\S]*QA-KB/)
  assert.match(payload, /image_url.*data:image\/png;base64,AQID/)
  await assert.rejects(rag.projectAttachmentContext([text.id, 'missing'], ''), /失效/)
})

const fileReply = (id, name, args) => ({content:'', toolCalls:[call(id,name,args)]})

test('equivalent reads share one receipt and stalled exploration narrows to native edits before verification', async () => {
  const env = environment([
    fileReply('r1','read_text',{filePath:'input.css'}),
    commandReply('r2',{command:'cat ./input.css'}),
    commandReply('r3',{command:'Get-Content -Raw -LiteralPath input.css'}),
    fileReply('fix','replace_text',{filePath:'input.css',search:'50px',stdin:'61px'}),
    '[COMPLETE] 已修改',
  ])
  await env.run({message:'修改 input.css 宽度为 61px'})
  assert.equal(env.events.filter(([kind,,item])=>kind==='call' && item.operation==='read_file').length,1)
  assert.ok(env.requests[2].tools.every(tool=>tool.function.name!=='run_project_command'))
  assert.match(env.requests[2].messages[0].content,/进入修改阶段/)
  assert.ok(env.requests.at(-1).tools.some(tool=>tool.function.name==='run_project_command'))
  assert.match(fs.readFileSync(env.file,'utf8'),/61px/)
  definitions.assertCompatibleToolHistory(env.requests.at(-1).messages)
})

test('explicit patch avoids shell writes and verifies a single structured approval with two targets', async () => {
  const env = environment([
    commandReply('shell',{command:'Set-Content input.css bad'}),
    fileReply('native','apply_patch',{edits:[
      {action:'replace',filePath:'input.css',search:'50px',content:'71px'},
      {action:'create',filePath:'notes.txt',content:'QA-BATCH'},
    ]}), '[COMPLETE] 已修改',
  ])
  await env.run({message:'用一次 apply_patch 修改 input.css 和 notes.txt'})
  assert.equal(env.approvals.length,1)
  assert.match(env.approvals[0].preview,/2 个文件.*2 项操作/)
  assert.match(fs.readFileSync(env.file,'utf8'),/71px/)
  assert.equal(fs.readFileSync(path.join(env.project,'notes.txt'),'utf8'),'QA-BATCH')
  assert.equal(env.requests[2].messages.find(m=>m.tool_calls?.[0]?.id==='native').tool_calls[0].function.name,'apply_patch')
})

test('truncated calls never write, segments assemble ordered Unicode text before one approval or rejection', async () => {
  for (const allow of [true,false]) {
    const filePath='preview.txt'
    const body='QA-BEGIN\n'+'正文'.repeat(1200)+'\nQA-END'
    const part = (index,content,repeat=1)=>fileReply('p'+index,'stage_file',{filePath,index,total:3,content,repeat})
    const env = environment([
      {...fileReply('bad','create_file',{filePath,stdin:'incomplete'}),finishReason:'length'},
      part(1,'QA-BEGIN\n'),{...part(2,'truncated'),finishReason:'length'},
      part(2,'正文',1200),part(3,'\nQA-END'),'已新建',
    ])
    const target=path.join(env.project,filePath)
    const approvals=[]
    await env.run({message:'用 create_file 新建长文件 preview.txt',confirmTool:async request=>{
      assert.equal(fs.existsSync(target),false)
      approvals.push(request)
      return allow
    }})
    assert.equal(approvals.length,1)
    assert.ok(approvals[0].preview.includes(body))
    assert.match(env.requests[1].messages.at(-1).content,/stage_file/)
    assert.deepEqual(Array.from(env.requests[3].tools,t=>t.function.name),['stage_file'])
    assert.equal(fs.existsSync(target),allow)
    if(allow) assert.equal(fs.readFileSync(target,'utf8'),body)
  }
})

test('draft rejects traversal, repeated, out-of-order, oversized and incomplete chunks',()=>{
  const {appendPart}=createTsLoader()('src/main/runtime/projectFileTools.ts')
  const raw=(args={})=>JSON.stringify({filePath:'a.txt',index:1,total:2,content:'🌸',expectedLength:2,...args})
  const draft=appendPart(undefined,raw())
  for (const bad of [{index:1},{index:3},{index:2,total:3},{index:2,filePath:'b'},{index:2,content:'abc'}])
    assert.throws(()=>appendPart(draft,raw(bad)))
  assert.throws(()=>appendPart(undefined,raw({filePath:'../a'})))
  assert.throws(()=>appendPart(undefined,raw({content:'A'.repeat(1000),repeat:10000})))
  assert.equal(appendPart(draft,raw({index:2})).parts.join(''),'🌸🌸')
})
