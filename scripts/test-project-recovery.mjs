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
  function boot(replies = []) {
    db?.close()
    const requests = [], approvals = [], results = []
    const load = createTsLoader({
      electron: { app: { getPath: () => path.dirname(data), getAppPath: () => process.cwd(), isPackaged: true } },
      './openaiCompatible': { ...definitions, invokeOpenAICompatibleChat: async options => {
        requests.push(options)
        const reply = replies.shift()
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
    const store = db.projectRun('chat')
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
