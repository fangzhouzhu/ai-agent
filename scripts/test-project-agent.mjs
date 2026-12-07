import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-project-agent-'))
let sequence = 0
after(() => { assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep)); fs.rmSync(root, { recursive: true, force: true }) })
const definitions = createTsLoader()('src/main/openaiCompatible.ts')
const call = (name, args) => ({ content: '', toolCalls: [{ id: `call_${sequence++}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] })

function environment(respond, overrides = {}) {
  const dir = path.join(root, String(sequence++)), project = path.join(dir, 'project')
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(project, 'input.css'), '.composer { width: 800px; }\n')
  fs.writeFileSync(path.join(project, 'AGENTS.md'), 'Use CSS for input dimensions. Preserve existing changes.')
  const events = [], requests = []
  const load = createTsLoader({
    electron: { app: { getPath: () => path.join(dir, 'data'), getAppPath: () => dir, isPackaged: true } },
    '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: args => handler(config.schema.parse(args)) }) },
    './trace': { createTraceId: () => 'test', recordTrace: () => {}, previewTraceValue: value => String(value) },
    './openaiCompatible': { ...definitions, invokeOpenAICompatibleChat: async options => { requests.push(options); return respond(options, project) } },
    ...overrides,
  })
  const projects = load('src/main/runtime/projects.ts')
  projects.openProject(project)
  const context = load('src/main/runtime/projectContext.ts')
  const runner = load('src/main/projectAgent.ts')
  const options = {
    history: [], message: '将系统的输入框窗口宽度设置为400x', systemPrompt: '', provider: 'openai-compatible', model: 'mock',
    settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' }, attachments: [],
    onToken: text => events.push(['token', text]), onToolCall: (name, args) => events.push(['call', name, args]),
    onToolResult: (name, result) => events.push(['result', name, result]), confirmTool: async () => true,
  }
  return { project, load, context, runner, options, events, requests, run: extra => context.withProjectRoot(project, () => runner.chatWithProjectAgent({ ...options, ...extra })) }
}

test('dimension request reaches real project edits, recovers from answer-only output and reads back changed file', async () => {
  let round = 0
  const env = environment((options, project) => {
    assert.ok(!options.tools.some(tool => tool.function.name === 'calculator'))
    assert.match(options.messages[0].content, /400px/)
    assert.ok(options.messages.some(item => item.role === 'tool' && String(item.content).includes('Use CSS')))
    if (round++ === 0) return { content: '将宽度设置为400，即400像素。', toolCalls: [] }
    if (round === 2) { assert.match(options.messages.at(-1).content, /尚未执行/); return call('read_file', { filePath: 'input.css' }) }
    if (round === 3) return call('replace_in_file', { filePath: 'input.css', searchText: '800px', replaceText: '400px' })
    assert.match(fs.readFileSync(path.join(project, 'input.css'), 'utf8'), /400px/)
    assert.ok(options.messages.some(item => item.role === 'tool' && String(item.content).includes('width: 400px')))
    return { content: '已修改 input.css，输入框宽度为400px；已回读，未运行构建。', toolCalls: [] }
  })
  assert.match(await env.run(), /已修改 input.css/)
  assert.equal(env.events.filter(item => item[0] === 'call' && item[1] === 'calculator').length, 0)
  assert.ok(env.events.filter(item => item[0] === 'call' && item[1] === 'read_file').length >= 3)
})

test('a model that only repeats the request cannot report successful completion', async () => {
  const env = environment(() => ({ content: '已修改完成，宽度400px。', toolCalls: [] }))
  const answer = await env.run()
  assert.match(answer, /本轮未修改项目文件/)
  assert.doesNotMatch(answer, /已修改完成/)
  assert.equal(env.requests.length, 3)
  assert.match(fs.readFileSync(path.join(env.project, 'input.css'), 'utf8'), /800px/)
})

test('ENOENT automatically searches actual project filenames and resumes edits on the real path', async () => {
  let round = 0
  const env = environment(options => {
    if (round++ === 0) return call('read_file', { filePath: 'src\\renderer\\componentsHome\\defaultWindow\\default.tsx' })
    if (round === 2) {
      assert.ok(options.messages.some(item => item.role === 'tool' && String(item.content).includes('componentsHome') && String(item.content).includes('defaultWindow.tsx')))
      return call('read_file', { filePath: 'src/renderer/componentsHome/defaultWindow.tsx' })
    }
    if (round === 3) return call('replace_in_file', { filePath: 'src/renderer/componentsHome/defaultWindow.tsx', searchText: '800px', replaceText: '400px' })
    return { content: '已在真实文件中将输入框宽度修改为400px。', toolCalls: [] }
  })
  const folder = path.join(env.project, 'src/renderer/componentsHome')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'defaultWindow.tsx'), 'export const width = "800px";')
  assert.match(await env.run(), /真实文件/)
  assert.match(fs.readFileSync(path.join(folder, 'defaultWindow.tsx'), 'utf8'), /400px/)
  assert.ok(env.events.some(item => item[0] === 'call' && item[1] === 'search_files' && item[2].keyword === 'defaultWindow'))
})

test('repeated missing paths do not cause unbounded recovery searches or change unrelated files', async () => {
  let round = 0
  const env = environment(() => round++ < 3 ? call('read_file', { filePath: 'missing/component.tsx' }) : { content: '无法定位。', toolCalls: [] })
  assert.match(await env.run(), /未修改项目文件/)
  assert.equal(env.events.filter(item => item[0] === 'call' && item[1] === 'search_files').length, 2)
  assert.match(fs.readFileSync(path.join(env.project, 'input.css'), 'utf8'), /800px/)
})

test('truncated project output gets a larger budget and resumes real edits instead of reporting completion', async () => {
  let round = 0
  const env = environment(options => {
    if (round++ === 0) { assert.equal(options.maxTokens, 4096); return { content: '', toolCalls: [], finishReason: 'length' } }
    assert.equal(options.maxTokens, 8192)
    if (round === 2) return call('read_file', { filePath: 'input.css' })
    if (round === 3) return call('replace_in_file', { filePath: 'input.css', searchText: '800px', replaceText: '400px' })
    return { content: '已修改并回读 input.css。', toolCalls: [], finishReason: 'stop' }
  })
  assert.match(await env.run(), /已修改并回读/)
  assert.match(fs.readFileSync(path.join(env.project, 'input.css'), 'utf8'), /400px/)
})

test('persistent truncation reports the actual blocker with bounded retries', async () => {
  const env = environment(() => ({ content: '', toolCalls: [], finishReason: 'length' }))
  assert.match(await env.run(), /输出达到长度上限/)
  assert.equal(env.requests.length, 3)
})

test('identical failed tool requests stop before another execution and explain missing arguments', async () => {
  const env = environment(() => call('replace_in_file', { filePath: 'input.css', lineNumber: 1, position: 'before', text: '// width 400px' }))
  const answer = await env.run()
  assert.match(answer, /重复提交相同的失败请求/)
  assert.match(answer, /searchText：缺少必填参数/)
  assert.match(answer, /replaceText：缺少必填参数/)
  assert.equal(env.events.filter(item => item[0] === 'call' && item[1] === 'replace_in_file').length, 1)
  assert.equal(env.requests.length, 2)
  assert.match(fs.readFileSync(path.join(env.project, 'input.css'), 'utf8'), /800px/)
})

test('corrected arguments can proceed after validation failure', async () => {
  let round = 0
  const env = environment(options => {
    if (round++ === 0) return call('replace_in_file', { filePath: 'input.css', text: 'width: 400px' })
    if (round === 2) {
      assert.ok(options.messages.some(item => item.role === 'tool' && String(item.content).includes('searchText：缺少必填参数')))
      return call('read_file', { filePath: 'input.css' })
    }
    if (round === 3) return call('replace_in_file', { filePath: 'input.css', searchText: '800px', replaceText: '400px' })
    return { content: '已更正参数并修改文件。', toolCalls: [] }
  })
  assert.match(await env.run(), /已更正参数/)
  assert.match(fs.readFileSync(path.join(env.project, 'input.css'), 'utf8'), /400px/)
})

test('changing irrelevant fields cannot cause unbounded retries against one target', async () => {
  let line = 0
  const env = environment(() => call('replace_in_file', { filePath: 'input.css', lineNumber: ++line, position: 'before', text: '// width 400px' }))
  assert.match(await env.run(), /反复失败/)
  assert.equal(env.requests.length, 3)
  assert.equal(env.events.filter(item => item[0] === 'call' && item[1] === 'replace_in_file').length, 3)
})

test('malformed JSON arguments also have bounded retries', async () => {
  const env = environment(() => ({ content: '', toolCalls: [{ id: 'bad', type: 'function', function: { name: 'replace_in_file', arguments: '{broken' } }] }))
  assert.match(await env.run(), /反复提交无效工具参数/)
  assert.equal(env.requests.length, 3)
})

test('successful creation invalidates stale read failures before automatic readback', async () => {
  let round = 0
  const env = environment(() => {
    if (round++ === 0) return call('read_file', { filePath: 'created.ts' })
    if (round === 2) return call('write_file', { filePath: 'created.ts', content: 'export const width = 400;\n' })
    return { content: '已创建并回读文件。', toolCalls: [] }
  })
  assert.match(await env.run(), /已创建并回读/)
  assert.ok(env.events.some(item => item[0] === 'result' && item[1] === 'read_file' && item[2].includes('export const width = 400')))
})

test('compatible client sends explicit project budget and preserves API finish reason', async () => {
  let body
  const load = createTsLoader({}, { fetch: async (_url, request) => {
    body = JSON.parse(request.body)
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '' } }] }), { status: 200 })
  } })
  const client = load('src/main/openaiCompatible.ts')
  const result = await client.invokeOpenAICompatibleChat({ settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' }, model: 'mock', messages: [{ role: 'user', content: '编辑文件' }], maxTokens: 8192 })
  assert.equal(body.max_tokens, 8192)
  assert.equal(result.finishReason, 'length')
})

test('chat agent entry point routes project requests into the project loop before keyword pre-calls', async () => {
  const env = environment(() => ({ content: '已修改完成。', toolCalls: [] }))
  const { chatWithAgent } = env.load('src/main/agent.ts')
  const answer = await env.context.withProjectRoot(env.project, () => chatWithAgent(
    [], '修改天气组件的输入框，宽度设置为400px', env.options.onToken,
    env.options.onToolCall, env.options.onToolResult, undefined, undefined,
    env.options.confirmTool, { provider: 'openai-compatible', model: 'mock' },
  ))
  assert.match(answer, /未修改项目文件/)
  assert.equal(env.events.some(item => item[0] === 'call' && item[1] === 'get_weather_current'), false)
  assert.equal(env.requests.length, 3)
})

test('unrelated calculator calls are rejected and cannot substitute for project modifications', async () => {
  let round = 0
  const env = environment(options => {
    if (round++ === 0) return call('calculator', { expression: '400*400' })
    assert.ok(options.messages.some(item => item.role === 'tool' && String(item.content).includes('不可使用工具：calculator')))
    return { content: '400*400=160000，已完成。', toolCalls: [] }
  })
  assert.match(await env.run(), /未修改项目文件/)
})

test('user cancellation and project boundaries retain existing file safety', async () => {
  const cancelled = environment(() => call('write_file', { filePath: 'input.css', content: 'changed' }))
  assert.match(await cancelled.run({ confirmTool: async () => false }), /未修改项目文件.*已取消/s)
  assert.match(fs.readFileSync(path.join(cancelled.project, 'input.css'), 'utf8'), /800px/)
  const outside = environment(() => call('write_file', { filePath: '../outside.css', content: 'changed' }))
  assert.match(await outside.run(), /未修改项目文件.*超出当前项目/s)
  assert.equal(fs.existsSync(path.join(outside.project, '..', 'outside.css')), false)
})

test('read-only questions do not force writes, and continued modification requests retain intent', async () => {
  const env = environment(() => ({ content: '已检查当前项目目录。', toolCalls: [] }))
  assert.equal(await env.run({ message: '解释这个项目的目录结构' }), '已检查当前项目目录。')
  assert.equal(env.runner.isProjectEditRequest('继续', [{ role: 'user', content: env.options.message }]), true)
  assert.equal(env.runner.isProjectEditRequest('如何将宽度设置为400px'), false)
  assert.equal(env.runner.isProjectEditRequest('按钮+没有居中'), true)
  const signal = AbortSignal.abort()
  await assert.rejects(env.run({ signal }), /abort/i)
})

test('Ollama project loop also uses real file tools and readback', async () => {
  let round = 0
  class FakeOllama {
    bindTools(tools) { assert.ok(!tools.some(tool => tool.name === 'calculator')); return this }
    async invoke(messages) {
      if (round++ === 0) return { content: '', tool_calls: [{ id: 'read', name: 'read_file', args: { filePath: 'input.css' } }] }
      if (round === 2) return { content: '', tool_calls: [{ id: 'edit', name: 'replace_in_file', args: { filePath: 'input.css', searchText: '800px', replaceText: '400px' } }] }
      assert.ok(messages.some(item => typeof item.content === 'string' && item.content.includes('width: 400px')))
      return { content: '已修改并回读 input.css。', tool_calls: [] }
    }
  }
  const env = environment(() => { throw Error('Unexpected online provider') }, { '@langchain/ollama': { ChatOllama: FakeOllama } })
  assert.match(await env.run({ provider: 'ollama' }), /已修改并回读/)
  assert.match(fs.readFileSync(path.join(env.project, 'input.css'), 'utf8'), /400px/)
})
