import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTsLoader } from './lib/load-typescript.mjs';

test('evidence is a persisted snapshot, independent of later retrieval and source deletion', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-evidence-'));
  t.after(() => { store.closeConversationStore(); fs.rmSync(root, { recursive: true, force: true }) });
  const load = createTsLoader({ electron: { app: { getPath: () => root } } });
  const { captureEvidence } = load('src/shared/evidence.ts');
  const store = load('src/main/storage.ts');
  const sources = [1, 2].map(index => ({ index, documentId: `doc-${index}`, chunkId: `chunk-${index}`, version: 'v1', source: '同名.md', content: `原文${index}` }));
  const evidence = captureEvidence(sources);
  await store.saveConversation({ id: 'evidence-chat', title: 'test', createdAt: 1, updatedAt: 1 }, [{ id: 'answer', role: 'assistant', content: '结论[1]', modelInfo: { model: 'test', scene: 'rag', evidence } }]);
  sources[0].content = 'changed'; sources.length = 0;
  const restored = store.loadConversation('evidence-chat')[0].modelInfo.evidence;
  assert.equal(restored.sources.length, 2);
  assert.equal(restored.sources[0].content, '原文1');
  assert.notEqual(restored.sources[0].documentId, restored.sources[1].documentId);
  assert.equal(captureEvidence(restored.sources, 'fallback').sources.length, 0);
  assert.equal(store.loadConversation('missing').length, 0);
});

test('conversation switching shares reads and honours pending saves and SQLite reopen', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-switch-'))
  t.after(() => { store.closeConversationStore(); fs.rmSync(root, { recursive: true, force: true }) })
  const load = createTsLoader({ electron: { app: { getPath: () => root } } })
  const store = load('src/main/storage.ts')
  const meta = { id: 'long-chat', title: 'test', createdAt: 1, updatedAt: 1 }
  const save = content => store.saveConversation(meta, [{ id: 'first', role: 'user', content }])
  await save('first')
  const a = store.loadConversationAsync(meta.id)
  const b = store.loadConversationAsync(meta.id)
  assert.equal(a, b)
  assert.equal((await a)[0].content, 'first')
  const saving = save('second')
  assert.equal((await store.loadConversationAsync(meta.id))[0].content, 'second')
  await saving
  assert.equal((await store.loadConversationAsync(meta.id))[0].content, 'second')
  store.closeConversationStore()
  assert.equal((await store.loadConversationAsync(meta.id))[0].content, 'second')
  assert.equal((await store.loadConversationAsync('missing')).length, 0)
})

test('history pages start at the tail and saving a suffix preserves its earlier messages', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-page-'))
  t.after(() => { store.closeConversationStore(); fs.rmSync(root, { recursive: true, force: true }) })
  const store = createTsLoader({ electron: { app: { getPath: () => root } } })('src/main/storage.ts')
  const meta = { id: 'paged', title: 'test', createdAt: 1, updatedAt: 1 }
  const messages = Array.from({ length: 23 }, (_, i) => ({
    id: 'm' + i, role: 'user', content: '历史 {\n'.repeat(2400) + i,
  }))
  await store.saveConversation(meta, messages)
  const recent = await store.loadConversationPage(meta.id)
  assert.equal(recent.hasOlder, true)
  assert.deepEqual(Array.from(recent.messages, m => m.id), messages.slice(-8).map(m => m.id))
  const older = await store.loadConversationPage(meta.id, recent.messages[0].id)
  assert.deepEqual(Array.from(older.messages, m => m.id), messages.slice(7, 15).map(m => m.id))
  const target = await store.loadConversationPage(meta.id, recent.messages[0].id, 'm2')
  assert.equal(target.hasOlder, false)
  assert.equal(target.messages[2].id, 'm2')
  await store.saveConversation(meta, [...recent.messages, { id: 'new', role: 'user', content: '新消息' }], recent.messages[0].id)
  assert.deepEqual(Array.from(store.loadConversation(meta.id), m => m.id), [...messages.map(m => m.id), 'new'])
  await assert.rejects(store.saveConversation(meta, [], 'missing'), /边界/)
})

test('same-name evidence uses the shortest unique parent across Windows and POSIX paths', () => {
  const { sourceLabel } = createTsLoader()('src/shared/evidence.ts')
  const sources = ['C:\\samples\\docs\\sync.txt', '/other/docs/sync.txt'].map((originalPath, i) =>
    ({ originalPath, source: 'sync.txt', documentId: String(i) }))
  assert.equal(sourceLabel(sources[0], sources), 'samples/docs/sync.txt')
  assert.equal(sourceLabel(sources[1], sources), 'other/docs/sync.txt')
  assert.equal(sourceLabel(sources[0], [sources[0], sources[0]]), 'sync.txt')
})
