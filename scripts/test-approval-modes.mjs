import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-approval-modes-'))
let sequence = 0
after(() => {
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep))
  fs.rmSync(root, { recursive: true, force: true })
})
function environment() {
  const dir = path.join(root, String(sequence++))
  const modes = createTsLoader({ electron: { app: { getPath: () => dir } } })('src/main/runtime/approvalMode.ts')
  return { dir, modes }
}

test('regular and task defaults are separate and updates preserve the other choice', () => {
  const { modes } = environment()
  assert.deepEqual({ ...modes.getApprovalSettings() }, { regular: 'auto', task: 'auto' })
  modes.setApprovalMode('ask', 'task')
  assert.deepEqual({ ...modes.getApprovalSettings() }, { regular: 'auto', task: 'ask' })
  modes.setApprovalMode('ask', 'regular')
  assert.deepEqual({ ...modes.getApprovalSettings() }, { regular: 'ask', task: 'ask' })
  modes.setApprovalMode('auto', 'task')
  assert.deepEqual({ ...modes.getApprovalSettings() }, { regular: 'ask', task: 'auto' })
  assert.throws(() => modes.setApprovalMode('unknown', 'task'), /无效/)
  assert.throws(() => modes.setApprovalMode('full', 'unknown'), /无效/)
})

test('legacy single-mode settings preserve the previous choice for both scenarios', () => {
  const { dir, modes } = environment()
  fs.mkdirSync(path.join(dir, 'ai-agent'), { recursive: true })
  const file = path.join(dir, 'ai-agent/approval-mode.json')
  fs.writeFileSync(file, JSON.stringify({ mode: 'ask' }))
  assert.deepEqual({ ...modes.getApprovalSettings() }, { regular: 'ask', task: 'ask' })
  modes.setApprovalMode('full', 'task')
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { regular: 'ask', task: 'full' })
  fs.writeFileSync(file, '{broken')
  assert.throws(() => modes.getApprovalSettings())
})

test('concurrent regular and task runs use independent approval choices through async calls', async () => {
  const { modes } = environment()
  modes.setApprovalMode('ask', 'regular')
  modes.setApprovalMode('full', 'task')
  const observed = await Promise.all(['regular', 'task'].map(scope => modes.withApprovalScope(scope, async () => {
    await new Promise(resolve => setImmediate(resolve))
    return [modes.getApprovalMode(), modes.resolveApprovalRequirement(['write'], true)]
  })))
  assert.deepEqual(observed, [['ask', true], ['full', false]])
  assert.equal(modes.getApprovalMode(), 'ask')
})
