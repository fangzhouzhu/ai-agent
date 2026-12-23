import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTsLoader } from './lib/load-typescript.mjs';

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-rag-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'source.txt'); fs.writeFileSync(file, 'new document text');
  let fail = false, failWrite = false, gate = null;
  const rows = [{ id: 'old-chunk', documentId: 'doc', text: 'old text' }];
  const load = createTsLoader({
    electron: { app: { getPath: () => root }, BrowserWindow: { getAllWindows: () => [] } },
    './ragEmbeddings': { configuredEmbeddings: () => ({
      key: 'test',
      async embed(texts) {
        if (gate) await gate
        if (fail) throw new Error('embedding offline')
        return texts.map(() => [1, 0])
      },
    }) },
    './ragStore': {
      getDocumentChunkCount: async (_, id) => rows.filter(row => row.documentId === id).length,
      appendChunks: async (_, chunks) => { rows.push(...chunks); if (failWrite) throw new Error('disk write failed'); },
      removeDocumentChunks: async (_, id) => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i].documentId === id) rows.splice(i, 1); },
    },
  });
  const repo = load('src/main/ragRepository.ts'), indexer = load('src/main/ragIndexer.ts');
  const kb = repo.createKnowledgeBase({ name: 'test' });
  repo.addDocument({ id: 'doc', knowledgeBaseId: kb.id, fileName: 'source.txt', storedPath: file, originalPath: file, status: 'ready', chunkCount: 1, createdAt: 1, updatedAt: 1 });
  return { repo, indexer, rows, file, fail: () => { fail = true; }, failWrite: () => { failWrite = true; }, gate: value => { gate = value; } };
}

test('offline embedding falls back to keywords and failed parsing preserves that index', async t => {
  const env = setup(t); env.fail();
  await env.indexer.rebuildDocumentIndex('doc');
  const active = env.repo.getDocument('doc');
  assert.equal(active.indexKey, 'keyword');
  assert.equal(env.rows.find(row => row.documentId === active.activeIndexId).embedding.length, 0);
  assert.equal(env.repo.getDocument('doc').status, 'ready');
  assert.equal(env.repo.getDocument('doc').chunkCount, 1);
  assert.equal(env.rows[0].text, 'old text');
  fs.unlinkSync(env.file);
  await assert.rejects(env.indexer.rebuildDocumentIndex('doc'));
  assert.equal(env.rows.length, 2);
  assert.equal(env.repo.getDocument('doc').activeIndexId, active.activeIndexId);
});

test('successful rebuild switches to new rows and retains old generation for recovery', async t => {
  const env = setup(t);
  await env.indexer.rebuildDocumentIndex('doc');
  const doc = env.repo.getDocument('doc');
  assert.notEqual(doc.activeIndexId, 'doc');
  assert.equal(doc.previousIndexId, 'doc');
  assert.ok(env.rows.some(row => row.documentId === doc.activeIndexId));
  assert.ok(env.rows.some(row => row.documentId === 'doc'));
});

test('partial vector write failure discards staged rows and preserves active generation', async t => {
  const env = setup(t); env.failWrite();
  await assert.rejects(env.indexer.rebuildDocumentIndex('doc'), /disk write/);
  assert.equal(env.rows.length, 1); assert.equal(env.rows[0].documentId, 'doc');
  assert.equal(env.repo.getDocument('doc').status, 'ready');
});

test('real LanceDB prefilters generations before choosing nearest results', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-lance-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createTsLoader({ './storage': { getRagVectorsDir: () => root } })('src/main/ragStore.ts');
  const row = (id, documentId, embedding) => ({ id, documentId, knowledgeBaseId: 'kb', chunkIndex: 0, text: id, embedding, keywords: [] });
  await store.appendChunks('kb', [row('old', 'old-index', [1, 0]), row('new', 'new-index', [0.9, 0.1])]);
  const result = await store.similaritySearch('kb', [1, 0], 1, ['new-index']);
  assert.equal(result.length, 1); assert.equal(result[0].id, 'new');
  await store.removeDocumentChunks('kb', 'old-index');
  assert.equal(await store.getKbChunkCount('kb'), 1);
});

test('concurrent rebuilds coalesce and deletion cannot be undone by late completion', async t => {
  const env = setup(t); let release;
  env.gate(new Promise(resolve => { release = resolve; }));
  const first = env.indexer.rebuildDocumentIndex('doc');
  const second = env.indexer.rebuildDocumentIndex('doc');
  const removal = env.indexer.removeDocumentFromKb('doc');
  release();
  await Promise.allSettled([first, second]); await removal;
  assert.equal(env.repo.getDocument('doc'), null);
  assert.equal(env.rows.length, 0);
});

test('startup marks interrupted indexing retryable while keeping old index', t => {
  const env = setup(t);
  env.repo.updateDocument('doc', { status: 'embedding', activeIndexId: 'old-index', buildingIndexId: 'staged' });
  env.repo.recoverInterruptedIndexes();
  const doc = env.repo.getDocument('doc');
  assert.equal(doc.status, 'ready'); assert.equal(doc.activeIndexId, 'old-index');
  assert.match(doc.errorMessage, /中断/);
});

