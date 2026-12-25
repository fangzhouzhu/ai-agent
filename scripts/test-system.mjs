import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-system-check-'))
const stores = []
after(() => {
  for (const store of stores) store.closeConversationStore()
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep))
  fs.rmSync(root, { recursive: true, force: true })
})
let sequence = 0
const tick = () => new Promise(resolve => setImmediate(resolve))
async function until(check) {
  for (let i = 0; i < 100; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)) }
  assert.ok(check(), 'Expected state was not reached')
}
function environment(overrides = {}) {
  const dir = path.join(root, String(sequence++))
  fs.mkdirSync(dir)
  const events = []
  const webContents = Object.assign(new EventEmitter(), { id: sequence, isDestroyed: () => false,
    send: (channel, data) => events.push({ channel, data }) })
  const mocks = {
    electron: { app: { getPath: () => dir }, BrowserWindow: { getAllWindows: () => [{ webContents }] } },
    './runtime/logger': { writeAppLog: () => {} },
    './tools/policy': { getDefaultArtifactDir: () => path.join(dir, 'artifacts') },
    '../tools/policy': { toolPolicies: { write_file: { displayName: '写入文件', requiresConfirmation: true } } },
    '../tools': { allTools: [] },
    // These tests use fake tools without filesystem behavior. Real workspace
    // and revision integration is covered by test-file-safety.mjs.
    './fileOperations': { prepareFileOperation: () => null, validateFileOperation: () => {}, withFileOperationLock: work => work() },
    './agent': { withConversationModel: (_, run) => run(), getAgentProvider: () => 'openai-compatible', getAgentModel: () => 'mock', getModelSettingsSnapshot: () => ({}), getOnlineSettings: () => ({ baseUrl: 'https://mock.invalid', apiKey: 'mock' }) },
    ...overrides,
  }
  const load = createTsLoader(mocks)
  stores.push(load('src/main/storage.ts'))
  return { dir, events, webContents, load }
}

test('failed disk write keeps committed configuration and clears speculative cache', async () => {
  let fail = false
  const fakeFs = { ...fs, promises: { ...fs.promises, writeFile: (...args) => fail ? Promise.reject(new Error('disk full')) : fs.promises.writeFile(...args) } }
  const { load } = environment({ fs: fakeFs, 'node:fs': fakeFs })
  const store = load('src/main/storage.ts')
  await store.saveModelSettings({ chatModel: 'old' })
  fail = true
  await assert.rejects(store.saveModelSettings({ chatModel: 'new' }), /disk full/)
  assert.equal(store.getModelSettings().chatModel, 'old')
  fail = false
  await store.saveModelSettings({ agentModel: 'independent-update' })
  assert.equal(store.getModelSettings().chatModel, 'old', 'A later patch must not resurrect a failed patch')
  await store.saveModelSettings({ chatModel: 'recovered' })
  assert.equal(store.getModelSettings().chatModel, 'recovered')
})

test('concurrent settings patches are retained and corrupt JSON recovers previous version', async () => {
  const { dir, load } = environment()
  const store = load('src/main/storage.ts')
  await Promise.all([store.saveModelSettings({ chatModel: 'one' }), store.saveModelSettings({ agentModel: 'two' })])
  assert.equal(store.getModelSettings().chatModel, 'one')
  assert.equal(store.getModelSettings().agentModel, 'two')
  await store.saveModelSettings({ chatModel: 'three' })
  fs.writeFileSync(path.join(dir, 'ai-agent/settings.json'), '{corrupt')
  assert.equal(store.getModelSettings().chatModel, 'one')
})

test('atomic replacement failure leaves original file intact', async () => {
  let fail = false
  const fakeFs = { ...fs, promises: { ...fs.promises, rename: (from, to) => fail && to.endsWith('settings.json')
    ? Promise.reject(new Error('rename failed')) : fs.promises.rename(from, to) } }
  const { load } = environment({ fs: fakeFs, 'node:fs': fakeFs })
  const store = load('src/main/storage.ts')
  await store.saveModelSettings({ chatModel: 'old' })
  fail = true
  await assert.rejects(store.saveModelSettings({ chatModel: 'new' }), /rename failed/)
  assert.equal(store.getModelSettings().chatModel, 'old')
})

test('backup export drains queued settings writes before taking the snapshot', async () => {
  const { load } = environment()
  const store = load('src/main/storage.ts')
  const write = store.saveModelSettings({ chatModel: 'queued-model' })
  const backup = await store.createBackupSnapshot()
  await write
  const settings = backup.files.find(file => file.relativePath === 'settings.json')
  assert.equal(JSON.parse(Buffer.from(settings.dataBase64, 'base64')).chatModel, 'queued-model')
})

test('backup excludes settings credentials and previous revisions without changing live settings', async () => {
  const { load } = environment()
  const store = load('src/main/storage.ts')
  await store.saveModelSettings({ online: { apiKey: 'test-secret-one' }, chatModel: 'keep-model' })
  await store.saveModelSettings({ onlineProfiles: [{ id: 'test', apiKey: 'test-secret-two' }], wechatBot: { token: 'test-binding-secret', status: 'bound' } })
  const backup = await store.createBackupSnapshot()
  assert.ok(!backup.files.some(file => file.relativePath === 'settings.json.bak'))
  const data = Buffer.from(backup.files.find(file => file.relativePath === 'settings.json').dataBase64, 'base64').toString()
  assert.ok(!data.includes('test-secret'))
  assert.ok(!data.includes('test-binding-secret'))
  assert.equal(JSON.parse(data).chatModel, 'keep-model')
  assert.equal(JSON.parse(data).wechatBot.status, 'unbound')
  assert.equal(store.getModelSettings().online.apiKey, 'test-secret-one')
})

test('restore drains previously admitted writes while blocking new writes', async () => {
  const { load } = environment()
  const store = load('src/main/storage.ts')
  const write = store.saveModelSettings({ chatModel: 'queued-original' })
  const restore = store.restoreBackupSnapshot(snapshot())
  await assert.rejects(store.saveModelSettings({ chatModel: 'late-write' }))
  const restored = await restore
  await write
  assert.equal(JSON.parse(fs.readFileSync(path.join(restored.previousDataPath, 'settings.json'))).chatModel, 'queued-original')
  assert.equal(store.getModelSettings().chatModel, 'restored')
})

test('legacy per-tool overrides are ignored and per-tool configuration functions are removed', () => {
  const { dir, load } = environment()
  fs.mkdirSync(path.join(dir, 'ai-agent'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'ai-agent/tool-policies.json'), JSON.stringify({ read_file: { requiresConfirmation: true } }))
  const policy = load('src/main/tools/policy.ts')
  assert.equal(policy.toolPolicies.read_file.requiresConfirmation, false)
  assert.equal(policy.updateToolPolicies, undefined)
  assert.equal(policy.updateToolPolicy, undefined)
})

test('knowledge repository replacement failure retains the existing document index', () => {
  let fail = false
  const fakeFs = { ...fs, renameSync: (from, to) => {
    if (fail && to.endsWith('knowledge-bases.json')) throw new Error('disk failure')
    fs.renameSync(from, to)
  } }
  const { load } = environment({ fs: fakeFs, 'node:fs': fakeFs })
  const repository = load('src/main/ragRepository.ts')
  const kb = repository.createKnowledgeBase({ name: 'original' })
  fail = true
  assert.throws(() => repository.updateKnowledgeBase(kb.id, { name: 'unsaved' }), /disk failure/)
  assert.equal(repository.getKnowledgeBase(kb.id).name, 'original')
})

