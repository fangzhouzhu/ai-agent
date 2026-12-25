import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTsLoader } from './lib/load-typescript.mjs'

const plan = { name: '报告', prompt: '生成本周报告', time: '09:00', frequency: 'daily', weekday: 1 }
const start = +new Date(2026, 11, 14, 8, 55)
const due = +new Date(2026, 11, 14, 9, 0)
function fixture() {
  let rows = [], writesBlocked = false
  const tasks = []
  const load = createTsLoader({
    electron: { app: { getPath: () => '.' } },
    './logger': { writeAppLog() {} },
    './persistence': {
      readActiveConfig: () => structuredClone(rows),
      atomicWriteJsonSync: (_, data) => {
        if (writesBlocked) throw new Error('disk full')
        rows = JSON.parse(data)
      }
    },
    '../storage': { isRestorePending: () => false },
    '../taskRunner': {
      hasScheduleInProgress: id => tasks.some(t => t.scheduleId === id && !['completed','failed','cancelled'].includes(t.status)),
      createAndRunTask: (prompt, _, scheduleId, scope, modelSelection) => {
        const id = String(tasks.length + 1)
        tasks.push({ prompt, id, status: 'pending', scheduleId, modelSelection })
        return id
      }
    }
  })
  return { ...load('src/main/runtime/automation.ts'), tasks, block: () => { writesBlocked = true } }
}

test('local recurrence advances across exact boundaries, weeks and years', () => {
  const { nextOccurrence } = createTsLoader()('src/shared/automation.ts')
  assert.equal(nextOccurrence(plan, start), due)
  assert.equal(nextOccurrence(plan, due), +new Date(2026, 11, 15, 9))
  assert.equal(nextOccurrence({ ...plan, frequency: 'weekly' }, due), +new Date(2026, 11, 21, 9))
  assert.equal(nextOccurrence({ ...plan, frequency: 'hourly' }, +new Date(2026,11,31,23,59)), +new Date(2027,0,1))
})

test('scheduled runs claim each occurrence once and never overlap paused or blocked work', () => {
  const api = fixture()
  const [{ id }] = api.updateSchedule({ action: 'save', plan }, start)
  api.dispatchDue(start)
  assert.equal(api.tasks.length, 0)
  api.dispatchDue(due)
  api.dispatchDue(due + 20000)
  assert.equal(api.tasks.length, 1)
  assert.equal(api.tasks[0].scheduleId, id)
  api.tasks[0].status = 'blocked'
  api.dispatchDue(api.listSchedules()[0].next)
  assert.equal(api.tasks.length, 1)
  assert.match(api.listSchedules()[0].issue, /未结束/)
  api.tasks[0].status = 'completed'
  api.updateSchedule({ action: 'toggle', id }, start)
  api.dispatchDue(due)
  assert.equal(api.tasks.length, 1)
  api.updateSchedule({ action: 'run', id })
  assert.equal(api.tasks.length, 2)
  api.updateSchedule({ action: 'delete', id })
  assert.equal(api.listSchedules().length, 0)
})

test('scheduled and manual runs keep only model identifiers and can return to global routing', () => {
  const api = fixture()
  const model = { provider: 'openai-compatible', profileId: 'one', model: 'same-name' }
  const [saved] = api.updateSchedule({ action: 'save', plan: { ...plan, modelSelection: { ...model, apiKey: 'discard' } } }, start)
  const id = saved.id
  assert.deepEqual(api.listSchedules()[0].modelSelection, model)
  api.dispatchDue(due)
  assert.deepEqual(structuredClone(api.tasks[0].modelSelection), model)
  api.tasks[0].status = 'completed'
  const local = { provider: 'ollama', model: 'local' }
  api.updateSchedule({ action: 'save', id, plan: { ...plan, modelSelection: local } })
  api.updateSchedule({ action: 'run', id })
  assert.deepEqual(structuredClone(api.tasks[1].modelSelection), local)
  api.tasks[1].status = 'completed'
  api.updateSchedule({ action: 'save', id, plan })
  api.updateSchedule({ action: 'run', id })
  assert.equal(api.tasks[2].modelSelection, undefined)
  assert.throws(() => api.validatePlan({ ...plan, modelSelection: { ...model, profileId: '' } }), /模型/)
})

test('invalid plans, missed slots and failed claims cannot trigger tasks', () => {
  const api = fixture()
  assert.throws(() => api.validatePlan({ ...plan, time: '25:00' }))
  api.updateSchedule({ action: 'save', plan }, start)
  api.dispatchDue(due + 91000)
  assert.match(api.listSchedules()[0].issue, /跳过/)
  api.block()
  assert.throws(() => api.dispatchDue(api.listSchedules()[0].next), /disk full/)
  assert.equal(api.tasks.length, 0)
})

test('output index uses actual receipts, ignores reverted changes and never sends image bytes', async () => {
  const { listOutputs, previewOutput } = createTsLoader({
    '../storage': {
      listConversations: () => [{ id: 'chat', title: '对话', updatedAt: 2 }],
      loadConversation: () => [{ id: 'answer', role: 'assistant', content: '文件已保存到 fake.pdf',
        attachments: [{ source: 'generated', name: 'picture', dataUrl: 'private' }],
        fileChanges: [{ id: 'gone', filePath: 'gone' }, { id: 'real', filePath: 'real' }],
        toolResults: [{ toolName: 'write_file', result: 'result' }] }]
    },
    './workspaces': { assertWorkspaceAccess: () => { throw new Error('unexpected path lookup') } },
    '../taskRunner': { getTask: () => ({ result: 'report', outputFiles: [] }), listTasks: () => [{ id: 'task', status: 'completed', title: '报告', result: 'done', updatedAt: 3, outputFiles: ['report.pdf'] }] },
    './artifactValidation': { artifactPathFromToolResult: () => 'output.txt' },
    './codeChanges': { getCodeChanges: ([id]) => [{ id, filePath: id, relativePath: id, reverted: id === 'gone' }] }
  })('src/main/runtime/outputs.ts')
  const rows = await listOutputs()
  assert.equal((await previewOutput(rows[0])).content, 'report')
  await assert.rejects(previewOutput({ kind: 'file', taskId: 'task', path: 'unknown.txt' }), /来源记录/)
  assert.equal(rows.length, 5)
  assert.equal(rows[0].taskId, 'task')
  assert.doesNotMatch(JSON.stringify(rows), /private|fake|gone/)
})

test('wake at the nearest enabled deadline and record exact late/skip boundary', () => {
  const api = fixture()
  assert.equal(api.scheduleDelay([], start), 20000)
  assert.equal(api.scheduleDelay([{enabled:false,next:start},{enabled:true,next:start+245}], start),245)
  assert.equal(api.scheduleDelay([{enabled:true,next:start}], start),1)
  api.updateSchedule({action:'save',plan},start)
  api.dispatchDue(due+90000)
  assert.equal(api.tasks.length,1)
  const [item] = api.listSchedules()
  assert.equal(item.lastSlot,due)
  assert.equal(item.checkedAt,due+90000)
  api.dispatchDue(item.next+90001)
  assert.match(api.listSchedules()[0].issue,/90 秒/)
  assert.equal(api.tasks.length,1)
})
