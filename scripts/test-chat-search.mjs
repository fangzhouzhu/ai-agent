import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-chat-search-'))
let sequence = 0
const stores = []
after(() => {
  for (const store of stores) store.closeConversationStore()
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep))
  fs.rmSync(root, { recursive: true, force: true })
})
function environment() {
  const directory = path.join(root, String(sequence++))
  const load = createTsLoader({ electron: { app: { getPath: () => directory } } }, { setImmediate })
  const storage = load('src/main/storage.ts')
  stores.push(storage)
  return { storage, search: load('src/main/conversationSearch.ts').searchConversations }
}
const meta = (id, title, updatedAt = 1) => ({ id, title, agentProfileId: null, projectId: 'project-test', createdAt: 1, updatedAt })

test('searches persisted Chinese content, ignores case, supports multiple literal keywords and title-only hits', async () => {
  const { storage, search } = environment()
  await storage.saveConversation(meta('older', '数据库讨论'), [{ id: 'm1', role: 'assistant', content: 'MySQL 使用执行计划优化查询。' }])
  await storage.saveConversation(meta('newer', '另一个对话', 2), [{ id: 'm2', role: 'user', content: '请介绍 MYSQL 索引。' }])
  const mysql = await search('mysql')
  assert.deepEqual(Array.from(mysql.results, hit => hit.messageId), ['m2', 'm1'])
  assert.equal((await search('mysql 执行计划')).results[0].messageId, 'm1')
  const title = (await search('数据库讨论')).results[0]
  assert.equal(title.messageId, null)
  assert.equal(title.projectId, 'project-test')
  assert.equal((await search('[.*]')).results.length, 0)
  assert.equal((await search('   ')).results.length, 0)
})

test('does not index hidden reasoning, tools, system messages or image payloads', async () => {
  const { storage, search } = environment()
  await storage.saveConversation(meta('private', 'ordinary'), [
    { id: 'a', role: 'assistant', content: '<think>hidden-reasoning</think>visible answer', toolResults: [{ toolName: 'read_file', result: 'secret-tool-output' }] },
    { id: 'u', role: 'user', content: 'image attached', attachments: [{ dataUrl: 'secret-image-payload' }] },
    { id: 's', role: 'system', content: 'secret-system-prompt' },
  ])
  for (const query of ['hidden-reasoning', 'secret-tool-output', 'secret-image-payload', 'secret-system-prompt']) assert.equal((await search(query)).results.length, 0)
  assert.equal((await search('visible answer')).results.length, 1)
})

test('bounds response size, validates input and stops superseded requests', async () => {
  const { storage, search } = environment()
  await storage.saveConversation(meta('many', 'bounded'), Array.from({ length: 105 }, (_, i) => ({ id: 'm' + i, role: 'assistant', content: 'needle ' + 'long content '.repeat(100) })))
  const found = await search('needle')
  assert.equal(found.results.length, 100)
  assert.equal(found.hasMore, true)
  assert.ok(found.results.every(hit => hit.snippet.length <= 182))
  assert.equal((await search('needle', () => true)).results.length, 0)
  await assert.rejects(search('x'.repeat(257)), /256/)
  await assert.rejects(search(null), /256/)
})