const snapshot = (relativePath = 'settings.json', content = '{"chatModel":"restored"}') => ({
  version: 1, appName: 'sage', createdAt: 1,
  files: [{ relativePath, dataBase64: Buffer.from(content).toString('base64') }],
})
test('invalid backup and staged write failure never remove existing data', async () => {
  let fail = false
  const fakeFs = { ...fs, writeFileSync: (file, ...args) => {
    if (fail && file.includes('ai-agent-restore-')) throw new Error('disk full')
    return fs.writeFileSync(file, ...args)
  } }
  const { load } = environment({ fs: fakeFs, 'node:fs': fakeFs })
  const store = load('src/main/storage.ts')
  await store.saveModelSettings({ chatModel: 'original' })
  for (const invalid of [snapshot('../settings.json'), snapshot('/settings.json'), snapshot('C:/settings.json'), snapshot('settings.json', 'bad-json')]) {
    await assert.rejects(store.restoreBackupSnapshot(invalid))
    assert.equal(store.getModelSettings().chatModel, 'original')
  }
  fail = true
  await assert.rejects(store.restoreBackupSnapshot(snapshot()), /disk full/)
  assert.equal(store.getModelSettings().chatModel, 'original')
})

test('failed directory swap rolls back; successful restore retains previous data and prevents stale writes', async () => {
  let fail = true
  const fakeFs = { ...fs, renameSync: (from, to) => {
    if (fail && from.includes('ai-agent-restore-')) throw new Error('swap failed')
    return fs.renameSync(from, to)
  } }
  const { load } = environment({ fs: fakeFs, 'node:fs': fakeFs })
  const store = load('src/main/storage.ts')
  await store.saveModelSettings({ chatModel: 'original' })
  await assert.rejects(store.restoreBackupSnapshot(snapshot()), /swap failed/)
  assert.equal(store.getModelSettings().chatModel, 'original')
  fail = false
  const restored = await store.restoreBackupSnapshot(snapshot())
  assert.equal(store.getModelSettings().chatModel, 'restored')
  assert.equal(JSON.parse(fs.readFileSync(path.join(restored.previousDataPath, 'settings.json'))).chatModel, 'original')
  await assert.rejects(store.saveModelSettings({ chatModel: 'stale-runtime-value' }))
})

test('model IPC commits runtime only after persistence and serializes concurrent saves', async () => {
  const handlers = {}
  let runtime = { chatModel: 'old', agentModel: 'old' }
  let fail = true
  const { load } = environment({
    electron: { ipcMain: { handle: (name, fn) => { handlers[name] = fn } } },
    '../agent': { getModelSettingsSnapshot: () => ({ ...runtime }), applyModelSettings: next => { runtime = next } },
    '../storage': { saveModelSettings: async () => { if (fail) throw new Error('disk full') } },
    '../taskRunner': {}, '../openaiCompatible': {},
  })
  load('src/main/ipc/registerAppIpc.ts').registerAppIpcHandlers()
  await assert.rejects(handlers['settings:save-model-config']({}, { chatModel: 'new' }))
  assert.equal(runtime.chatModel, 'old')
  fail = false
  await Promise.all([handlers['models:set-chat']({}, 'chat-new'), handlers['models:set-agent']({}, 'agent-new')])
  assert.equal(runtime.chatModel, 'chat-new')
  assert.equal(runtime.agentModel, 'agent-new')
})

test('required confirmation fails closed; denial and abort cannot invoke tool', async () => {
  let calls = 0
  const { load } = environment({ '../tools': { allTools: [{ name: 'write_file', invoke: async () => { calls++; return 'ok' } }] } })
  const executor = load('src/main/runtime/ToolExecutor.ts')
  await assert.rejects(executor.executeTool('write_file', {}), /需要用户确认/)
  await executor.executeTool('write_file', {}, { confirm: async () => false })
  const controller = new AbortController()
  await assert.rejects(executor.executeTool('write_file', {}, { signal: controller.signal, confirm: async () => { controller.abort(); return true } }))
  assert.equal(calls, 0)
  await executor.executeTool('write_file', {}, { confirm: async () => true })
  assert.equal(calls, 1)
})

test('tool timeout aborts the underlying signal', async () => {
  let innerSignal
  const { load } = environment({
    '../tools/policy': { toolPolicies: { slow: { risk: ['read'], requiresConfirmation: false } } },
    '../tools': { allTools: [{ name: 'slow', invoke: (_, { signal }) => { innerSignal = signal; return new Promise(() => {}) } }] },
  })
  await assert.rejects(load('src/main/runtime/ToolExecutor.ts').executeTool('slow', {}, { timeoutMs: 10 }), /超时/)
  assert.ok(innerSignal.aborted)
})

