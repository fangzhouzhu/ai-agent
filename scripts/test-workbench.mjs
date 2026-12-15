import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const load = createTsLoader()
const { prepareHistory, historyBudget } = load('src/shared/chatContext.ts')
const { createToolGuard } = load('src/main/runtime/toolGuard.ts')

test('history is bounded, preserves recent questions, and does not mutate the transcript', () => {
  const history = Array.from({ length: 20 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user', content: '消息' + i, attachments: [i]
  }))
  const result = prepareHistory(history)
  assert.equal(result.recent.length, 6)
  assert.match(result.recent[0].content, /消息12/)
  assert.doesNotMatch(result.notes, /消息13/)
  assert.equal(history[14].content, '消息14')
  assert.equal(result.recent.at(-1).attachments[0], 19)
  history[19].content = '文'.repeat(80000)
  const bounded = prepareHistory(history)
  assert.ok(bounded.characters <= historyBudget)
  assert.equal(bounded.characters, bounded.recent.reduce((sum,m) => sum + m.content.length, 0))
  assert.equal(bounded.recent[0].role, 'user')
  assert.match(bounded.recent.at(-1).content, /截短/)
})

test('repeat guard scopes equivalent arguments and permits configured read retries', () => {
  const guard = createToolGuard()
  guard('write_file', { a: 1, b: 2 })
  guard('write_file', { b: 2, a: 1 })
  assert.throws(() => guard('write_file', { a: 1, b: 2 }), /重复/)
  guard('write_file', { a: 2 })
  createToolGuard()('write_file', { a: 1, b: 2 })
  const readGuard = createToolGuard({ repeatableTools: ['read_file'] })
  for (let i = 0; i < 5; i++) readGuard('read_file', { filePath: 'index.html' })
})
