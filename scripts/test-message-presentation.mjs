import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const { pairToolRuns, cleanScene } = createTsLoader()('src/renderer/src/messagePresentation.ts')

test('tool records contain one entry per actual call and pair results by name', () => {
  const calls = [
    { toolName: 'read_file', input: { filePath: 'first.ts' } },
    { toolName: 'write_file', input: { filePath: 'next.ts' } },
    { toolName: 'read_file', input: { filePath: 'last.ts' } },
  ]
  const results = [
    { toolName: 'write_file', result: 'written' },
    { toolName: 'read_file', result: 'first content' },
    { toolName: 'read_file', result: 'last content' },
  ]
  const runs = pairToolRuns(calls, results)
  assert.equal(runs.length, 3)
  assert.deepEqual(Array.from(runs, run => run.result), ['first content', 'written', 'last content'])
  assert.equal(results.length, 3)
})

test('a missing tool result does not borrow a different tool output', () => {
  const runs = pairToolRuns([
    { toolName: 'read_file', input: {} },
    { toolName: 'write_file', input: {} },
  ], [{ toolName: 'write_file', result: 'failed: denied' }])
  assert.equal(runs[0].result, undefined)
  assert.equal(runs[1].result, 'failed: denied')
})

test('diagnostic timings are separated from scene names including historical labels', () => {
  assert.equal(cleanScene('Agent/工具 · 路由 3 ms · 首字 8786 ms'), 'Agent/工具')
  assert.equal(cleanScene('知识库增强'), '知识库增强')
})