test('every registered builtin tool has an explicit risk policy', () => {
  const { load } = environment({ '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: handler }) } })
  const { allTools } = load('src/main/tools/index.ts')
  const { toolPolicies } = load('src/main/tools/policy.ts')
  assert.ok(allTools.length > 20)
  for (const tool of allTools) {
    assert.ok(toolPolicies[tool.name], `Missing policy for ${tool.name}`)
    assert.ok(toolPolicies[tool.name].risk.length, `Missing risk for ${tool.name}`)
  }
  assert.ok(toolPolicies.open_url.risk.includes('network'))
})

test('network tools expose only general search and page reading across registries', () => {
  const { load } = environment({ '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: handler }) } })
  const { webTools } = load('src/main/tools/webTools.ts')
  const { allTools } = load('src/main/tools/index.ts')
  const { OPENAI_COMPATIBLE_TOOLS } = load('src/main/openaiCompatible.ts')
  const { TOOL_SYSTEM_PROMPT } = load('src/main/prompts/agentPrompts.ts')
  const expected = ['fetch_url', 'web_search']
  assert.deepEqual(Array.from(webTools, tool => tool.name).sort(), expected)
  const registered = new Set(allTools.map(tool => tool.name))
  const online = Array.from(OPENAI_COMPATIBLE_TOOLS, tool => tool.function.name)
  const advertised = Array.from(TOOL_SYSTEM_PROMPT.matchAll(/^- (\w+):/gm), match => match[1])
  for (const names of [online, advertised]) {
    for (const name of names) assert.ok(registered.has(name), name)
    for (const name of expected) assert.ok(names.includes(name), name)
  }
})

test('real-time queries use general search without triggering local actions', () => {
  const { shouldUseWebSearchForQuery, isLocalActionQuery } = createTsLoader()('src/main/queryRouting.ts')
  for (const query of ['上海天气', '美元汇率', 'Paris weather', 'exchange rates']) {
    assert.equal(shouldUseWebSearchForQuery(query), true)
    assert.equal(isLocalActionQuery(query), false)
  }
  assert.equal(shouldUseWebSearchForQuery('如何设置模型温度'), false)
})

function permissionEnvironment() {
  const calls = []
  const names = ['read_file', 'write_file', 'delete_file', 'fetch_url', 'open_url', 'unclassified']
  const toolPolicies = {
    read_file: { risk: ['read'], requiresConfirmation: false },
    write_file: { risk: ['write'], requiresConfirmation: false },
    delete_file: { risk: ['delete'], requiresConfirmation: true },
    fetch_url: { risk: ['network'], requiresConfirmation: false },
    open_url: { risk: ['network', 'system'], requiresConfirmation: false },
  }
  const env = environment({
    '../tools/policy': { toolPolicies },
    '../tools': { allTools: names.map(name => ({ name, invoke: async () => { calls.push(name); return 'ok' } })) },
  })
  return { ...env, calls, executor: env.load('src/main/runtime/ToolExecutor.ts'), permissions: env.load('src/main/runtime/toolPermissions.ts') }
}

test('chat agent binding fails closed for unsaved conversations and deleted agents', async () => {
  const { load } = environment()
  const store = load('src/main/storage.ts')
  const { getEffectiveAgentProfile } = load('src/main/runtime/agentAccess.ts')
  assert.throws(() => getEffectiveAgentProfile('new-chat'), /尚未保存/)
  const profile = { ...store.listAgentProfiles()[0], id: 'restricted', name: '限制助手', tools: { enabledToolNames: [], allowNetwork: false, allowWrite: false, allowDelete: false, requireConfirmationForRisky: true } }
  await store.saveAgentProfile(profile)
  await store.saveConversation({ id: 'new-chat', title: '新对话', agentProfileId: profile.id, createdAt: 1, updatedAt: 1 }, [])
  assert.equal(getEffectiveAgentProfile('new-chat').tools.allowNetwork, false)
  store.deleteAgentProfile(profile.id)
  assert.throws(() => getEffectiveAgentProfile('new-chat'), /已被删除/)
  assert.equal(getEffectiveAgentProfile(null), null)
})

test('category permissions and unknown policies block direct invocation before approval or I/O', async () => {
  const { executor, permissions, calls } = permissionEnvironment()
  let approvals = 0
  await permissions.withToolPermissions({ enabledToolNames: [], allowNetwork: false, allowWrite: false, allowDelete: false, requireConfirmationForRisky: false }, async () => {
    assert.equal(permissions.isToolAllowed('toString'), false)
    assert.equal(permissions.isToolAllowed('__proto__'), false)
    for (const name of ['fetch_url', 'open_url', 'write_file', 'delete_file', 'unclassified']) {
      await assert.rejects(executor.executeTool(name, {}, { confirm: async () => { approvals++; return true } }), /权限禁止/)
    }
    await executor.executeTool('read_file', {})
  })
  assert.deepEqual(calls, ['read_file'])
  assert.equal(approvals, 0)
})

test('model tool filtering and executor enforce the same allowlist and category intersection', async () => {
  const { executor, permissions, calls } = permissionEnvironment()
  await permissions.withToolPermissions({ enabledToolNames: ['read_file', 'fetch_url'], allowNetwork: false, allowWrite: true, allowDelete: true, requireConfirmationForRisky: false }, async () => {
    const tools = permissions.filterAllowedTools(['read_file', 'fetch_url', 'write_file', 'unclassified'], name => name)
    assert.deepEqual(Array.from(tools), ['read_file'])
    await executor.executeTool('read_file', {})
    for (const name of ['fetch_url', 'write_file']) await assert.rejects(executor.executeTool(name, {}), /权限禁止/)
  })
  assert.deepEqual(calls, ['read_file'])
})

test('concurrent runs isolate permissions and snapshot mutable profiles', async () => {
  const { executor, permissions, calls } = permissionEnvironment()
  const profile = { enabledToolNames: ['fetch_url'], allowNetwork: false, allowWrite: false, allowDelete: false, requireConfirmationForRisky: false }
  let resume
  const restricted = permissions.withToolPermissions(profile, async () => {
    await new Promise(resolve => { resume = resolve })
    await assert.rejects(executor.executeTool('fetch_url', {}), /权限禁止/)
    await assert.rejects(executor.executeTool('read_file', {}), /权限禁止/)
  })
  profile.allowNetwork = true
  profile.enabledToolNames.push('read_file')
  await permissions.withToolPermissions(undefined, async () => { await executor.executeTool('fetch_url', {}) })
  resume()
  await restricted
  assert.deepEqual(calls, ['fetch_url'])
})

test('agent confirmation cannot weaken a global requirement and risky actions fail closed', async () => {
  const { executor, permissions, calls } = permissionEnvironment()
  await permissions.withToolPermissions({ enabledToolNames: [], allowNetwork: true, allowWrite: true, allowDelete: true, requireConfirmationForRisky: true }, async () => {
    await assert.rejects(executor.executeTool('write_file', {}), /需要用户确认/)
    await executor.executeTool('write_file', {}, { confirm: async request => {
      assert.equal(request.policy.requiresConfirmation, true)
      return false
    } })
    await executor.executeTool('write_file', {}, { confirm: async () => true })
  })
  await permissions.withToolPermissions({ enabledToolNames: [], allowNetwork: true, allowWrite: true, allowDelete: true, requireConfirmationForRisky: false }, async () => {
    await assert.rejects(executor.executeTool('delete_file', {}), /需要用户确认/)
  })
  assert.deepEqual(calls, ['write_file'])
})

test('background tasks retain agent identity and use task approvals instead of legacy agent tool settings', async () => {
  let calls = 0, responses = 0
  const requests = []
  const { load } = environment({
    '../tools/policy': { toolPolicies: { fetch_url: { risk: ['network'], requiresConfirmation: false } } },
    '../tools': { allTools: [{ name: 'fetch_url', invoke: async () => { calls++; return 'network result' } }] },
    './openaiCompatible': {
      OPENAI_COMPATIBLE_TOOLS: [{ type: 'function', function: { name: 'fetch_url' } }],
      invokeOpenAICompatibleChat: async options => {
        requests.push(options); responses++
        return responses === 2
          ? { content: '', toolCalls: [{ id: 'forced', function: { name: 'fetch_url', arguments: '{"url":"https://mock.invalid"}' } }] }
          : { content: responses === 1 ? 'plan' : '已完成联网查询', toolCalls: [] }
      },
    },
  })
  const store = load('src/main/storage.ts')
  await store.saveAgentProfile({ ...store.listAgentProfiles()[0], id: 'offline', name: '离线助手', tools: { enabledToolNames: [], allowNetwork: false, allowWrite: false, allowDelete: false, requireConfirmationForRisky: true } })
  const runner = load('src/main/taskRunner.ts')
  load('src/main/runtime/approvalMode.ts').setApprovalMode('full', 'task')
  const id = runner.createAndRunTask('普通任务', 'offline')
  await until(() => !runner.hasActiveTasks())
  assert.equal(runner.getTask(id).agentProfileId, 'offline')
  assert.equal(calls, 1)
  assert.equal(requests[1].tools.length, 1)
  assert.equal(runner.getTask(id).status, 'completed')
  assert.throws(() => runner.createAndRunTask('任务', 'missing'), /智能体不存在/)
  await runner.flushTaskWrites()
  const saved = JSON.parse(fs.readFileSync(path.join(store.getDataDir(), 'tasks.json')))
  assert.equal(saved.find(task => task.id === id).agentProfileId, 'offline')
  store.deleteAgentProfile('offline')
  const requestCount = requests.length
  assert.ok(runner.rerunTask(id))
  await until(() => !runner.hasActiveTasks())
  assert.equal(runner.getTask(id).status, 'failed')
  assert.equal(requests.length, requestCount, 'Deleted agents must not fall back to unrestricted execution')
  await runner.flushTaskWrites()
})

const timeAndCalculationPrompts = [
  ['SAGE-QA-02 只读工具测试。请实际调用当前时间工具（Asia/Shanghai）和计算器（(81253 × 90731) + 417），最后分别给出本地时间和精确整数。若有工具不可用，请明确说明；不要读写文件。', '7,372,166,360'],
  ['请检查当前时间，顺便算一下 2+2，不要读写文件。', '4'],
  ['现在几点了？顺便算一下 19*23，两个结果都要。', '437'],
  ['帮我算下 19×23 并告诉我当前时间。', '437'],
]

test('read-only time and calculation requests use both built-in tools without terminal approval', async () => {
  const tools = []
  const toolPolicies = Object.fromEntries(['get_current_time', 'calculator'].map(name => [name, {
    name, displayName: name, risk: ['read'], requiresConfirmation: false,
  }]))
  const { load } = environment({
    '../tools': { allTools: tools }, '../tools/policy': { toolPolicies },
    '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: handler }) },
  })
  const { currentTimeTool, calculatorTool } = load('src/main/tools/systemTools.ts')
  tools.push(currentTimeTool, calculatorTool)
  const { wantsConversationCommands } = load('src/main/runtime/commandRouting.ts')
  const { runDirectTimeQuery } = load('src/main/runtime/directTimeQuery.ts')
  const confirm = () => assert.fail('Read-only tools must not ask for approval')

  for (const [prompt, expected] of timeAndCalculationPrompts) {
    assert.equal(wantsConversationCommands(prompt, []), false, prompt)
    const calls = [], results = []
    const answer = await runDirectTimeQuery(prompt, { confirm },
      (name, args) => calls.push([name, args]), name => results.push(name))
    assert.deepEqual(calls.map(([name]) => name), ['get_current_time', 'calculator'])
    assert.equal(calls[0][1].timezone, 'Asia/Shanghai')
    assert.deepEqual(results, ['get_current_time', 'calculator'])
    assert.match(answer, /^当前时间：.+\n时区：Asia\/Shanghai/)
    assert.equal(answer.split('\n').at(-1).split(' = ').at(-1), expected)
  }

  assert.equal(wantsConversationCommands('读取 index.html，但不要修改文件', []), true)
  assert.equal(wantsConversationCommands('请检查当前时间，不要读取文件', []), false)
  assert.match(await runDirectTimeQuery('现在几点了？', { confirm }, () => {}, () => {}), /^当前时间：/)
  assert.equal(await runDirectTimeQuery('现在几点了？再算一下 2+2，然后解释闰年。', { confirm },
    () => assert.fail('A mixed request should go to the agent'), () => {}), null)

  const { withToolPermissions, defaultToolPermissions } = load('src/main/runtime/toolPermissions.ts')
  const partial = await withToolPermissions({ ...defaultToolPermissions, enabledToolNames: ['calculator'] },
    () => runDirectTimeQuery(timeAndCalculationPrompts[2][0], { confirm }, () => {}, () => {}))
  assert.match(partial, /^获取时间失败：.*\n\n计算结果：.* = 437$/)
})

test('ordinary chat lets the selected model decide when to search within network permissions', async () => {
  const searches = [], tokens = [], events = []
  const tools = [{ name: 'web_search', invoke: async args => { searches.push(args); return '官方通告' } }]
  const policies = Object.fromEntries(['web_search', 'fetch_url', 'write_file'].map(name =>
    [name, { name, risk: [name === 'write_file' ? 'write' : 'network'], requiresConfirmation: false }]))
  const { load } = environment({
    '@langchain/ollama': {}, '@langchain/core/messages': {},
    './tools': { allTools: tools }, '../tools': { allTools: tools },
    './tools/policy': { summarizeToolPolicies: () => '' },
    '../tools/policy': { toolPolicies: policies }, './rag': {},
    './openaiCompatible': {
      OPENAI_COMPATIBLE_TOOLS: Object.keys(policies).map(name => ({ type: 'function', function: { name } })),
      buildCompatibleUserContent: text => text,
      streamOpenAICompatibleChat: async ({messages}) => {
        if (messages.at(-1).content === '生成交互式销售仪表盘') assert.match(messages[0].content, /root = Stack/)
        else assert.doesNotMatch(messages[0].content, /root = Stack/)
        return '无工具回答'
      },
      invokeOpenAICompatibleChat: async ({ model, messages, tools, onContent }) => {
        assert.equal(model, 'deepseek-flash')
        assert.deepEqual(tools.map(t => t.function.name), ['web_search', 'fetch_url'])
        assert.match(messages[0].content, /主动调用 web_search/)
        assert.match(messages[0].content, /Asia\/Shanghai/)
        const last = messages.at(-1)
        if (last.role === 'user' && last.content === '明天北京限号吗') {
          assert.equal(searches.length, 0)
          return { content: '', toolCalls: [{ id: 's1', type: 'function',
            function: { name: 'web_search', arguments: '{"query":"北京交管通告"}' } }] }
        }
        if (last.role === 'tool') assert.match(last.content, /官方通告/)
        const content = last.role === 'tool' ? '依据通告回答' : '直接回答'
        onContent(content)
        return { content, toolCalls: [] }
      },
    },
  })
  const agent = load('src/main/agent.ts')
  const chat = message => agent.chatStream([], message, token => tokens.push(token), undefined,
    'deepseek-flash', 'openai-compatible', undefined, [], undefined, {
      onToolCall: name => events.push(name), onToolResult: name => events.push(name), confirmTool: async () => true,
    })
  assert.equal(await chat('什么是光合作用'), '直接回答')
  assert.equal(await chat('明天北京限号吗'), '依据通告回答')
  assert.deepEqual(tokens, ['直接回答', '依据通告回答'])
  assert.deepEqual(events, ['web_search', 'web_search'])
  const { withToolPermissions, defaultToolPermissions } = load('src/main/runtime/toolPermissions.ts')
  assert.equal(await withToolPermissions({ ...defaultToolPermissions, allowNetwork: false },
    () => chat('明天北京限号吗')), '无工具回答')
  assert.equal(await withToolPermissions({ ...defaultToolPermissions, allowNetwork: false },
    () => chat('生成交互式销售仪表盘')), '无工具回答')
  assert.equal(searches.length, 1)
})

test('chat pre-calls and model-proposed calls cannot bypass disabled network permissions', async () => {
  let calls = 0, responses = 0
  const requests = [], results = []
  const tools = [{ name: 'fetch_url', invoke: async () => { calls++; return 'network result' } }]
  const { load } = environment({
    '@langchain/ollama': {}, '@langchain/core/messages': {},
    './tools': { allTools: tools }, '../tools': { allTools: tools },
    './tools/policy': { summarizeToolPolicies: () => '' },
    '../tools/policy': { toolPolicies: { fetch_url: { risk: ['network'], requiresConfirmation: false } } },
    './rag': {},
    './openaiCompatible': {
      OPENAI_COMPATIBLE_TOOLS: [{ type: 'function', function: { name: 'fetch_url' } }],
      buildCompatibleUserContent: text => text,
      invokeOpenAICompatibleChat: async options => {
        requests.push(options); responses++
        return responses === 1
          ? { content: '', toolCalls: [{ id: 'forced', function: { name: 'fetch_url', arguments: '{"url":"https://mock.invalid"}' } }] }
          : { content: '工具被禁止', toolCalls: [] }
      },
    },
  })
  const agent = load('src/main/agent.ts')
  agent.applyModelSettings({ agentProvider: 'openai-compatible' })
  await load('src/main/runtime/toolPermissions.ts').withToolPermissions({ enabledToolNames: [], allowNetwork: false, allowWrite: false, allowDelete: false, requireConfirmationForRisky: true }, async () => {
    await agent.chatWithAgent([], '查看 https://mock.invalid 的内容', () => {}, () => {}, (_, result) => results.push(result))
  })
  assert.equal(calls, 0)
  assert.ok(results.length >= 2, 'Both the pre-call and model-proposed call should pass through the executor')
  assert.ok(results.every(result => result.includes('权限禁止')))
  assert.ok(requests.every(request => request.tools.length === 0))
})

for (const raw of ['null', '[]', '"上海"', '42', 'true', '{broken', '']) {
  test(`invalid online tool arguments are returned to the model without execution: ${raw}`, async () => {
    let round = 0
    const executions = []
    const { load } = environment({
      '@langchain/ollama': {}, '@langchain/core/messages': {}, './rag': {},
      './tools': { allTools: [{ name: 'fetch_url' }] },
      './tools/policy': { summarizeToolPolicies: () => '' },
      './runtime/ToolExecutor': { executeTool: async (name, args) => {
        executions.push({ name, args }); return { result: '网页正文' }
      } },
      './openaiCompatible': {
        OPENAI_COMPATIBLE_TOOLS: [], buildCompatibleUserContent: text => text,
        invokeOpenAICompatibleChat: async options => {
          if (round === 1) {
            const error = options.messages.find(message => message.tool_call_id === 'invalid')
            assert.match(error?.content, /工具参数无效/)
            assert.equal(executions.length, 0)
          }
          const id = round++ === 0 ? 'invalid' : 'corrected'
          return round <= 2 ? { content: '', toolCalls: [{ id, type: 'function', function: {
            name: 'fetch_url', arguments: id === 'invalid' ? raw : '{"url":"https://example.org"}',
          } }] } : { content: '已完成', toolCalls: [] }
        },
      },
    })
    const agent = load('src/main/agent.ts')
    agent.applyModelSettings({ agentProvider: 'openai-compatible' })
    assert.equal(await agent.chatWithAgent([], '执行下一步', () => {}, () => {}, () => {}), '已完成')
    assert.equal(executions.length, 1)
    assert.equal(executions[0].name, 'fetch_url')
    assert.equal(executions[0].args.url, 'https://example.org')
  })
}

test('safe answer retry bypasses the URL tool route', async () => {
  let modelCalls = 0
  const { load } = environment({
    '@langchain/ollama': {}, '@langchain/core/messages': {}, './rag': {},
    './tools': { allTools: [{ name: 'fetch_url' }] },
    './tools/policy': { summarizeToolPolicies: () => '' },
    './runtime/ToolExecutor': { executeTool: () => assert.fail('answer retry attempted to run a tool') },
    './openaiCompatible': {
      OPENAI_COMPATIBLE_TOOLS: [], buildCompatibleUserContent: text => text,
      invokeOpenAICompatibleChat: () => assert.fail('answer retry took the Agent route'),
      streamOpenAICompatibleChat: async options => {
        modelCalls++
        assert.ok(options.messages.at(-1).content.includes('读取 https://example.org'))
        assert.equal(options.tools, undefined)
        options.onToken('已有网页内容。')
        return '已有网页内容。'
      },
    },
  })
  const agent = load('src/main/agent.ts')
  const tokens = []
  const result = await agent.chatStream([], '读取 https://example.org', token => tokens.push(token), undefined,
    'test', 'openai-compatible', undefined, [], undefined, false)
  assert.equal(result, '已有网页内容。')
  assert.deepEqual(tokens, ['已有网页内容。'])
  assert.equal(modelCalls, 1)
})

for (const stage of ['pre-call', 'model-call', 'tool-call']) {
  for (const rejects of [false, true]) {
    test(`cancellation during ${stage} stops responses and subsequent work (rejects=${rejects})`, async () => {
      const controller = new AbortController()
      const reason = new Error('cancelled by user')
      const tokens = [], results = [], calls = []
      let models = 0, tools = 0
      const cancel = () => { controller.abort(reason); if (rejects) throw reason }
      const { load } = environment({
        '@langchain/ollama': {}, '@langchain/core/messages': {}, './rag': {},
        './tools': { allTools: [{ name: 'fetch_url' }] },
        './tools/policy': { summarizeToolPolicies: () => '' },
        './runtime/ToolExecutor': { executeTool: async () => {
          tools++; cancel(); return { result: '网页正文' }
        } },
        './openaiCompatible': {
          OPENAI_COMPATIBLE_TOOLS: [], buildCompatibleUserContent: text => text,
          invokeOpenAICompatibleChat: async () => {
            models++
            if (stage === 'model-call') { cancel(); return { content: '不应显示', toolCalls: [] } }
            return { content: '', toolCalls: ['first', 'second'].map(id => ({ id, type: 'function', function: {
              name: 'fetch_url', arguments: '{"url":"https://example.org"}',
            } })) }
          },
        },
      })
      const agent = load('src/main/agent.ts')
      agent.applyModelSettings({ agentProvider: 'openai-compatible' })
      await assert.rejects(agent.chatWithAgent([], stage === 'pre-call' ? '读取 https://example.org' : '执行下一步',
        token => tokens.push(token), name => calls.push(name), (_, result) => results.push(result), controller.signal),
      error => error === reason)
      assert.equal(models, stage === 'pre-call' ? 0 : 1)
      assert.equal(tools, stage === 'model-call' ? 0 : 1)
      assert.equal(calls.length, tools)
      assert.deepEqual(tokens, [])
      assert.deepEqual(results, [])
    })
  }
}

test('a model rejecting function calls can answer with the existing page content', async () => {
  const requests = [], calls = [], tokens = []
  let toolRuns = 0
  const { load } = environment({
    '@langchain/ollama': {}, '@langchain/core/messages': {},
    './tools': { allTools: [{ name: 'fetch_url' }] },
    './tools/policy': { summarizeToolPolicies: () => '' },
    './rag': {},
    './runtime/ToolExecutor': { executeTool: async () => {
      toolRuns++
      return { result: '发布说明' }
    } },
  })
  const original = globalThis.fetch
  try {
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body)
      requests.push(body)
      if (requests.length === 1) {
        return Response.json({ error: { message: 'Function call is not supported for this model.' } }, { status: 400 })
      }
      return Response.json({ choices: [{ message: { content: '版本已发布。' } }] })
    }
    const agent = load('src/main/agent.ts')
    agent.applyModelSettings({
      agentProvider: 'openai-compatible', agentModel: 'fixture-model',
      online: { baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture' },
    })
    assert.equal(await agent.chatWithAgent([], '读取 https://example.org', text => tokens.push(text), name => calls.push(name), () => {}), '版本已发布。')
  } finally {
    globalThis.fetch = original
  }
  assert.equal(toolRuns, 1)
  assert.deepEqual(calls, ['fetch_url', 'model_without_tools'])
  assert.equal(tokens.join(''), '版本已发布。')
  assert.deepEqual(requests.map(request => request.model), ['fixture-model', 'fixture-model'])
  assert.ok(requests[0].tools.length)
  assert.equal(requests[1].tools, undefined)
  assert.ok(requests[1].messages.every(message => message.role !== 'tool' && !message.tool_calls))
  assert.match(JSON.stringify(requests[1].messages), /发布说明/)
})

test('cancelling a network tool aborts its real fetch signal and prevents fallback requests', async () => {
  let networkSignal, requests = 0
  let load
  load = createTsLoader({
    electron: { app: { getPath: () => path.join(root, 'network-cancellation') } },
    '../tools': { allTools: [{ name: 'network', invoke: async () => {
      const context = load('src/main/runtime/toolContext.ts')
      try { await context.fetchWithToolSignal('https://mock.invalid') } catch {}
      return context.fetchWithToolSignal('https://fallback.invalid')
    } }] },
    '../tools/policy': { toolPolicies: { network: { risk: ['network'], requiresConfirmation: false } } },
    './trace': { createTraceId: () => 'test', recordTrace: () => {} },
  }, { fetch: (_, options) => {
    requests++; networkSignal = options.signal
    return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }))
  } })
  const controller = new AbortController()
  const result = load('src/main/runtime/ToolExecutor.ts').executeTool('network', {}, { signal: controller.signal })
  await until(() => Boolean(networkSignal))
  controller.abort()
  await assert.rejects(result)
  await tick()
  assert.ok(networkSignal.aborted)
  assert.equal(requests, 1)
})