test('two knowledge bases share one managed file until its last reference is removed', async t => {
  const { repo, indexer, file } = setup(t)
  const first = repo.createKnowledgeBase({ name: 'first' })
  const second = repo.createKnowledgeBase({ name: 'second' })
  const a = await indexer.ingestDocumentToKb(first.id, file)
  const b = await indexer.ingestDocumentToKb(second.id, file)
  assert.equal(a.storedPath, b.storedPath)
  await indexer.removeDocumentFromKb(a.id)
  assert.ok(fs.existsSync(b.storedPath))
  await indexer.removeDocumentFromKb(b.id)
  assert.ok(!fs.existsSync(b.storedPath))
  assert.ok(fs.existsSync(file))
})

test('attachments use local text without embedding, including the end of longer files', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-files-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const rag = createTsLoader({}, { fetch: () => assert.fail('unexpected network request') })('src/main/rag.ts')
  const a = path.join(root, 'a.txt'), b = path.join(root, 'b.txt')
  fs.writeFileSync(a, '文档正文'.repeat(2000) + '结尾')
  fs.writeFileSync(b, 'second file')
  const files = await rag.ingestFiles([a, b])
  const chunks = await rag.retrieveRelevantChunks(files.map(f => f.id), '概括')
  assert.ok(chunks.some(c => c.content.endsWith('结尾')))
  assert.ok(chunks.some(c => c.content === 'second file'))
  fs.writeFileSync(b, 'x'.repeat(70000) + '目标关键字')
  rag.removeRagFile(files[1].id)
  const excerpts = await rag.retrieveRelevantChunksByPaths([b], '目标关键字')
  assert.ok(excerpts.some(c => c.content.includes('目标关键字')))
  assert.ok(excerpts.every(c => c.content.includes('节选')))
})

test('real keyword and online tables coexist, offline queries and model switches fall back locally', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-retrieval-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'source.txt')
  fs.writeFileSync(file, '蓝鲸生活在海洋中。')
  const requests = []
  let offline = false
  const load = createTsLoader({
    electron: { app: { getPath: () => root }, BrowserWindow: { getAllWindows: () => [] } },
  }, { fetch: async (url, init) => {
    requests.push([url, init.headers.Authorization, JSON.parse(init.body)])
    if (offline) throw new Error('offline')
    return { ok: true, json: async () => ({ data: [{ index: 0, embedding: [1, 0] }] }) }
  } })
  const repo = load('src/main/ragRepository.ts')
  const storage = load('src/main/storage.ts')
  const store = load('src/main/ragStore.ts')
  const indexer = load('src/main/ragIndexer.ts')
  const { retrieveFromKbs } = load('src/main/ragRetriever.ts')
  const kb = repo.createKnowledgeBase({ name: 'test' })
  repo.addDocument({ id: 'doc', knowledgeBaseId: kb.id, fileName: 'source.txt', storedPath: file,
    originalPath: file, status: 'pending', chunkCount: 0, createdAt: 1, updatedAt: 1 })
  await indexer.rebuildDocumentIndex('doc')
  assert.equal((await retrieveFromKbs([kb.id], '蓝鲸住在哪里？'))[0].source, 'source.txt')
  assert.equal((await retrieveFromKbs([kb.id], 'unrelated')).length, 0)
  assert.equal(requests.length, 0)
  const retrieval = { provider: 'online', profileId: 'other', model: 'embed-test' }
  await storage.saveModelSettings({ retrieval, onlineProfiles: [
    { id: 'other', baseUrl: 'https://example.invalid/v1/', apiKey: 'fixture' },
  ] })
  await indexer.rebuildDocumentIndex('doc')
  assert.equal((await retrieveFromKbs([kb.id], 'habitat'))[0].documentId, 'doc')
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[0], ['https://example.invalid/v1/embeddings', 'Bearer fixture',
    { model: 'embed-test', input: ['蓝鲸生活在海洋中。'] }])
  offline = true
  assert.equal((await retrieveFromKbs([kb.id], '海洋')).length, 1)
  await storage.saveModelSettings({ retrieval: { ...retrieval, model: 'other' } })
  assert.equal((await retrieveFromKbs([kb.id], '海洋')).length, 1)
  assert.equal(requests.length, 3)
  await indexer.removeDocumentFromKb('doc')
  assert.equal(await store.getKbChunkCount(kb.id), 0)
})

