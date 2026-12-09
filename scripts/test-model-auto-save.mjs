import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const { createModelSettingsAutoSave } = createTsLoader()('src/renderer/src/modelSettingsAutoSave.ts')
const tick = () => new Promise(resolve => setImmediate(resolve))

test('auto-save serializes writes and stale responses cannot replace newer edits', async () => {
  const writes = [], saved = [], drafts = [], states = [], releases = []
  const saver = createModelSettingsAutoSave({
    persist: config => { writes.push(config); return new Promise(resolve => releases.push(() => resolve(config))) },
    onSaved: config => saved.push(config), onDraft: config => drafts.push(config), onState: state => states.push(state.status),
  })
  const first = { value: 1 }, latest = { value: 2 }
  void saver.save(first); void saver.save(latest)
  await tick()
  assert.deepEqual(writes, [first])
  releases.shift()(); await tick()
  assert.deepEqual(writes, [first, latest])
  assert.equal(drafts.at(-1), latest)
  assert.equal(states.at(-1), 'saving')
  releases.shift()(); await saver.flush()
  assert.deepEqual(saved, [first, latest])
  assert.equal(drafts.at(-1), latest)
  assert.equal(saver.pending(), null)
  assert.equal(states.at(-1), 'saved')
})

test('failed auto-save preserves edits for retry and never reports success early', async () => {
  let fail = true; const saved = [], states = []
  const config = { value: 'edited' }
  const saver = createModelSettingsAutoSave({
    persist: async config => { if (fail) throw Error('disk full'); return config },
    onSaved: config => saved.push(config), onDraft: () => {}, onState: state => states.push(state),
  })
  await saver.save(config)
  assert.equal(saved.length, 0)
  assert.equal(states.at(-1).status, 'error')
  assert.equal(saver.pending(), config)
  fail = false; await saver.retry()
  assert.equal(saved.at(-1), config)
  assert.equal(saver.pending(), null)
  assert.equal(states.at(-1).status, 'saved')
})