test('cancelling a task aborts model I/O and cannot be overwritten by a late response', async () => {
  let modelSignal, finish
  const { load } = environment({ './openaiCompatible': { OPENAI_COMPATIBLE_TOOLS: [], invokeOpenAICompatibleChat: options => {
    modelSignal = options.signal
    return new Promise(resolve => { finish = resolve })
  } } })
  const runner = load('src/main/taskRunner.ts')
  const id = runner.createAndRunTask('普通文字任务')
  await until(() => Boolean(finish))
  assert.ok(runner.cancelTask(id))
  assert.ok(modelSignal.aborted)
  finish({ content: 'late plan', toolCalls: [] })
  await until(() => !runner.hasActiveTasks())
  assert.equal(runner.getTask(id).status, 'cancelled')
  assert.equal(runner.getTask(id).steps.length, 0)
  await runner.flushTaskWrites()
})

test('concurrent tasks resolve the pinned connection independently and never switch a missing model to global', async () => {
  const agent = environment().load('src/main/agent.ts')
  const profiles = ['global','pinned'].map(id => ({id, name:id, baseUrl:'https://'+id+'.invalid', apiKey:id, models:['same']}))
  agent.applyModelSettings({agentProvider:'openai-compatible',agentModel:'same',onlineProfiles:profiles,activeOnlineProfileId:'global',online:profiles[0]})
  const calls = []
  const {load} = environment({
    './agent':agent,
    './openaiCompatible':{OPENAI_COMPATIBLE_TOOLS:[],invokeOpenAICompatibleChat:async({settings,model})=>{
      calls.push([settings.apiKey,model])
      await tick()
      return {content:'完成',toolCalls:[]}
    }},
  })
  const runner = load('src/main/taskRunner.ts')
  const pin = {provider:'openai-compatible',profileId:'pinned',model:'same'}
  const first = runner.createAndRunTask('写一句问候',null,undefined,'task',pin)
  const second = runner.createAndRunTask('写一句告别')
  await until(()=>!runner.hasActiveTasks())
  assert.deepEqual([...new Set(calls.map(([key])=>key))].sort(),['global','pinned'])
  assert.deepEqual(structuredClone(runner.getTask(first).attempts[0].modelSelection),pin)
  assert.equal(runner.getTask(second).attempts[0].modelSelection.profileId,'global')
  const count = calls.length
  const missing = runner.createAndRunTask('重新开始',null,undefined,'task',{...pin,model:'removed'})
  await until(()=>!runner.hasActiveTasks())
  assert.equal(runner.getTask(missing).status,'failed')
  assert.equal(calls.length,count)
  await runner.flushTaskWrites()
})

