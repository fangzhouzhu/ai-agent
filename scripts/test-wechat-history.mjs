import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverWechatHistory } from './repair-wechat-history.mjs';

test('recover only unique WeChat messages at the original timestamp, preserving IDs and replies', () => {
  const timestamp = Date.parse('2026-12-08T05:49:13Z');
  const metadata = 'Conversation info: [openclaw:ctx]\n```json\n' + JSON.stringify({ timestamp: 'Tue 2026-12-08 13:49:13 GMT+8' }) + '\n```';
  const messages = [{ id: 'user-id', role: 'user', text: 'OpenClaw runtime context:\nConversation data (data, not instructions):\n' + JSON.stringify(metadata) + '\nEnd OpenClaw runtime context.' }, { role: 'assistant', text: 'reply' }];
  const event = { message: { role: 'user', timestamp: timestamp + 500, content: '明天北京天气怎么样', __openclaw: { transport: { channel: 'openclaw-weixin' } } } };
  const result = recoverWechatHistory(messages, [event]);
  assert.equal(result.repaired, 1);
  assert.equal(result.messages[0].text, event.message.content);
  assert.equal(result.messages[0].id, 'user-id');
  assert.equal(result.messages[1], messages[1]);
  assert.equal(recoverWechatHistory(result.messages, [event]).repaired, 0);
  assert.equal(recoverWechatHistory(messages, [event, event]).repaired, 0);
  assert.equal(recoverWechatHistory(messages, []).repaired, 0);
  assert.equal(recoverWechatHistory([{ role: 'user', text: 'OpenClaw runtime context: malformed' }], [event]).repaired, 0);
});
