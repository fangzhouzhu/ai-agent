import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTsLoader } from './lib/load-typescript.mjs';

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-rag-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'source.txt'); fs.writeFileSync(file, 'new document text');
  let fail = false, failWrite = false, gate = null;
  const rows = [{ id: 'old-chunk', documentId: 'doc', text: 'old text' }];
  const load = createTsLoader({
    electron: { app: { getPath: () => root }, BrowserWindow: { getAllWindows: () => [] } },
    '@langchain/ollama': { OllamaEmbeddings: class { async embedDocuments(texts) { if (gate) await gate; if (fail) throw new Error('embedding offline'); return texts.map(() => [1, 0]); } } },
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

test('failed embedding and parsing preserve the previous queryable index', async t => {
  const env = setup(t); env.fail();
  await assert.rejects(env.indexer.rebuildDocumentIndex('doc'), /offline/);
  assert.equal(env.repo.getDocument('doc').status, 'ready');
  assert.equal(env.repo.getDocument('doc').chunkCount, 1);
  assert.equal(env.rows[0].text, 'old text');
  fs.unlinkSync(env.file);
  await assert.rejects(env.indexer.rebuildDocumentIndex('doc'));
  assert.equal(env.rows.length, 1);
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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-lance-'));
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