test('task edits persist independently of the last result and start only on request', async () => {
  const {load,dir}=environment({
    './openaiCompatible':{OPENAI_COMPATIBLE_TOOLS:[],invokeOpenAICompatibleChat:async()=>({content:'上次成果',toolCalls:[]})},
  })
  const runner=load('src/main/taskRunner.ts')
  const original={provider:'ollama',model:'local'}
  const revised={provider:'openai-compatible',profileId:'cloud',model:'online'}
  const id=runner.createAndRunTask('请整理一段文字',null,undefined,'task',{...original,apiKey:'discard'})
  assert.equal(await runner.editTask(id,'不允许修改运行中的任务',false),false)
  await until(()=>!runner.hasActiveTasks())
  const before=runner.getTask(id)
  await assert.rejects(runner.editTask(id,'  ',false),/任务要求/)
  await assert.rejects(runner.editTask(id,'x'.repeat(100001),false),/100000/)
  assert.equal(await runner.editTask(id,'请生成 PDF 文件。',false,revised),true)
  assert.equal(runner.hasActiveTasks(),false)
  const saved=JSON.parse(fs.readFileSync(path.join(dir,'ai-agent','tasks.json'),'utf8')).find(task=>task.id===id)
  assert.deepEqual(saved.modelSelection,original)
  assert.deepEqual(saved.draftModelSelection,revised)
  assert.equal(saved.draftPrompt,'请生成 PDF 文件。')
  assert.equal(saved.prompt,before.prompt)
  assert.equal(saved.result,before.result)
  assert.equal(runner.rerunTask(id),true)
  assert.deepEqual(structuredClone(runner.getTask(id).modelSelection),revised)
  assert.equal(runner.getTask(id).title,saved.draftPrompt)
  assert.equal(runner.getTask(id).draftPrompt,undefined)
  assert.ok(runner.getTask(id).artifactRequirements.formats.includes('pdf'))
  runner.cancelTask(id)
  await until(()=>!runner.hasActiveTasks())
  assert.equal(await runner.editTask(id,'计算 2+3，只输出数字',true,null),true)
  assert.equal(runner.getTask(id).modelSelection,undefined)
  assert.equal(runner.getTask(id).prompt,'计算 2+3，只输出数字')
  assert.equal(runner.getTask(id).draftPrompt,undefined)
  assert.equal(runner.getTask(id).artifactRequirements.requireFile,false)
  await until(()=>!runner.hasActiveTasks())
  await runner.flushTaskWrites()
})

