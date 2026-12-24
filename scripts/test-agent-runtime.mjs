import test from 'node:test'
import assert from 'node:assert/strict'
import { createTsLoader } from './lib/load-typescript.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const load = createTsLoader()
const { AgentRuntime, newRun, validBatch } = load('src/main/runtime/agentRuntime.ts')
const call = (id, args = { filePath: 'a', content: 'one' }, name = 'write_file') =>
  ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })
const limits = { rounds: 2, calls: 2 }

test('one receipt per attempt, stable IDs across persisted retries and no repeated writes', async () => {
  const runtime = new AgentRuntime(newRun())
  const writes = []
  const invoke = async args => { writes.push(args); return 'ok' }
  assert.ok(runtime.nextRound(limits))
  const first = await runtime.dispatch(call('a'), limits, invoke)
  const resumed = new AgentRuntime(JSON.parse(JSON.stringify(runtime.state)))
  assert.ok(resumed.nextRound(limits))
  assert.equal((await resumed.dispatch(call('a'), limits, invoke)).status, 'duplicate')
  assert.equal((await resumed.dispatch(call('b', { content: 'one', filePath: 'a' }), limits, invoke)).status, 'duplicate')
  assert.equal(writes.length, 1)
  assert.equal(first.stepId, resumed.state.steps[0].stepId)
  assert.equal(new Set(resumed.state.steps.map(step => step.stepId)).size, 3)
  assert.equal(resumed.state.calls, 1)
  assert.equal(resumed.nextRound(limits), false)
})

test('malformed batches, incomplete JSON and cancelled or timed-out execution fail closed', async () => {
  assert.equal(validBatch([call('x'), call('x')]), false)
  const controller = new AbortController()
  const runtime = new AgentRuntime(newRun(), controller.signal)
  let count = 0
  const bad = call('bad')
  bad.function.arguments = '{"unfinished":'
  assert.equal((await runtime.dispatch(bad, limits, async () => count++)).status, 'invalid')
  assert.equal(count, 0)
  const never = async () => new Promise(() => {})
  const result = await runtime.dispatch(call('timeout'), limits, never, { timeoutMs: 10 })
  assert.equal(result.status, 'timeout')
  const pending = runtime.dispatch(call('stop', { filePath: 'b' }), limits, never)
  setImmediate(() => controller.abort(new Error('stop')))
  await assert.rejects(pending, /stop/)
  assert.equal(runtime.state.steps.at(-1).status, 'cancelled')
})

const definitions = load('src/main/openaiCompatible.ts')
test('provider schemas reflect runtime validation', () => {
  const { toolSchemas } = load('src/main/tools/schemas.ts')
  for (const { function: fn } of definitions.OPENAI_COMPATIBLE_TOOLS) {
    assert.deepEqual(Object.keys(fn.parameters.properties), Object.keys(toolSchemas[fn.name].shape))
  }
  const read = definitions.OPENAI_COMPATIBLE_TOOLS.find(t => t.function.name === 'read_file')
  const limit = read.function.parameters.properties.limit.maximum
  assert.equal(limit, 1000)
  assert.equal(toolSchemas.read_file.safeParse({ filePath: 'a', limit: limit + 1 }).success, false)
})

const noop = () => {}
test('finished SSE with a truncated argument object cannot reach a tool', async () => {
  const fragment = { index: 0, id: 'cut', function: { name: 'write_file', arguments: '{"content":"part' } }
  const frame = { choices: [{ delta: { tool_calls: [fragment] }, finish_reason: 'tool_calls' }] }
  const local = createTsLoader({}, { TextDecoder, fetch: async () =>
    new Response('data: ' + JSON.stringify(frame) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } }) })
  const reply = await local('src/main/openaiCompatible.ts').invokeOpenAICompatibleChat({
    settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' }, model: 'mock',
    messages: [{ role: 'user', content: 'write' }], tools: definitions.OPENAI_COMPATIBLE_TOOLS, onProjectProgress: noop,
  })
  const runtime = new AgentRuntime(newRun())
  const result = await runtime.dispatch(reply.toolCalls[0], limits, () => assert.fail('unexpected write'))
  assert.equal(result.status, 'invalid')
  assert.equal(runtime.state.calls, 0)
})

