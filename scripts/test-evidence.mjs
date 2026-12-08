import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTsLoader } from './lib/load-typescript.mjs';

test('evidence is a persisted snapshot, independent of later retrieval and source deletion', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-evidence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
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