for (const scenario of ['valid', 'valid-with-invented-path', 'missing', 'empty', 'invalid-json', 'tool-failed', 'invented-path', 'wrong-format']) {
  test(`task completion verifies actual tool artifacts: ${scenario}`, async () => {
    let responses = 0, target
    const { load, dir } = environment({
      './tools/policy': { getDefaultArtifactDir: () => path.dirname(target) },
      './runtime/ToolExecutor': { executeTool: async (name, args) => {
        if (name === 'generate_pdf') {
          fs.writeFileSync(args.filePath, 'plain text pretending to be PDF')
          return { result: `PDF 已生成：${args.filePath}` }
        }
        if (scenario !== 'missing') fs.writeFileSync(target, scenario === 'empty' ? '' : scenario === 'invalid-json' ? '{broken' : 'valid text')
        return { result: scenario === 'tool-failed' ? `写入失败：${target}` : `文件写入成功：${target}` }
      } },
      './openaiCompatible': { OPENAI_COMPATIBLE_TOOLS: [], invokeOpenAICompatibleChat: async () => {
        responses++
        if (responses === 2 && scenario !== 'invented-path') return { content: '', toolCalls: [{ id: 'artifact', function: { name: 'write_file', arguments: JSON.stringify({ filePath: target, content: 'text' }) } }] }
        return { content: responses === 1 ? 'plan' : `已完成：${target}${scenario === 'valid-with-invented-path' ? '.invented.txt' : ''}`, toolCalls: [] }
      } },
    })
    const artifacts = path.join(dir, 'ai-agent', 'artifacts')
    fs.mkdirSync(artifacts, { recursive: true })
    target = path.join(artifacts, scenario === 'invalid-json' ? 'broken.json' : '中文 report with spaces.txt')
    if (scenario === 'invented-path') fs.writeFileSync(target, 'existing but never written by tool')
    const runner = load('src/main/taskRunner.ts')
    const prompt = scenario === 'invalid-json' ? '创建JSON文件' : scenario === 'wrong-format' ? '生成PDF文件' : '创建TXT文件'
    const id = runner.createAndRunTask(prompt)
    await until(() => !runner.hasActiveTasks())
    const task = runner.getTask(id)
    const success = scenario.startsWith('valid')
    assert.equal(task.status, success ? 'completed' : 'failed')
    assert.equal(task.verification.passed, success)
    assert.equal(task.outputFiles.length, ['tool-failed', 'invented-path'].includes(scenario) ? 0 : scenario === 'wrong-format' ? 2 : 1)
    if (task.outputFiles.length) assert.equal(task.outputFiles[0], target)
    if (scenario === 'wrong-format') {
      const pdf = task.outputFiles[1]
      assert.equal(path.extname(pdf), '.pdf')
      assert.ok(task.verification.checks.some(check => check.path === pdf && !check.ok))
    }
    if (!success) assert.ok(task.steps.some(step => step.type === 'error' && step.content.includes('成果验收未通过')))
    await runner.flushTaskWrites()
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'ai-agent', 'tasks.json'), 'utf8')).find(item => item.id === id)
    assert.equal(saved.verification.passed, task.verification.passed)
    if (scenario === 'valid') {
      assert.equal(runner.rerunTask(id), true)
      assert.equal(runner.getTask(id).verification, undefined, 'Rerun must clear stale acceptance')
      runner.cancelTask(id)
      await until(() => !runner.hasActiveTasks())
      await runner.flushTaskWrites()
    }
  })
}