test('denial, budget exhaustion and failed checkpoints prevent execution', async () => {
  const runtime = new AgentRuntime(newRun())
  let count = 0
  const invoke = async () => count++
  assert.equal((await runtime.dispatch(call('a'), limits, invoke, { authorize: () => 'denied' })).status, 'denied')
  assert.equal((await runtime.dispatch(call('b'), { ...limits, calls: 0 }, invoke)).status, 'budget')
  await assert.rejects(runtime.dispatch(call('c'), limits, invoke, {
    before: async () => { throw new Error('checkpoint failed') },
  }), /checkpoint failed/)
  assert.equal(count, 0)
})

test('after a model failure, a restored workflow rejects a new ID for a completed write', async () => {
  const { newWorkflow, runWorkflow } = load('src/main/runtime/taskWorkflow.ts')
  const state = { ...newWorkflow(), phase: 'working' }
  let saved, writes = 0, round = 0
  const host = {
    ready: noop, validateTool: noop, check: () => [], recordTool: noop, event: noop, deliver: noop,
    limits: () => ({ calls: 4, rounds: 4, searches: 1, qualityRetries: 0 }),
    save: async current => { saved = JSON.parse(JSON.stringify(current)) },
    execute: async () => { writes++; return 'ok' },
    model: async () => {
      round++
      if (round === 2) throw new Error('connection lost')
      return round === 4 ? { content: 'done', toolCalls: [] } : { content: '', toolCalls: [call(String(round))] }
    },
  }
  await assert.rejects(runWorkflow(state, host), /connection lost/)
  assert.equal(await runWorkflow(saved, host), 'done')
  assert.equal(writes, 1)
  assert.deepEqual(saved.steps.map(step => step.status), ['completed', 'duplicate'])
})

test('local calls get paired tool IDs and truncated Ollama replies are never executed', async () => {
  let executions = 0
  const reply = { content: '', tool_calls: [{ name: 'write_file', args: { filePath: 'a', content: 'one' } }] }
  const replies = [structuredClone(reply), null, { ...reply, response_metadata: { done_reason: 'length' } }]
  class Ollama {
    bindTools() { return this }
    async invoke(messages) {
      const next = replies.shift()
      if (next) return next
      assert.ok(messages.at(-1).tool_call_id)
      assert.equal(messages.at(-1).tool_call_id, messages.at(-2).tool_calls[0].id)
      return { content: 'done' }
    }
  }
  const local = createTsLoader({
    electron: { app: { getPath: () => os.tmpdir(), isPackaged: true } },
    '@langchain/ollama': { ChatOllama: Ollama },
    './tools': { allTools: [{ name: 'write_file' }] }, './rag': {},
    './tools/policy': { summarizeToolPolicies: () => '' },
    './runtime/trace': { recordTrace: noop },
    './runtime/logger': { writeAppLog: noop },
    './runtime/ToolExecutor': { executeTool: async () => { executions++; return { result: 'ok' } } },
  })
  const { chatWithAgent } = local('src/main/agent.ts')
  const run = () => chatWithAgent([], '执行下一步', noop, noop, noop, undefined, null, undefined,
    { provider: 'ollama', model: 'mock', webOnly: true })
  assert.equal(await run(), 'done')
  await assert.rejects(run(), /不完整/)
  assert.equal(executions, 1)
})