test('attachment analysis uses the selected chat model even when the RAG answer model is local', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-chat-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'hello.txt')
  fs.writeFileSync(file, '附件正文')
  let request
  const load = createTsLoader({
    './projectAgent': {}, './tools': { allTools: [] }, './runtime/ToolExecutor': {},
    './runtime/trace': {}, './skills': { buildSkillPrompt: () => '' },
    './openaiCompatible': {
      buildCompatibleUserContent: text => text,
      streamOpenAICompatibleChat: async params => { request = params; return 'answer' },
    },
  })
  const agent = load('src/main/agent.ts')
  const meta = await load('src/main/rag.ts').ingestFile(file)
  agent.applyModelSettings({
    chatModel: 'current', chatProvider: 'openai-compatible', ragProvider: 'ollama', localEnabled: false,
    online: { baseUrl: 'https://example.invalid', apiKey: 'fixture' },
  })
  await agent.chatWithRag([], '总结', [meta.id], () => {})
  assert.equal(request.model, 'current')
  assert.match(request.messages.at(-1).content, /附件正文/)
  assert.match(request.messages.at(-1).content, /总结/)
  const {modelHistory}=load('src/renderer/src/types/conversation.ts')
  const turns=[
    {role:'user',content:'旧附件问题',ragContextId:'old'},
    {role:'assistant',content:'旧资料',ragContextId:'old'},
    {role:'user',content:'只回复 QA-PERSIST-1',ragContextId:'pin'},
    {role:'assistant',content:'<think>隐藏</think>QA-PERSIST-1',ragContextId:'pin',versions:[{content:'旧版'}]},
    {role:'user',content:'未完成请求',ragContextId:'pin'},
    {role:'assistant',content:'停止草稿',ragContextId:'pin',isStopped:true},
  ]
  await agent.chatWithRag(modelHistory(turns,'pin'),'只回复 QA-PERSIST-2',[meta.id],()=>{})
  assert.deepEqual(Array.from(request.messages.slice(-3),m=>m.role),['user','assistant','user'])
  assert.equal(request.messages.at(-2).content,'QA-PERSIST-1')
  assert.match(request.messages.at(-1).content,/用户问题：只回复 QA-PERSIST-2$/)
  assert.doesNotMatch(JSON.stringify(request.messages),/旧版|旧资料|隐藏|未完成请求|停止草稿/)
  assert.equal(modelHistory(turns).length,0)
})

test('source reimport replaces the active generation only after successful indexing', async t => {
  const { repo, indexer, file, rows, failWrite } = setup(t)
  const kb = repo.createKnowledgeBase({ name: 'sync' })
  const first = await indexer.ingestDocumentToKb(kb.id, file)
  await indexer.rebuildDocumentIndex(first.id)
  fs.writeFileSync(file, 'changed source')
  await indexer.rebuildDocumentIndex(first.id)
  const old = repo.getDocument(first.id)
  assert.equal(rows.find(row => row.documentId === old.activeIndexId).text, 'new document text')
  await indexer.ingestDocumentToKb(kb.id, file, async (_, same) => { assert.equal(same, true); return false })
  assert.equal(repo.getDocument(first.id).hash, old.hash)
  const next = await indexer.ingestDocumentToKb(kb.id, file, async () => true)
  assert.equal(repo.listDocuments(kb.id).length, 1)
  assert.equal(next.id, first.id)
  assert.notEqual(next.hash, old.hash)
  assert.equal(rows.find(row => row.documentId === next.activeIndexId).text, 'changed source')
  fs.writeFileSync(file, 'not published')
  failWrite()
  await assert.rejects(indexer.ingestDocumentToKb(kb.id, file), /disk write failed/)
  const retained = repo.getDocument(first.id)
  assert.equal(retained.activeIndexId, next.activeIndexId)
  assert.equal(retained.hash, next.hash)
  assert.equal(fs.readFileSync(retained.storedPath, 'utf8'), 'changed source')
})

test('same names from different sources require a choice and never overwrite another source', async t => {
  const { repo, indexer, file } = setup(t)
  const kb = repo.createKnowledgeBase({ name: 'conflict' })
  const first = await indexer.ingestDocumentToKb(kb.id, file)
  await indexer.rebuildDocumentIndex(first.id)
  const folder = path.join(path.dirname(file), 'other')
  fs.mkdirSync(folder)
  const second = path.join(folder, path.basename(file))
  fs.writeFileSync(second, 'other source')
  await indexer.ingestDocumentToKb(kb.id, second, async (prior, same) => {
    assert.equal(same, false)
    assert.equal(prior.id, first.id)
    return false
  })
  assert.equal(repo.listDocuments(kb.id).length, 1)
  const other = await indexer.ingestDocumentToKb(kb.id, second, async () => true)
  await indexer.rebuildDocumentIndex(other.id)
  assert.notEqual(other.id, first.id)
  assert.equal(repo.listDocuments(kb.id).length, 2)
  assert.equal(repo.getDocument(first.id).hash, first.hash)
})

test('PNG picker returns image parts and rejects mislabeled or binary text', async t => {
  const { file } = setup(t)
  const rag = createTsLoader()('src/main/rag.ts')
  const png = file + '.png'
  const encoded = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  fs.writeFileSync(png, Buffer.from(encoded, 'base64'))
  const image = await rag.ingestAttachment(png)
  assert.equal(image.dataUrl, 'data:image/png;base64,' + encoded)
  assert.equal(rag.listRagFiles().length, 0)
  await assert.rejects(rag.ingestFile(png), /二进制/)
  fs.writeFileSync(png, 'plain')
  await assert.rejects(rag.ingestAttachment(png), /图片格式/)
})
