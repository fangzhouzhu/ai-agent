import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsLoader } from './lib/load-typescript.mjs';
const { trackConversationSave, finishReply } = createTsLoader()('src/renderer/src/conversationPersistence.ts');

test('late reply completion never saves an unloaded index entry or a replacement reply', () => {
  const entry = { id: 'chat', loaded: false, messages: [] }
  assert.equal(finishReply(entry, 'old', {}), undefined)
  const live = { ...entry, loaded: true, messages: [{ id: 'prompt' }, { id: 'reply', isStreaming: true, content: '正文' }] }
  assert.equal(finishReply(live, 'old', {}), undefined)
  const done = finishReply(live, 'reply', { durationMs: 120 })
  assert.equal(done.messages[0], live.messages[0])
  assert.deepEqual({ ...done.messages[1] }, { id: 'reply', isStreaming: false, content: '正文', durationMs: 120 })
  assert.equal(finishReply(done, 'reply', {}), undefined)
})

test('failed saves retain retry snapshot; success clears it and awaited failure still rejects', async () => {
  const pending = new Map(), snapshot = { id: 'chat', content: 'keep me' }, events = [];
  const saved = id => events.push(`saved:${id}`), failed = id => events.push(`failed:${id}`);
  await assert.rejects(trackConversationSave(pending, snapshot, Promise.reject(new Error('disk full')), saved, failed));
  assert.equal(pending.get('chat'), snapshot);
  assert.deepEqual(events, ['failed:chat']);
  await trackConversationSave(pending, snapshot, Promise.resolve(), saved, failed);
  assert.equal(pending.size, 0);
  assert.deepEqual(events, ['failed:chat', 'saved:chat']);
});

test('late completion cannot discard a newer unsaved snapshot', async () => {
  const pending = new Map(), events = [];
  let finish;
  const first = trackConversationSave(pending, { id: 'chat', content: 'old' }, new Promise(resolve => { finish = resolve; }), () => events.push('old saved'), () => {});
  const latest = { id: 'chat', content: 'new' };
  await assert.rejects(trackConversationSave(pending, latest, Promise.reject(new Error('disk full')), () => {}, () => events.push('new failed')));
  finish(); await first;
  assert.equal(pending.get('chat'), latest);
  assert.deepEqual(events, ['new failed']);
});
