import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const meta = { id: 'one', title: '对话', createdAt: 1, updatedAt: 2 }
const msg = { id: 'm', role: 'assistant', content: '索引测试', attachments: [{ id: 'img', dataUrl: 'data:image/png;base64,aGVsbG8=' }] }
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-store-'))
  const load = createTsLoader({ electron: { app: { getPath: () => root } } })
  const location = load('src/main/runtime/dataLocation.ts')
  const store = load('src/main/storage.ts')
  t.after(() => { store.closeConversationStore(); fs.rmSync(root, { recursive: true, force: true }) })
  return { root, store, location, load }
}

test('images share a local object across chats, survive deletion and follow a verified data copy', async t => {
  const { root, store, location, load } = setup(t)
  await store.saveConversation(meta, [msg])
  await store.saveConversation({ ...meta, id: 'two' }, [msg])
  const file = store.loadConversation('one')[0].attachments[0].filePath
  assert.equal(store.loadConversation('two')[0].attachments[0].filePath, file)
  await store.deleteConversation('one')
  assert.equal(fs.readdirSync(path.dirname(file)).length, 1)
  assert.equal((await location.storageInfo()).sizes.images, 5)
  assert.throws(() => location.selectDirectory(store.getDataDir(), true))
  location.selectDirectory(root, false)
  const old = store.getDataDir()
  store.closeConversationStore()
  const { ConversationStore } = load('src/main/database/conversations.ts')
  await location.applyPendingMove(async target => {
    const db = new ConversationStore(target)
    try { db.verify() } finally { db.close() }
  })
  assert.notEqual(store.getDataDir(), old)
  assert.ok(fs.existsSync(file))
  const restored = store.loadConversation('two')[0].attachments[0]
  assert.notEqual(restored.filePath, file)
  assert.equal(restored.dataUrl, msg.attachments[0].dataUrl)
  assert.equal(location.location().pending, undefined)
})

test('invalid copy never becomes active and existing destinations are refused', async t => {
  const { root, store, location } = setup(t)
  const old = store.getDataDir()
  location.selectDirectory(root, false)
  await assert.rejects(location.applyPendingMove(async () => { throw new Error('integrity') }), /integrity/)
  assert.equal(store.getDataDir(), old)
  assert.throws(() => location.selectDirectory(root, false))
})

test('daily rotation retains seven completed backups and ignores unrelated files', async t => {
  const { location, store, load, root } = setup(t)
  await store.saveConversation(meta, [msg])
  await store.saveModelSettings({ online: { apiKey: 'test-private' } })
  const { ConversationStore } = load('src/main/database/conversations.ts')
  const { writeBackup } = load('src/main/database/backup.ts')
  const write = async path => {
    const db = new ConversationStore(store.getDataDir(), true)
    try { await writeBackup(store.getDataDir(), path, db) } finally { db.close() }
  }
  location.selectDirectory(root, true)
  const dir = location.backupRoot()
  fs.writeFileSync(path.join(dir, 'personal.json'), '{}')
  await location.dailyBackup(write)
  assert.equal(fs.readdirSync(dir).length, 1)
  location.updateLocation({ automatic: true })
  for (let day = 1; day <= 8; day++) await location.dailyBackup(write, new Date(2026, 0, day, 12))
  await location.dailyBackup(async () => assert.fail('duplicate backup'), new Date(2026, 0, 8, 12))
  await assert.rejects(location.dailyBackup(async () => { throw Error('full') }, new Date(2026, 0, 9, 12)))
  const names = fs.readdirSync(dir)
  assert.equal(names.length, 8)
  assert.ok(names.includes('personal.json'))
  const snapshot = JSON.parse(fs.readFileSync(path.join(dir, names.find(name => name.startsWith('sage-auto-')))))
  assert.ok(!JSON.stringify(snapshot.files.map(f => Buffer.from(f.dataBase64, 'base64').toString())).includes('centibotSecret'))
  await store.deleteConversation(meta.id)
  await store.restoreBackupSnapshot(snapshot)
  assert.equal(store.loadConversation('one')[0].attachments[0].dataUrl, msg.attachments[0].dataUrl)
})

test('trigram, short literals and quoted keywords follow changes and deletions', async t => {
  const { store, load } = setup(t)
  const search = load('src/main/conversationSearch.ts').searchConversations
  await store.saveConversation(meta, [{ ...msg, content: '中文数据库 A"B 中文搜索 [ab]' }])
  for (const term of ['中','中文','数据库','中文 数','A"B','[ab]', '中文搜索']) {
    assert.equal((await search(term)).results.length, 1, term)
  }
  await store.saveConversation(meta, [{ ...msg, content: 'updated' }], undefined, { anchor: 'm', retained: 1, editCount: 1 })
  assert.equal((await search('数据库')).results.length, 0)
  assert.equal((await search('update')).results.length, 1)
  await store.deleteConversation(meta.id)
  assert.equal((await search('update')).results.length, 0)
})
