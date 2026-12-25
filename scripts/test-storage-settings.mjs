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
  const { writeBackup, unpackBackup } = load('src/main/database/nativeBackup.ts')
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
  const snapshot = path.join(dir, 'sage-auto-2026-01-08.sqlite')
  assert.equal(fs.readFileSync(snapshot).subarray(0, 15).toString(), 'SQLite format 3')
  assert.ok(!fs.readFileSync(snapshot).includes('sageSecret'))
  await store.deleteConversation(meta.id)
  await store.restoreDataDirectory(staging => unpackBackup(snapshot, staging))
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

test('ZIP restores native tables, files and settings without credentials or orphan images', async t => {
  const { store, load, root } = setup(t)
  const dir = store.getDataDir()
  await store.saveConversation(meta, [msg])
  await store.saveModelSettings({ online: { apiKey: 'not-in-backup' }, wechatBot: { token: 'private' } })
  fs.writeFileSync(path.join(dir, 'empty.txt'), '')
  fs.writeFileSync(path.join(dir, 'images/objects/orphan.png'), 'orphan')
  fs.writeFileSync(path.join(dir, 'settings.json.bak'), 'secret')
  const { ConversationStore } = load('src/main/database/conversations.ts')
  const { writeZip, unpackBackup } = load('src/main/database/nativeBackup.ts')
  const zip = path.join(root, 'backup.zip')
  const db = new ConversationStore(dir, true)
  try { await writeZip(dir, zip, db) } finally { db.close() }
  const archive = await (await import('jszip')).default.loadAsync(fs.readFileSync(zip), { checkCRC32: true })
  assert.ok(archive.file('conversations.sqlite'))
  assert.equal(archive.file('images/objects/orphan.png'), null)
  assert.equal(archive.file('settings.json.bak'), null)
  assert.doesNotMatch(await archive.file('settings.json').async('text'), /sageSecret|apiKey|token/)
  assert.ok(!Object.keys(archive.files).some(name => /-wal$|-shm$/.test(name)))
  await store.deleteConversation(meta.id)
  const result = await store.restoreDataDirectory(staging => unpackBackup(zip, staging))
  assert.equal(result.fileCount, Object.keys(archive.files).length)
  assert.equal(store.loadConversation('one')[0].attachments[0].dataUrl, msg.attachments[0].dataUrl)
  assert.equal(fs.statSync(path.join(dir, 'empty.txt')).size, 0)
})

test('export all or one conversation in reading formats without model internals', async t => {
  const { store, load, root } = setup(t)
  await store.saveConversation(meta, [
    { id:'prompt',role:'user',content:'你好',createdAt:1000 },
    { ...msg, content:'<think>private</think>回答',toolCalls:[{input:'secret'}],
      documentAttachments:[{ name:'附件.txt',path:'secret' }] }
  ])
  await store.saveConversation({ ...meta,id:'two',title:'另一条会话' }, [msg])
  const { ConversationStore } = load('src/main/database/conversations.ts')
  const { exportChats } = load('src/main/database/chatExport.ts')
  const db = new ConversationStore(store.getDataDir(), true)
  try {
    for (const format of ['json', 'md']) for (const id of ['one', undefined]) {
      const dest = path.join(root, (id || 'all') + '.' + format)
      assert.equal(await exportChats(db, dest, format, id), id ? 1 : 2)
      const content = fs.readFileSync(dest, 'utf8')
      assert.equal(content.includes('另一条会话'), !id)
      assert.match(content, /你好/)
      assert.match(content, /回答/)
      assert.match(content, /附件.txt/)
      assert.doesNotMatch(content, /private|secret|base64|toolCalls/)
      if (format === 'json') {
        const data = JSON.parse(content)
        assert.equal(data.conversations.length, id ? 1 : 2)
        await assert.rejects(store.restoreBackupSnapshot(data), /格式/)
      } else assert.match(content, /### 助手/)
    }
    await assert.rejects(exportChats(db, path.join(root, 'missing.json'), 'json', 'missing'), /没有可导出/)
  } finally { db.close() }
})

test('invalid native backups leave current history untouched', async t => {
  const { store, root, load } = setup(t)
  await store.saveConversation(meta, [msg])
  const { unpackBackup } = load('src/main/database/nativeBackup.ts')
  for (const name of ['broken.zip', 'invalid.sqlite']) {
    const file = path.join(root, name)
    fs.writeFileSync(file, 'invalid')
    await assert.rejects(store.restoreDataDirectory(staging => unpackBackup(file, staging)))
    assert.equal(store.loadConversation('one')[0].content, msg.content)
  }
})