for (const scenario of ['completed', 'failed', 'cancelled']) {
  test('chat, project and workflow replay the same ' + scenario + ' trajectory', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-runtime-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const steps = []
    let requests, executions
    const execute = async () => {
      executions++
      if (scenario === 'failed') throw new Error('mock failure')
      return { status: scenario, result: 'ok', output: 'ok', exitCode: 0, durationMs: 1 }
    }
    const model = async () => {
      const next = requests.shift()
      return next ? { toolCalls: [next], content: '' } : { toolCalls: [], content: 'done' }
    }
    const local = createTsLoader({
      electron: { app: { getPath: () => path.join(root, 'data'), getAppPath: () => process.cwd(), isPackaged: true } },
      './tools': { allTools: [{ name: 'write_file' }] }, './rag': {},
      './tools/policy': { summarizeToolPolicies: () => '' },
      './runtime/trace': { createTraceId: () => 'test', recordTrace: noop },
      './runtime/logger': { writeAppLog: (_, scope, msg, receipt) => {
        if (scope === 'project-tool' || scope === 'chat-tool') steps.push(receipt)
      } },
      './openaiCompatible': { ...definitions, invokeOpenAICompatibleChat: model },
      './runtime/ToolExecutor': { executeTool: execute },
      './runtime/projectCommandRunner': { runProjectCommand: execute },
    })
    const agent = local('src/main/agent.ts')
    agent.applyModelSettings({ agentProvider: 'openai-compatible' })
    const project = path.join(root, 'project')
    fs.mkdirSync(project)
    const grant = local('src/main/runtime/projects.ts').openProject(project)
    local('src/main/runtime/workspaces.ts').updateWorkspace(grant.id, { allowWrite: true, allowDelete: true, execution: 'host' })
    const { withProjectRoot } = local('src/main/runtime/projectContext.ts')
    const { newWorkflow, runWorkflow } = local('src/main/runtime/taskWorkflow.ts')
    const chat = () => agent.chatWithAgent([], '执行下一步', noop, noop, noop)
    for (const entry of ['chat', 'project', 'task']) {
      steps.length = executions = 0
      requests = (scenario === 'failed' ? ['a'] : ['a', 'b']).map(id => entry === 'project'
        ? call(id, { command: 'create_file', filePath: 'a', stdin: 'one' }, 'run_project_command') : call(id))
      if (entry === 'chat') await chat()
      if (entry === 'project') await withProjectRoot(project, chat)
      if (entry === 'task') {
        const state = { ...newWorkflow(), phase: 'working' }
        const run = runWorkflow(state, { model, execute, ready: noop, save: noop, validateTool: noop,
          limits: () => ({ calls: 4, rounds: 4, searches: 1, qualityRetries: 0 }),
          check: () => [], recordTool: noop, event: noop, deliver: noop })
        if (scenario === 'cancelled') await assert.rejects(run, { code: 'TOOL_CANCELLED' })
        else await run
        steps.push(...state.steps)
      }
      assert.equal(executions, 1, entry)
      assert.deepEqual(steps.map(s => s.status), scenario === 'completed' ? ['completed', 'duplicate'] : [scenario], entry)
      assert.equal(steps[0].callId, 'a')
      if (scenario === 'cancelled') assert.equal(requests.length, 1, entry)
    }
  })
}

test('simultaneous conversations isolate routes, credentials and thinking across awaits', async () => {
  const requests = []
  const local = createTsLoader({
    electron: { app: { getPath: () => os.tmpdir(), isPackaged: true } },
    './tools': { allTools: [] }, './rag': {}, './runtime/ToolExecutor': {},
    './openaiCompatible': {
      buildCompatibleUserContent: text => text,
      streamOpenAICompatibleChat: async ({ settings, model, thinkingLevel }) => {
        requests.push([settings.apiKey, model, thinkingLevel])
        return 'done'
      },
    },
  })
  const agent = local('src/main/agent.ts')
  const onlineProfiles = ['one', 'two'].map((id, i) => ({
    id, name: id, provider: 'Custom', apiKey: id, baseUrl: 'https://example.invalid/' + id,
    models: ['same'], modelConfigs: { same: { thinking: i ? 'low' : 'high' } },
  }))
  agent.applyModelSettings({ chatModel: 'default', onlineProfiles })
  const run = profileId => agent.withConversationModel({ provider: 'openai-compatible', model: 'same', profileId }, async () => {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(agent.getChatModel(), 'same')
    assert.equal(agent.getAgentModel(), 'same')
    assert.equal(agent.getRagModel(), 'same')
    assert.equal(agent.describeRouteModel('chat'), profileId + ' · same')
    assert.equal(agent.getModelSettingsSnapshot().activeOnlineProfileId, profileId)
    await agent.chatStream([], '你好', () => {})
  })
  await Promise.all([run('one'), run('two'), agent.withConversationModel({ provider: 'ollama', model: 'A' }, async () => {
    await Promise.resolve()
    assert.equal(agent.getAgentModel(), 'A')
    assert.equal(agent.getAgentProvider(), 'ollama')
  })])
  assert.deepEqual(requests.sort(), [['one', 'same', 'high'], ['two', 'same', 'low']])
  assert.throws(() => run('removed'), /重新选择/)
  assert.equal(agent.getChatModel(), 'default')
})