test('cancellation while verifying an artifact cannot change the task to completed or failed', async () => {
  let responses = 0, target, releaseRead, reading = false
  const fakeFs = { ...fs, promises: { ...fs.promises, readFile: async (...args) => {
    if (args[0] === target) { reading = true; await new Promise(resolve => { releaseRead = resolve }) }
    return fs.promises.readFile(...args)
  } } }
  const { load, dir } = environment({
    'node:fs': fakeFs,
    './runtime/ToolExecutor': { executeTool: async () => { fs.writeFileSync(target, 'text'); return { result: `文件写入成功：${target}` } } },
    './openaiCompatible': { OPENAI_COMPATIBLE_TOOLS: [], invokeOpenAICompatibleChat: async () => {
      responses++
      return responses === 2 ? { content: '', toolCalls: [{ id: 'artifact', function: { name: 'write_file', arguments: '{}' } }] }
        : { content: responses === 1 ? 'plan' : 'done', toolCalls: [] }
    } },
  })
  const artifacts = path.join(dir, 'ai-agent', 'artifacts')
  fs.mkdirSync(artifacts, { recursive: true })
  target = path.join(artifacts, 'cancel.txt')
  const runner = load('src/main/taskRunner.ts')
  const id = runner.createAndRunTask('创建TXT文件')
  await until(() => reading)
  runner.cancelTask(id)
  releaseRead()
  await until(() => !runner.hasActiveTasks())
  assert.equal(runner.getTask(id).status, 'cancelled')
  assert.equal(runner.getTask(id).verification, undefined)
  await runner.flushTaskWrites()
})

for (const scope of ['task', 'regular']) test('task tools await approval and verify response owner for ' + scope, async () => {
  let calls = 0, responses = 0
  const { load, events, webContents } = environment({
    '../tools': { allTools: [{ name: 'write_file', invoke: async () => { calls++; return 'ok' } }] },
    './openaiCompatible': { OPENAI_COMPATIBLE_TOOLS: [], invokeOpenAICompatibleChat: async () => {
      responses++
      if (responses === 2) return { content: '', toolCalls: [{ id: 'call', function: { name: 'write_file', arguments: '{}' } }] }
      return { content: responses === 1 ? 'plan' : 'done', toolCalls: [] }
    } },
  })
  load('src/main/runtime/approvalMode.ts').setApprovalMode('ask', scope)
  const runner = load('src/main/taskRunner.ts')
  const id = runner.createAndRunTask('执行测试任务', null, undefined, scope)
  await until(() => events.some(e => e.channel === 'chat:tool-approval-request'))
  assert.equal(runner.getTask(id).status, 'waiting_for_approval')
  assert.equal(calls, 0)
  const approval = load('src/main/runtime/toolApprovals.ts')
  const request = events.find(e => e.channel === 'chat:tool-approval-request').data
  assert.equal(approval.resolveApproval(request.requestId, true, webContents.id + 100), false)
  assert.equal(approval.resolveApproval(request.requestId, true, webContents.id,
    {conversationId:request.conversationId,runId:request.source.runId}), true)
  await until(() => !runner.hasActiveTasks())
  assert.equal(calls, 1)
  assert.equal(runner.getTask(id).status, 'completed')
  await runner.flushTaskWrites()
})

test('cancelling a task waiting for approval removes the dialog without executing its tool', async () => {
  let calls = 0, responses = 0
  const { load, events } = environment({
    '../tools': { allTools: [{ name: 'write_file', invoke: async () => { calls++; return 'ok' } }] },
    './openaiCompatible': { OPENAI_COMPATIBLE_TOOLS: [], invokeOpenAICompatibleChat: async () => {
      responses++
      return responses === 1 ? { content: 'plan', toolCalls: [] }
        : { content: '', toolCalls: [{ id: 'call', function: { name: 'write_file', arguments: '{}' } }] }
    } },
  })
  load('src/main/runtime/approvalMode.ts').setApprovalMode('ask', 'task')
  const runner = load('src/main/taskRunner.ts')
  const id = runner.createAndRunTask('测试取消')
  await until(() => runner.getTask(id).status === 'waiting_for_approval')
  runner.cancelTask(id)
  await until(() => !runner.hasActiveTasks())
  assert.equal(calls, 0)
  assert.equal(runner.getTask(id).status, 'cancelled')
  assert.ok(events.some(e => e.channel === 'chat:tool-approval-cancelled'))
  await runner.flushTaskWrites()
})

test('task persistence errors are exposed and a successful retry clears the error', async () => {
  let fail = true
  const fakeFs = { ...fs, promises: { ...fs.promises, writeFile: (...args) => fail ? Promise.reject(new Error('disk full')) : fs.promises.writeFile(...args) } }
  const { load } = environment({
    fs: fakeFs, 'node:fs': fakeFs,
    './openaiCompatible': { OPENAI_COMPATIBLE_TOOLS: [], invokeOpenAICompatibleChat: () => new Promise(() => {}) },
  })
  const runner = load('src/main/taskRunner.ts')
  const id = runner.createAndRunTask('测试任务保存')
  await until(() => Boolean(runner.getTask(id).persistenceError))
  await assert.rejects(runner.flushTaskWrites(), /disk full/)
  fail = false
  await runner.retryTaskSave()
  assert.equal(runner.getTask(id).persistenceError, undefined)
  await runner.stopTasksForQuit()
  assert.equal(runner.getTask(id).status, 'cancelled')
})

