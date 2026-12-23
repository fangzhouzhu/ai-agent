import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createTsLoader } from './lib/load-typescript.mjs'

const definitions = createTsLoader()('src/main/openaiCompatible.ts')
const create = (filePath = 'output.txt') => ({ command: 'create_file', filePath, stdin: 'once' })
const batch = (...commands) => ({ content: '', toolCalls: commands.map((args, index) => ({
  id: 'call-' + index, type: 'function', function: { name: 'run_project_command', arguments: JSON.stringify(args) },
})) })
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-resume-'))
  const root = path.join(dir, 'project')
  const data = path.join(dir, 'data', 'ai-agent')
  fs.mkdirSync(data, { recursive: true })
  fs.mkdirSync(root)
  const file = name => path.join(root, name)
  const request = '修改项目文件并检查'
  let db
  t.after(() => { db?.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  function boot(replies = [], chat = 'chat') {
    db?.close()
    const requests = [], approvals = [], results = []
    const load = createTsLoader({
      electron: { app: { getPath: () => path.dirname(data), getAppPath: () => process.cwd(), isPackaged: true } },
      './openaiCompatible': { ...definitions, invokeOpenAICompatibleChat: async options => {
        requests.push(options)
        const reply = replies.shift()
        if (typeof reply === 'function') return reply(options)
        if (reply instanceof Error) throw reply
        return reply ?? { content: '已核对。', toolCalls: [] }
      } },
    })
    const { ConversationStore } = load('src/main/database/conversations.ts')
    db = new ConversationStore(data)
    const grant = load('src/main/runtime/projects.ts').openProject(root)
    const access = load('src/main/runtime/workspaces.ts')
    if (!db.meta('chat')) {
      db.save({ id: 'chat', projectId: grant.id, title: 'restart test', createdAt: 1, updatedAt: 1 }, [])
      access.updateWorkspace(grant.id, { allowWrite: true, allowDelete: true, execution: 'host' })
    }
    const store = db.projectRun(chat)
    const { chatWithProjectAgent } = load('src/main/projectAgent.ts')
    const context = load('src/main/runtime/projectContext.ts')
    const notice = message => load('src/main/runtime/projectCheckpoint.ts').checkpointNotice(store, message)
    const run = (message = request, overrides = {}) => context.withProjectRoot(root, async () => {
      const answer = await chatWithProjectAgent({
        message, provider: 'openai-compatible', model: 'mock', settings: { apiKey: 'never-persist-this' },
        systemPrompt: 'private-system-prompt', history: [], attachments: [],
        onToken() {}, onToolCall() {}, onToolResult: (_, data) => results.push(JSON.parse(data)),
        confirmTool: async approval => { approvals.push(approval); return true }, ...overrides,
      })
      return { answer, changes: [...context.currentProjectChanges().values()] }
    }, '', store)
    // A failed commit leaves SQLite exactly as it would look after an abrupt exit.
    const interrupt = match => {
      const save = store.save
      store.save = raw => {
        if (match(JSON.parse(raw))) throw new Error('simulated exit')
        save(raw)
      }
    }
    return { db, run, store, requests, approvals, results, notice, load, grant, access, interrupt,
      state: () => JSON.parse(store.read()) }
  }
  return { boot, root, file }
}

test('checkpoint handoff moves one ledger atomically and resumes without replaying the write',async t=>{
  const {boot,root}=fixture(t)
  const a=boot([batch(create()),new Error('offline')])
  await assert.rejects(a.run(),/offline/)
  const payload=a.store.read()
  const run=a.state().run.runId
  const meta=a.db.meta('chat')
  a.db.save({...meta,id:'other'},[])
  a.db.save({...meta,id:'wrong',projectId:'different'},[])
  assert.throws(()=>a.store.handoff('wrong',payload),/同一项目/)
  const b=a.db.projectRun('other')
  b.save('busy')
  assert.throws(()=>a.store.handoff('other',payload),/已有任务/)
  b.clear()
  b.setLocal('private')
  assert.throws(()=>a.store.handoff('other',payload),/本地限定/)
  b.setLocal()
  a.store.handoff('other',payload)
  assert.equal(a.store.read(),undefined)
  assert.equal(a.store.replay.events(run).length,0)
  assert.ok(b.replay.events(run).length>0)
  const next=boot([batch(create())],'other')
  await next.run('/resume')
  assert.deepEqual(fs.readdirSync(root),['output.txt'])
  assert.equal(next.approvals.length,0)
  assert.equal(next.store.read(),undefined)
})

test('project hints share verified symbols across chats and expire on external changes',async t=>{
  const {boot,file}=fixture(t)
  const read=batch({command:'read_text',filePath:'api.ts'})
  fs.writeFileSync(file('api.ts'),'export function first() { return "secret-body" }')
  const a=boot([read])
  await a.run('读取 api.ts')
  a.db.save({...a.db.meta('chat'),id:'other'},[])
  assert.doesNotMatch(a.store.notes().join(),/secret-body/)
  const b=boot([],'other')
  await b.run('分析项目')
  assert.match(JSON.stringify(b.requests[0].messages),/first/)
  fs.writeFileSync(file('api.ts'),'export function second() {}')
  const c=boot([read],'other')
  await c.run('读取 api.ts')
  assert.doesNotMatch(JSON.stringify(c.requests[0].messages),/first/)
  const d=boot()
  await d.run('分析项目')
  assert.match(JSON.stringify(d.requests[0].messages),/second/)
})

test('model restart uses the original task, retains the ledger and never repeats a completed write', async t => {
  const { boot, root } = fixture(t)
  const first = boot([batch(create()), new Error('connection lost')])
  await assert.rejects(first.run(), /connection lost/)
  assert.equal(first.state().stage, 'model')
  assert.equal(first.state().run.steps[0].status, 'completed')
  assert.doesNotMatch(first.store.read(), /never-persist-this|private-system-prompt/)
  const duplicate = batch(create())
  duplicate.toolCalls[0].id = 'other-id'
  const next = boot([duplicate])
  assert.match(next.notice('/checkpoint'), /模型请求/)
  assert.match(next.notice('/checkpoint'), /1 个文件变更/)
  assert.match(next.notice('new request'), /\/resume/)
  const { changes } = await next.run('/resume')
  assert.equal(changes.length, 1)
  assert.equal(next.approvals.length, 0)
  assert.deepEqual(fs.readdirSync(root), ['output.txt'])
  assert.match(next.requests[0].messages.map(m => m.content).join(' '), /修改项目文件并检查/)
  assert.equal(next.store.read(), undefined)
})

test('approval interruption restores the remaining batch and requires fresh approval even in full mode', async t => {
  const { boot, file } = fixture(t)
  const first = boot([batch(create(), create('second.txt'))])
  const controller = new AbortController()
  let confirmations = 0
  await assert.rejects(first.run(undefined, {
    signal: controller.signal, confirmTool: async () => {
      if (++confirmations === 2) controller.abort(new Error('exit during approval'))
      return true
    },
  }), /exit during approval/)
  assert.equal(first.state().stage, 'approval')
  assert.equal(first.state().queue.length, 1)
  const next = boot()
  next.load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  const { answer } = await next.run('/resume', { confirmTool: async () => { confirmations++; return false } })
  assert.equal(confirmations, 3)
  assert.match(answer, /取消/)
  assert.equal(fs.readFileSync(file('output.txt'), 'utf8'), 'once')
  assert.equal(fs.existsSync(file('second.txt')), false)
})

test('native write committed before receipt is recovered by content, without publishing a second file', async t => {
  const { boot, root } = fixture(t)
  const first = boot([batch(create())])
  first.interrupt(state => state.run.steps.length > 0)
  await assert.rejects(first.run(), /simulated exit/)
  assert.equal(first.state().stage, 'edit')
  const next = boot()
  const { changes } = await next.run('/resume')
  assert.equal(changes.length, 1)
  assert.equal(next.approvals.length, 0)
  assert.deepEqual(fs.readdirSync(root), ['output.txt'])
  await next.load('src/main/runtime/codeChanges.ts').undoCodeChanges([changes[0].id])
  assert.deepEqual(fs.readdirSync(root), [])
})

test('ambiguous native changes and revoked rights remain blocked until resolved, discard preserves files', async t => {
  const { boot, file } = fixture(t)
  const first = boot([batch(create())])
  first.interrupt(state => state.run.steps.length > 0)
  await assert.rejects(first.run(), /simulated exit/)
  fs.writeFileSync(file('output.txt'), 'external')
  const next = boot()
  await assert.rejects(next.run('/resume'), /冲突/)
  next.access.updateWorkspace(next.grant.id, { allowWrite: false, allowDelete: false })
  await assert.rejects(next.run('/resume retry'), /权限已变化/)
  assert.equal(next.requests.length, 0)
  assert.match(next.notice('/discard'), /未修改/)
  assert.equal(next.store.read(), undefined)
  assert.equal(fs.readFileSync(file('output.txt'), 'utf8'), 'external')
})

test('interrupted verification requires an explicit retry, fresh approval and current version evidence', async t => {
  const { boot, file } = fixture(t)
  fs.writeFileSync(file('main.js'), 'const n = 1')
  const first = boot([batch({ command: 'replace_text', filePath: 'main.js', search: '1', stdin: '2' })])
  first.interrupt(state => state.verification.latest.some(([command]) => command === 'node --check main.js'))
  await assert.rejects(first.run('修改 main.js 并执行 node --check main.js'), /simulated exit/)
  assert.equal(first.state().stage, 'test')
  assert.equal(first.state().verification.baseline.length, 1)
  const next = boot()
  await assert.rejects(next.run('/resume'), /resume retry/)
  assert.equal(next.approvals.length, 0)
  const { answer } = await next.run('/resume retry')
  assert.match(answer, /node --check main.js 通过/)
  assert.equal(next.approvals.length, 1)
  assert.equal(fs.readFileSync(file('main.js'), 'utf8'), 'const n = 2')
})

test('unknown shell effects are not replayed and deleting the conversation removes the checkpoint', async t => {
  const { boot } = fixture(t)
  const first = boot([batch({ command: 'node --version' })])
  first.interrupt(state => state.run.steps.length > 0)
  await assert.rejects(first.run(), /simulated exit/)
  const next = boot()
  await assert.rejects(next.run('/resume retry'), /不能自动重放/)
  assert.equal(next.approvals.length, 0)
  next.db.delete('chat')
  assert.equal(next.store.read(), undefined)
})

test('partial multi-file patch is held for reconciliation, then restores a single undoable change set', async t => {
  const { boot, file } = fixture(t)
  const edits = ['a.txt', 'b.txt'].map(filePath => ({ action: 'replace', filePath, search: 'old', content: 'new' }))
  for (const item of edits) fs.writeFileSync(file(item.filePath), 'local old')
  const first = boot([batch({ command: 'apply_patch', edits })])
  first.interrupt(state => state.run.steps.length > 0)
  await assert.rejects(first.run(), /simulated exit/)
  fs.writeFileSync(file('b.txt'), 'local old')
  const next = boot()
  await assert.rejects(next.run('/resume retry'), /文件冲突/)
  assert.equal(fs.readFileSync(file('a.txt'), 'utf8'), 'local new')
  assert.equal(fs.readFileSync(file('b.txt'), 'utf8'), 'local old')
  fs.writeFileSync(file('b.txt'), 'local new')
  const { changes } = await next.run('/resume')
  assert.equal(next.approvals.length, 0)
  assert.equal(changes.length, 2)
  await next.load('src/main/runtime/codeChanges.ts').undoCodeChanges(changes.map(item => item.id))
  for (const item of edits) assert.equal(fs.readFileSync(file(item.filePath), 'utf8'), 'local old')
})

test('repeated edits across a lost receipt preserve the original undo snapshot', async t => {
  const { boot, file } = fixture(t)
  fs.writeFileSync(file('input.txt'), 'original')
  const edit = (search, stdin) => ({ command: 'replace_text', filePath: 'input.txt', search, stdin })
  const first = boot([batch(edit('original', 'middle'), edit('middle', 'last'))])
  first.interrupt(state => state.run.steps.length === 2)
  await assert.rejects(first.run(), /simulated exit/)
  const next = boot()
  const { changes } = await next.run('/resume')
  assert.equal(changes.length, 1)
  assert.equal(fs.readFileSync(file('input.txt'), 'utf8'), 'last')
  await next.load('src/main/runtime/codeChanges.ts').undoCodeChanges([changes[0].id])
  assert.equal(fs.readFileSync(file('input.txt'), 'utf8'), 'original')
})

test('same path with a different project directory identity cannot resume', async t => {
  const { boot, root } = fixture(t)
  const first = boot([new Error('lost model')])
  await assert.rejects(first.run(), /lost model/)
  fs.renameSync(root, root + '-original')
  fs.mkdirSync(root)
  const next = boot()
  await assert.rejects(next.run('/resume'), /目录身份/)
  assert.equal(next.requests.length, 0)
})

test('a changed read dependency blocks resume before the model or tools see stale context', async t => {
  const { boot, file } = fixture(t)
  fs.writeFileSync(file('input.txt'), 'original')
  const first = boot([batch({ command: 'read_text', filePath: 'input.txt' }), new Error('lost model')])
  await assert.rejects(first.run(), /lost model/)
  fs.writeFileSync(file('input.txt'), 'updated')
  const next = boot()
  await assert.rejects(next.run('/resume'), /文件冲突/)
  assert.equal(next.requests.length, 0)
  assert.ok(next.store.read())
})

test('changed project scripts block a queued verification before any command can run', async t => {
  const { boot, file } = fixture(t)
  const first = boot([new Error('lost model')])
  await assert.rejects(first.run(), /lost model/)
  fs.writeFileSync(file('package.json'), '{"scripts":{"test":"node test.js"}}')
  const next = boot()
  await assert.rejects(next.run('/resume'), /文件冲突.*package.json/)
  assert.equal(next.requests.length, 0)
  assert.equal(next.approvals.length, 0)
})

test('legacy tasks.json remains readable alongside SQLite project runs', async t => {
  const { root, boot } = fixture(t)
  const prior = boot([new Error('lost model')])
  await assert.rejects(prior.run(), /lost model/)
  const data = path.join(path.dirname(root), 'data')
  const tasks = path.join(data, 'ai-agent', 'tasks.json')
  const json = JSON.stringify([{ id: 'legacy', status: 'running', steps: [], prompt: 'old task' }])
  fs.writeFileSync(tasks, json)
  const next = boot()
  const load = createTsLoader({
    electron: { app: { getPath: () => data }, BrowserWindow: { getAllWindows: () => [] } },
    './agent': {}, './storage': { isRestorePending: () => false }, './runtime/ToolExecutor': {},
  })
  const task = load('src/main/taskRunner.ts').getTask('legacy')
  assert.equal(task.status, 'blocked')
  assert.equal(task.checkpoint.node, 'interrupted')
  assert.equal(fs.readFileSync(tasks, 'utf8'), json)
  assert.equal(next.state().stage, 'model')
})

test('instructions are checked on resume and the original working directory is restored', async t => {
  const { boot, file } = fixture(t)
  fs.mkdirSync(file('nested'))
  const first = boot([new Error('lost model')])
  await assert.rejects(first.run('/cwd nested\n创建 output.txt'), /lost model/)
  fs.writeFileSync(file('nested/AGENTS.md'), 'new rule')
  const next = boot([batch(create())])
  await assert.rejects(next.run('/resume'), /文件冲突/)
  assert.equal(next.requests.length, 0)
  fs.unlinkSync(file('nested/AGENTS.md'))
  await next.run('/resume')
  assert.equal(fs.readFileSync(file('nested/output.txt'), 'utf8'), 'once')
  assert.equal(fs.existsSync(file('output.txt')), false)
})

test('replay links approval, edit and checks to the original step after restart without re-execution', async t => {
  const { boot, file } = fixture(t)
  const command = batch({ ...create('private-file.txt'), stdin: 'secret-source' })
  command.toolCalls[0].id = 'private-call-id'
  const first = boot([command, new Error('private-model-error')])
  await assert.rejects(first.run('修改 private-task 文件'), /private-model-error/)
  const run = first.state().run.runId
  const next = boot()
  const { replayNotice } = next.load('src/main/runtime/projectReplay.ts')
  const store = next.store.replay
  const raw = JSON.stringify(store.events(run))
  assert.doesNotMatch(raw, /secret-source|private-|never-persist-this|sage-resume/)
  assert.match(await replayNotice(store, '/replay list'), /run\/failed/)
  assert.match(await replayNotice(store, '/replay'), /轮次 2 · model · failed/)
  const { changes } = await next.run('/resume')
  assert.equal(next.store.read(), undefined)
  const detail = await replayNotice(store, '/replay ' + run + ' 1')
  assert.match(detail, /approval · approved/)
  assert.match(detail, /change · completed/)
  assert.match(detail, /check · verify_changes · passed/)
  let exported
  await replayNotice(store, '/replay export ' + run, async (_, json) => { exported = JSON.parse(json); return true })
  assert.equal(exported.runId, run)
  assert.equal(exported.events.filter(e => e.kind === 'change').length, 1)
  assert.deepEqual(exported.events.find(e => e.kind === 'change').changeIds, [changes[0].id])
  assert.ok(exported.events.some(e => e.status === 'resumed'))
  assert.ok(exported.events.every((e, i, all) => !i || e.seq > all[i - 1].seq))
  assert.equal(next.approvals.length, 0)
  assert.equal(fs.readFileSync(file('private-file.txt'), 'utf8'), 'secret-source')
})

test('replay locates denied and failed tools and keeps separate runs in one chat', async t => {
  const { boot, file } = fixture(t)
  const env = boot([batch(create())])
  await env.run(undefined, { confirmTool: async () => false })
  const store = env.store.replay
  const { replayNotice } = env.load('src/main/runtime/projectReplay.ts')
  const denied = store.list()[0].run
  assert.match(await replayNotice(store, '/replay'), /步骤 1 · approval · denied/)
  assert.equal(fs.existsSync(file('output.txt')), false)
  const next = boot([batch({ command: 'read_text', filePath: 'missing-private' })])
  await assert.rejects(next.run(), /文件或目录不存在/)
  assert.equal(next.store.replay.list().length, 2)
  assert.match(await replayNotice(next.store.replay, '/replay'), /步骤 1 · tool · read_file · failed/)
  assert.doesNotMatch(await replayNotice(next.store.replay, '/replay ' + denied), /read_file/)
})

test('replay exports only allowlisted fields even for legacy or contaminated rows and isolates chats', async t => {
  const { boot, file } = fixture(t)
  const env = boot()
  const { replayNotice, saveReplay } = env.load('src/main/runtime/projectReplay.ts')
  const store = env.store.replay
  const run = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
  store.append(run, JSON.stringify({ kind: 'tool', status: 'failed', round: 1, step: 2, at: 10,
    operation: 'cat private.txt', changeIds: ['private-id'], cwd: 'C:\\private', args: { token: 'sk-private' },
    diagnostic: 'Bearer private', output: 'private@example.com', durationMs: 'private' }), true)
  const destination = file('export.json')
  await replayNotice(store, '/replay export', (_, json) => saveReplay(destination, json))
  await assert.rejects(saveReplay(destination, 'overwrite'), /文件已存在/)
  const saved = fs.readFileSync(destination, 'utf8')
  assert.doesNotMatch(saved, /private|diagnostic|args|cwd|output/)
  assert.equal(JSON.parse(saved).incomplete, true)
  assert.match(await replayNotice(store, '/replay export', async () => false), /已取消/)
  env.db.save({ id: 'other', title: 'other', createdAt: 1, updatedAt: 1 }, [])
  assert.match(await replayNotice(env.db.projectRun('other').replay, '/replay export ' + run, assert.fail), /没有回放/)
  env.db.delete('chat')
  assert.deepEqual(store.events(run), [])
})

test('replay retention bounds runs and events and signals truncated history', async t => {
  const env = fixture(t).boot()
  const { replayNotice } = env.load('src/main/runtime/projectReplay.ts')
  const store = env.store.replay
  const payload = JSON.stringify({ kind: 'model', status: 'completed', round: 1, at: 10 })
  const run = n => 'aaaaaaaa-aaaa-4aaa-aaaa-' + String(n).padStart(12, '0')
  for (let i = 0; i <= 30; i++) store.append(run(i), payload, true)
  assert.equal(store.list().length, 30)
  assert.deepEqual(store.events(run(0)), [])
  for (let i = 0; i < 1000; i++) store.append(run(30), payload, false)
  assert.equal(store.events(run(30)).length, 1000)
  assert.match(await replayNotice(store, '/replay'), /部分事件缺失/)
})

test('replay storage failure does not repeat or prevent a confirmed write', async t => {
  const { boot, file } = fixture(t)
  const env = boot([batch(create())])
  env.store.replay.append = () => { throw new Error('unavailable') }
  await env.run()
  assert.equal(env.approvals.length, 1)
  assert.equal(fs.readFileSync(file('output.txt'), 'utf8'), 'once')
  assert.equal(env.store.read(), undefined)
})

test('replay links automatic checks and exit codes to an edit without storing command text or stderr', async t => {
  const { boot, file } = fixture(t)
  fs.writeFileSync(file('AGENTS.md'), 'Run node --test private.test.cjs')
  fs.writeFileSync(file('private.test.cjs'), "console.error('private-diagnostic'); process.exit(1)")
  const env = boot([batch(create())])
  await env.run()
  const store = env.store.replay
  const events = store.events(store.list()[0].run).map(row => JSON.parse(row.payload))
  assert.doesNotMatch(JSON.stringify(events), /private|node --test/)
  const edit = events.find(e => e.kind === 'change')
  assert.ok(events.some(e => e.kind === 'baseline' && e.status === 'failed' && e.exitCode === 1))
  assert.ok(events.some(e => e.kind === 'check' && e.exitCode === 1 && e.editStep === edit.step && e.step > edit.step))
  assert.equal(events.at(-1).status, 'partial')
})

test('cost budget pauses before inference, persists across restart and resumes without replaying changes', async t => {
  const { boot, file } = fixture(t)
  const first = boot([{ ...batch(create()), metadata: { inputTokens: 100, outputTokens: 20, totalTokens: 120 } }])
  const budget = first.load('src/main/runtime/projectBudget.ts')
  budget.configureBudget(first.store, 'openai-compatible', 'mock', '{"requests":1,"input":1,"output":4}')
  await assert.rejects(first.run(), /预算不足/)
  const run = first.state().run.runId
  assert.equal(first.requests.length, 1)
  assert.equal(first.approvals.length, 1)
  const before = budget.totals(first.store, run)
  assert.equal(before.cost, 180)
  assert.equal(before.total, 120)
  const next = boot()
  await assert.rejects(next.run('/resume'), /预算不足/)
  assert.equal(next.requests.length, 0)
  budget.configureBudget(next.store, 'openai-compatible', 'mock', '{"requests":3,"input":1,"output":4}')
  await next.run('/resume')
  assert.equal(next.approvals.length, 0)
  assert.equal(fs.readFileSync(file('output.txt'), 'utf8'), 'once')
  assert.equal(next.store.read(), undefined)
  const after = budget.totals(next.store, run)
  assert.ok(after.estimate > 0)
  assert.equal(after.unknown, 1)
  assert.equal(after.cost, 180)
  assert.equal(after.requests, 2)
  assert.match(budget.costReport(next.store, run), /用量未知 1 次/)
})

test('cost checks reserve input and output, reject missing prices, and separate unreported usage', async t => {
  const env = fixture(t).boot()
  const { configureBudget, account } = env.load('src/main/runtime/projectBudget.ts')
  assert.throws(() => configureBudget(env.store, 'openai-compatible', 'mock', '{"usd":1}'), /单价/)
  configureBudget(env.store, 'openai-compatible', 'mock', '{"tokens":500}')
  await assert.rejects(env.run(), /预算不足/)
  configureBudget(env.store, 'openai-compatible', 'mock', '{"usd":0.00001,"input":2,"output":5}')
  await assert.rejects(env.run('/resume'), /预算不足/)
  assert.equal(env.requests.length, 0)
  const row = account({}, undefined, 700, 10, 123, 2)
  assert.equal(row.estimate,710)
  assert.equal(row.retries,2)
  assert.equal(row.total,undefined)
  assert.equal(row.micros,undefined)
  assert.equal(row.estimatedMicros,undefined)
})

test('configured context window preserves earlier constraints, user goal and paired tool results on model requests', async t => {
  const { boot, file } = fixture(t)
  const env = boot([batch({ command:'read_text', filePath:'notes.txt' })])
  const { configureBudget, costReport } = env.load('src/main/runtime/projectBudget.ts')
  const { estimateTokens } = env.load('src/main/runtime/modelContext.ts')
  const history = Array.from({length:30},(_,i) => ({
    role: i % 2 ? 'assistant' : 'user', content: i === 0 ? '禁止修改数据库' : 'previous '.repeat(900)
  }))
  fs.writeFileSync(file('notes.txt'), 'contents '.repeat(4000))
  configureBudget(env.store, 'openai-compatible', 'mock', '{"window":16384}')
  await env.run('读取 notes.txt 并解释内容', { history })
  assert.equal(env.requests.length, 2)
  for (const req of env.requests) {
    const serialized = JSON.stringify(req.messages)
    assert.match(serialized, /禁止修改数据库/)
    assert.match(serialized, /读取 notes.txt 并解释内容/)
    definitions.assertCompatibleToolHistory(req.messages)
    assert.ok(req.messages.reduce((n,m)=>n+estimateTokens(m),0) + req.maxTokens + estimateTokens(req.tools[0]) + 128 <= 16384)
  }
  assert.match(costReport(env.store), /计价 未知/)
})

test('local project route survives restarts until explicitly cleared', t => {
  const { boot } = fixture(t)
  boot([]).store.setLocal('model:3b')
  const session = boot([])
  assert.equal(session.store.local(),'model:3b')
  session.store.setLocal()
  assert.equal(boot([]).store.local(),undefined)
})

test('stopping during thought or after reads releases the conversation, completed edits remain recoverable', async t => {
  for (const action of [undefined, { command: 'read_text', filePath: 'in.txt' }, create()]) {
    const { boot, file } = fixture(t)
    fs.writeFileSync(file('in.txt'), 'readable')
    const controller = new AbortController()
    const stop = () => { controller.abort(new Error('user stopped')); throw controller.signal.reason }
    const env = boot(action ? [batch(action), stop] : [stop])
    await assert.rejects(env.run('查看项目文件', { signal: controller.signal }), /user stopped/)
    if (action?.command === 'create_file') {
      assert.match(env.notice('/checkpoint'), /\/resume/)
      assert.equal(fs.readFileSync(file('output.txt'), 'utf8'), 'once')
    } else {
      assert.equal(env.store.read(), undefined)
      assert.equal((await env.run('只回复已核对')).answer, '已核对。')
    }
  }
})

test('stopping a host process waits for exit, records changes and never replays side effects', async t => {
  const { boot, file } = fixture(t)
  fs.writeFileSync(file('child.cjs'), "require('fs').writeFileSync('started.txt',process.ppid+' '+process.pid);setTimeout(()=>{},15000)")
  const command = process.platform === 'win32'
    ? "node child.cjs; Set-Content late.txt late"
    : 'echo $$ > started.txt; sleep 15; echo late > late.txt'
  const env = boot([batch({ command })])
  const controller = new AbortController()
  const pending = assert.rejects(env.run('执行命令', { signal: controller.signal }), /user stopped/)
  const end = Date.now() + 10000
  let pid, childPid
  try {
    while (Date.now() < end) {
      if (fs.existsSync(file('started.txt'))) {
        ;[pid, childPid] = fs.readFileSync(file('started.txt'), 'utf8').trim().split(' ').map(Number)
        if (pid) break
      }
      await new Promise(resolve => setTimeout(resolve, 40))
    }
  } finally { controller.abort(new Error('user stopped')); await pending }
  assert.ok(pid > 0)
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  if (process.platform === 'win32') {
    assert.ok(childPid > 0)
    assert.throws(() => process.kill(childPid, 0), { code: 'ESRCH' })
  }
  assert.equal(fs.existsSync(file('late.txt')), false)
  assert.equal(env.state().changes.length, 1)
  assert.match(env.notice('/resume'), /进程已退出.*副作用/)
  await assert.rejects(env.run('/resume'), /不能自动重放/)
  env.notice('/discard')
  assert.equal(fs.existsSync(file('started.txt')), true)
  assert.equal(env.approvals.length, 1)
})

test('incomplete staged file survives restart and resumes at the next part without intermediate writes',async t=>{
  const {boot,file}=fixture(t)
  const part=(index,content)=>({content:'',toolCalls:[{id:'part-'+index,type:'function',
    function:{name:'stage_file',arguments:JSON.stringify({filePath:'report.txt',index,total:2,content})}}]})
  const first=boot([part(1,'第一行\n'),new Error('offline')])
  await assert.rejects(first.run('创建长文件 report.txt'),/offline/)
  assert.equal(first.approvals.length,0)
  assert.equal(fs.existsSync(file('report.txt')),false)
  assert.match(first.notice('/checkpoint'),/已暂存 report.txt 1\/2/)
  const second=boot([part(2,'最后一行')])
  await second.run('/resume')
  assert.match(second.requests[0].messages[0].content,/下一段编号 2/)
  assert.equal(second.approvals.length,1)
  assert.equal(fs.readFileSync(file('report.txt'),'utf8'),'第一行\n最后一行')
  assert.equal(second.store.read(),undefined)
})

test('empty checkpoints use one message across status and resume after reopening', t => {
  const { boot } = fixture(t)
  for (const command of ['/checkpoint', '/resume', '/resume retry', '/discard']) {
    assert.equal(boot().notice(command), '当前会话没有待恢复的任务，可以直接发送新消息。')
  }
})
