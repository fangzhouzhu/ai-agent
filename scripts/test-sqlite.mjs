import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const meta = { id: 'legacy', title: '旧标题', projectId: 'project', agentProfileId: 'agent', createdAt: 1, updatedAt: 2 }
const messages = [
  { id: 'q', role: 'user', content: '问题', attachments: [{ id: 'image', filePath: 'images/a.png' }] },
  { id: 'a', role: 'assistant', content: '回答', bookmarked: true, toolResults: [{ toolName: 'demo', result: 'ok' }] },
]

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-sqlite-'))
  const load = createTsLoader({ electron: { app: { getPath: () => root } } })
  const store = load('src/main/storage.ts')
  const dir = store.getDataDir()
  const index = path.join(dir, 'index.json')
  const chat = path.join(dir, 'conversations', 'legacy.json')
  fs.mkdirSync(path.dirname(chat))
  fs.writeFileSync(index, JSON.stringify([meta]))
  fs.writeFileSync(chat, JSON.stringify(messages))
  t.after(() => {
    store.closeConversationStore()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { store, dir, index, chat }
}

test('imports legacy backup, preserves source and never resurrects deleted conversations', async t => {
  const { store, chat, index } = fixture(t)
  fs.copyFileSync(chat, chat + '.bak')
  fs.writeFileSync(chat, '{')
  assert.equal(JSON.stringify(store.loadConversation(meta.id)), JSON.stringify(messages))
  assert.equal(store.getConversationMeta(meta.id).agentProfileId, 'agent')
  await store.deleteConversation(meta.id)
  store.closeConversationStore()
  assert.equal(store.listConversations().length, 0)
  assert.equal(store.loadConversation(meta.id).length, 0)
  assert.equal(fs.readFileSync(chat, 'utf8'), '{')
  assert.equal(fs.readFileSync(index, 'utf8'), JSON.stringify([meta]))
  const backup = await store.createBackupSnapshot()
  assert.ok(!backup.files.some(f => f.relativePath.startsWith('conversations')))
})

test('an empty snapshot cannot erase a conversation or its loaded page', async t => {
  const { store } = fixture(t)
  for (const before of [undefined, 'a']) {
    await assert.rejects(store.saveConversation({ ...meta, title: '新对话' }, [], before), /空消息/)
    store.closeConversationStore()
    assert.equal(store.getConversationMeta(meta.id).title, meta.title)
    assert.deepEqual((await store.loadConversationPage(meta.id)).messages.map(m => m.id), ['q', 'a'])
  }
})

test('incomplete import rolls back the schema and retries after repair', t => {
  const { store, index } = fixture(t)
  fs.writeFileSync(index, JSON.stringify([meta, { ...meta, id: 'missing' }]))
  assert.throws(() => store.listConversations(), /missing/)
  fs.writeFileSync(index, JSON.stringify([meta]))
  assert.equal(store.listConversations().length, 1)
  assert.equal(store.loadConversation(meta.id).length, 2)
})

test('incremental changes preserve hidden history and roll back failed tail replacements', async t => {
  const { store } = fixture(t)
  const checkpoint = { ...messages[1], content: 'partial', isStopped: true }
  const withKnowledge = { ...meta, knowledgeBaseId: 'product-guides' }
  await store.saveConversation(withKnowledge, [checkpoint], undefined, { retained: 2, anchor: 'a', editCount: 1 })
  store.closeConversationStore()
  assert.equal(store.loadConversation(meta.id)[1].isStopped, true)
  assert.equal(store.getConversationMeta(meta.id).knowledgeBaseId, 'product-guides')
  await assert.rejects(store.saveConversation({ ...meta, title: 'broken' }, [], 'a', { retained: 1, anchor: 'missing', editCount: 0 }))
  assert.equal(store.getConversationMeta(meta.id).title, meta.title)
  assert.equal(store.getConversationMeta(meta.id).knowledgeBaseId, 'product-guides')
  assert.equal(store.loadConversation(meta.id)[1].content, 'partial')
  await store.saveConversation(meta, [{ ...messages[1], id: 'new' }], 'a')
  assert.deepEqual(Array.from(store.loadConversation(meta.id), m => m.id), ['q', 'new'])
  const appended = { ...messages[1], id: 'extra' }
  await store.saveConversation(meta, [appended], 'new', { retained: 1, anchor: 'new', editCount: 0 })
  assert.deepEqual(Array.from(store.loadConversation(meta.id), m => m.id), ['q', 'new', 'extra'])
  await assert.rejects(store.saveConversation(meta, [messages[0]], 'new', { retained: 1, anchor: 'new', editCount: 0 }))
  assert.equal(store.loadConversation(meta.id)[2].id, 'extra', 'failed insert rolls back the tail deletion')
  await store.saveConversation(meta, [], 'new', { retained: 1, anchor: 'new', editCount: 0 })
  await assert.rejects(store.saveConversation(meta, [messages[0], messages[0]]))
  assert.equal(store.loadConversation(meta.id).length, 2)
})

test('v1 snapshot contains committed data only and restore validates before swapping', async t => {
  const { store } = fixture(t)
  await store.saveConversation(meta, [{ ...messages[0], content: 'fresh' }])
  const snapshot = await store.createBackupSnapshot()
  assert.ok(!snapshot.files.some(f => f.relativePath.includes('.sqlite')))
  const file = snapshot.files.find(f => f.relativePath === 'conversations/legacy.json')
  assert.equal(JSON.parse(Buffer.from(file.dataBase64, 'base64'))[0].content, 'fresh')
  await store.deleteConversation(meta.id)
  await assert.rejects(store.restoreBackupSnapshot({ ...snapshot, files: snapshot.files.filter(f => f !== file) }))
  assert.equal(store.listConversations().length, 0)
  await store.restoreBackupSnapshot(snapshot)
  assert.equal(store.loadConversation(meta.id)[0].content, 'fresh')
  await assert.rejects(store.saveConversation(meta, []), /恢复/)
})

test('renderer sends only changed message bodies and includes reordered tails', () => {
  const { messageDelta } = createTsLoader()('src/renderer/src/conversationPersistence.ts')
  const edited = { ...messages[1], bookmarked: false }
  const delta = messageDelta([messages[0], edited], messages)
  assert.deepEqual(Array.from(delta.changes), [edited])
  assert.deepEqual({ ...delta.patch }, { retained: 2, anchor: 'a', editCount: 1 })
  assert.equal(messageDelta(messages.slice().reverse(), messages).changes.length, 2)
})

test('model selection survives switching, renaming and reopening two conversations', async t => {
  const { store } = fixture(t)
  const a = { provider: 'ollama', model: 'A' }
  const b = { provider: 'openai-compatible', model: 'B', profileId: 'api' }
  await store.saveConversation({ ...meta, modelSelection: a }, messages)
  await store.saveConversation({ ...meta, id: 'second', modelSelection: b }, [])
  await store.updateConversationMeta({ ...store.getConversationMeta(meta.id), title: 'new' })
  store.closeConversationStore()
  const chats = structuredClone(store.listConversations())
  assert.deepEqual(chats.find(c => c.id === meta.id).modelSelection, a)
  assert.deepEqual(chats.find(c => c.id === 'second').modelSelection, b)
  assert.deepEqual(structuredClone(store.loadConversation(meta.id)), messages)
})