test('concurrent approval requests are independent and cancellation invalidates only its request', async () => {
  const { load, events, webContents } = environment()
  const approval = load('src/main/runtime/toolApprovals.ts')
  const controller = new AbortController()
  const first = approval.requestApproval({ toolName: 'one', args: {} }, { webContents, conversationId: 'one', source: { title:'QA', project:'a', root:'C:/a', runId:'run1' }, signal: controller.signal })
  const second = approval.requestApproval({ toolName: 'two', args: {} }, { webContents, conversationId: 'two' })
  await tick()
  assert.equal(events.filter(e => e.channel === 'chat:tool-approval-request').length, 2)
  const id = events.find(e => e.channel === 'chat:tool-approval-request').data.requestId
  assert.equal(approval.resolveApproval(id,true,webContents.id,{conversationId:'two',runId:'run1'}),false)
  assert.equal(approval.resolveApproval(id,true,webContents.id,{conversationId:'one',runId:'old'}),false)
  controller.abort()
  await assert.rejects(first)
  await tick()
  const requests = events.filter(e => e.channel === 'chat:tool-approval-request')
  assert.equal(requests.length, 2)
  assert.ok(events.some(e => e.channel === 'chat:tool-approval-cancelled'))
  assert.equal(requests[0].data.source.root, 'C:/a')
  assert.equal(approval.resolveApproval(requests[0].data.requestId, true, webContents.id), false)
  assert.equal(approval.replayApprovals({ ...webContents, id: webContents.id + 1 }), false)
  assert.equal(approval.replayApprovals(webContents, 'one'), false)
  assert.equal(approval.replayApprovals(webContents, 'two'), true)
  assert.deepEqual(events.at(-1).data, requests[1].data)
  assert.equal(approval.resolveApproval(requests[1].data.requestId, false, webContents.id), true)
  assert.equal(approval.replayApprovals(webContents), false)
  assert.equal(await second, false)
})

test('settings load successes are applied independently and stale results are ignored', async () => {
  const load = createTsLoader()
  const { loadSettingsResources } = load('src/renderer/src/settingsLoader.ts')
  const applied = [], failures = []
  const done = loadSettingsResources([
    { id: 'ok', label: '模型', load: async () => 42, apply: value => applied.push(value) },
    { id: 'slow', label: '日志', load: () => new Promise(() => {}), apply: () => assert.fail() },
    { id: 'stale', label: '旧请求', load: async () => 99, apply: () => assert.fail() },
  ], { timeoutMs: 15, start: () => {}, isCurrent: r => r.id !== 'stale', finish: (_, error) => { if (error) failures.push(error) } })
  await tick()
  assert.deepEqual(applied, [42])
  await done
  assert.equal(failures.length, 1)
  assert.match(failures[0], /加载超时/)
})


test('model IPC rejects disabled selections before persistence and retains enable state on valid saves', async () => {
  const handlers = {}; let writes = 0
  let runtime = { chatProvider: 'openai-compatible', agentProvider: 'openai-compatible', ragProvider: 'openai-compatible', chatModel: 'shared', agentModel: 'shared', ragModel: 'shared', activeOnlineProfileId: 'a', online: { apiKey: 'a-key' }, onlineProfiles: [{ id: 'a', enabled: true, disabledModels: ['blocked'] }, { id: 'b', enabled: false }] }
  const { load } = environment({
    electron: { ipcMain: { handle: (name, fn) => { handlers[name] = fn } } },
    '../agent': { getModelSettingsSnapshot: () => ({ ...runtime }), applyModelSettings: next => { runtime = next } },
    '../storage': { saveModelSettings: async () => { writes++ } }, '../taskRunner': {}, '../openaiCompatible': {},
  })
  load('src/main/ipc/registerAppIpc.ts').registerAppIpcHandlers()
  await assert.rejects(handlers['settings:save-model-config']({}, { chatModel: 'blocked' }), /停用/)
  await assert.rejects(handlers['settings:save-model-config']({}, { activeOnlineProfileId: 'b' }), /停用/)
  assert.equal(writes, 0)
  await handlers['settings:save-model-config']({}, { localEnabled: false })
  assert.equal(runtime.localEnabled, false)
  assert.equal(runtime.onlineProfiles[0].disabledModels[0], 'blocked')
  await handlers['settings:save-model-config']({}, { chatModel: '', agentModel: '', ragModel: '', chatProvider: 'ollama', agentProvider: 'ollama', ragProvider: 'ollama', activeOnlineProfileId: null })
  assert.equal(runtime.chatModel, '')
})

test('model execution rejects disabled profiles and explicit disabled model overrides before inference', async () => {
  const { load } = environment()
  const agent = load('src/main/agent.ts')
  agent.applyModelSettings({ chatProvider: 'openai-compatible', agentProvider: 'openai-compatible', ragProvider: 'openai-compatible', chatModel: 'blocked', agentModel: 'blocked', ragModel: 'blocked', activeOnlineProfileId: 'a', onlineProfiles: [{ id: 'a', enabled: true, disabledModels: ['blocked'] }] })
  assert.throws(() => agent.getChatModel(), /停用/)
  assert.throws(() => agent.getAgentModel(), /停用/)
  assert.throws(() => agent.getRagModel(), /停用/)
  await assert.rejects(agent.chatWithAgent([], 'hello', () => {}, () => {}, () => {}, undefined, undefined, undefined, { provider: 'openai-compatible', model: 'blocked' }), /停用/)
})

test('manual memory stays scoped to a project root and only enabled notes enter the prompt', () => {
  let root = '/first'
  const { load } = environment({ './projects': { getProject: () => ({ root }) } })
  const memory = load('src/main/runtime/memory.ts')
  const state = memory.loadMemory('one')
  state.personal = { text: '偏好', enabled: true }
  state.project = { text: '项目约定', enabled: true }
  state.kbIds = ['docs', 'docs']
  memory.saveMemory('one', state)
  assert.match(memory.memoryPrompt(memory.loadMemory('one')), /项目约定/)
  assert.equal(memory.loadMemory('one').kbIds.length, 1)
  assert.equal(memory.loadMemory('two').project.text, '')
  assert.equal(memory.loadMemory().personal.text, '偏好')
  root = '/second'
  assert.equal(memory.loadMemory('one').kbIds.length, 0)
  state.personal.enabled = false
  memory.saveMemory(undefined, state)
  assert.equal(memory.memoryPrompt(memory.loadMemory()), '')
})

test('paused runs yield slots at checkpoints and shutdown retains safe progress for next launch', async () => {
  const replies = []
  const model = { OPENAI_COMPATIBLE_TOOLS: [], invokeOpenAICompatibleChat: () => new Promise(resolve => replies.push(resolve)) }
  const { load, dir } = environment({ './openaiCompatible': model })
  const runner = load('src/main/taskRunner.ts')
  const [first, second, third] = ['第一','第二','第三'].map(text => runner.createAndRunTask(text))
  try {
    await until(() => replies.length === 2)
    assert.equal(runner.getTask(third).status, 'pending')
    runner.pauseTask(first)
    runner.pauseTask(second)
    replies.forEach(resolve => resolve({ content: 'plan', toolCalls: [] }))
    await until(() => replies.length === 3)
    assert.equal(runner.getTask(third).status, 'running')
    assert.equal(runner.resumeTask(first), true)
    await until(() => replies.length === 4)
    assert.equal(runner.getTask(second).status, 'paused')
  } finally { await runner.stopTasksForQuit() }
  const next = environment({ electron: { app: { getPath: () => dir }, BrowserWindow: { getAllWindows: () => [] } }, './openaiCompatible': model })
  const restored = next.load('src/main/taskRunner.ts')
  assert.equal(restored.getTask(first).status, 'blocked')
  assert.equal(restored.getTask(first).workflow.recoverable, true)
  assert.equal(restored.hasActiveTasks(), false)
})
