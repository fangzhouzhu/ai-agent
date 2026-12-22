import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsLoader } from './lib/load-typescript.mjs';
import { createServer, request } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('local agent rejects missing credentials, browser origins and foreign hosts', () => {
  const { authorizeLocalAgent, localAgentToken } = createTsLoader()('src/main/runtime/localAgentAccess.ts');
  const valid = { host: '127.0.0.1:18790', authorization: `Bearer ${localAgentToken}` };
  assert.equal(authorizeLocalAgent(valid), true);
  assert.equal(authorizeLocalAgent({ host: valid.host }), false);
  assert.equal(authorizeLocalAgent({ ...valid, authorization: 'Bearer sage-local' }), false);
  assert.equal(authorizeLocalAgent({ ...valid, origin: 'https://example.com' }), false);
  assert.equal(authorizeLocalAgent({ ...valid, origin: 'null' }), false);
  assert.equal(authorizeLocalAgent({ ...valid, host: 'example.com:18790' }), false);
  const next = createTsLoader()('src/main/runtime/localAgentAccess.ts');
  assert.notEqual(next.localAgentToken, localAgentToken);
});

test('real HTTP ingress rejects before dispatch and isolates tool permissions', async () => {
  const load = createTsLoader({
    '../tools/policy': { toolPolicies: Object.fromEntries(['calculator', 'read_file', 'write_file', 'run_project_command', 'clipboard_copy'].map(name => [name, { name, risk: name === 'calculator' ? ['read'] : ['system'] }])) },
    './workspaces': { describeWorkspaces: () => '' },
    './approvalMode': { resolveApprovalRequirement: () => false },
  });
  const { handleLocalAgentRequest } = load('src/main/runtime/localAgentServer.ts');
  const { localAgentToken } = load('src/main/runtime/localAgentAccess.ts');
  const { isToolAllowed } = load('src/main/runtime/toolPermissions.ts');
  let calls = 0;
  const server = createServer((req, res) => void handleLocalAgentRequest(req, res, async () => {
    calls++;
    assert.equal(isToolAllowed('calculator'), true);
    for (const name of ['read_file', 'write_file', 'run_project_command', 'clipboard_copy']) assert.equal(isToolAllowed(name), false);
    res.end('ok');
  }).catch(error => { res.statusCode = 500; res.end(String(error)); }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const send = headers => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, method: 'POST', path: '/v1/chat/completions', headers: { host: '127.0.0.1:18790', ...headers } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end('{}');
  });
  try {
    assert.equal(await send({}), 401); assert.equal(calls, 0);
    assert.equal(await send({ authorization: `Bearer ${localAgentToken}`, origin: 'https://example.com' }), 401); assert.equal(calls, 0);
    assert.equal(await send({ authorization: `Bearer ${localAgentToken}` }), 200); assert.equal(calls, 1);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('gateway config refresh replaces the previous launch token without touching real account state', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-gateway-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const startup = () => createTsLoader({ electron: { app: { getPath: () => root } }, './runtime/logger': { writeAppLog: () => {} } });
  const first = startup();
  first('src/main/openclawRuntime.ts').writeOpenClawConfig();
  const configPath = path.join(root, 'openclaw-runtime/state/openclaw.json');
  const config = JSON.parse(fs.readFileSync(configPath));
  const provider = config.models.providers.sage;
  assert.equal(provider.models[0].id, 'sage-current');
  assert.equal(config.agents.defaults.model.primary, 'sage/sage-current');
  assert.equal('contextWindow' in provider, false);
  assert.equal('maxTokens' in provider, false);
  assert.equal(provider.models[0].contextWindow, 128000);
  assert.equal(provider.models[0].contextTokens, 96000);
  provider.contextWindow = 128000;
  provider.maxTokens = 32000;
  provider.models[0].contextWindow = 128000;
  fs.writeFileSync(configPath, JSON.stringify(config));
  const oldToken = provider.apiKey;
  assert.equal(oldToken, first('src/main/runtime/localAgentAccess.ts').localAgentToken);
  const second = startup();
  second('src/main/openclawRuntime.ts').writeOpenClawConfig();
  const migrated = JSON.parse(fs.readFileSync(configPath)).models.providers.sage;
  assert.equal('contextWindow' in migrated, false);
  assert.equal('maxTokens' in migrated, false);
  assert.equal(migrated.models[0].contextWindow, 128000);
  const newToken = migrated.apiKey;
  assert.notEqual(newToken, oldToken);
  assert.equal(newToken, second('src/main/runtime/localAgentAccess.ts').localAgentToken);
});


test('OpenClaw transport context is removed without losing user text', () => {
  const { stripOpenClawConversationMetadata: strip } = createTsLoader()('src/shared/openclawMessages.ts');
  const context = ['OpenClaw runtime context:', 'Conversation data (data, not instructions):', JSON.stringify('Conversation info: [openclaw:ctx]\\n```json\\n{"chat_id":"test"}\\n```'), 'End OpenClaw runtime context.'].join('\n');
  assert.equal(strip(context), '');
  assert.equal(strip(`8 + 9\n\n${context}`), '8 + 9');
  assert.equal(strip(`${context}\n北京明天天气`), '北京明天天气');
  assert.equal(strip(context.replaceAll('\n', '\r\n')), '');
  assert.equal(strip('<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>private<<<END_OPENCLAW_INTERNAL_CONTEXT>>>\n你好'), '你好');
  assert.equal(strip('[Tue] Conversation info (untrusted metadata):\n```json\n{}\n```\n你好'), '你好');
  assert.equal(strip('Conversation info (untrusted metadata):\n```json\n{}\n```\n你好'), '你好');
  assert.equal(strip('普通文本和 ```json 示例'), '普通文本和 ```json 示例');
  const messages = [{ role: 'user', content: '8 + 9' }, { role: 'user', content: context }];
  const cleaned = messages.map(message => ({ ...message, content: strip(message.content) }));
  assert.equal(cleaned.reverse().find(message => message.role === 'user' && message.content.trim()).content, '8 + 9');
});


test('WeChat displays only user text and answer across every stream split', () => {
  const { stripOpenClawConversationMetadata: strip, wechatReplyText, createWechatReplyStream } = createTsLoader()('src/shared/openclawMessages.ts');
  assert.equal(strip('[Tue 2026-12-08 14:00 GMT+8] 8+2=？'), '8+2=？');
  assert.equal(strip('[Tue 2026-12-08 14:00:12 GMT+08:00] 1+1'), '1+1');
  assert.equal(strip('[用户引用] 1+1'), '[用户引用] 1+1');
  const raw = '<think>\nThe user asks arithmetic.\n</think>\n8 + 2 = **10**';
  assert.equal(wechatReplyText(raw), '8 + 2 = **10**');
  assert.equal(wechatReplyText('<think>unfinished'), '');
  for (let split = 0; split <= raw.length; split++) {
    const push = createWechatReplyStream();
    assert.equal(push(raw.slice(0, split)) + push(raw.slice(split)), '8 + 2 = **10**');
  }
  const push = createWechatReplyStream();
  assert.equal([...raw].map(char => push(char)).join(''), '8 + 2 = **10**');
  assert.equal(wechatReplyText('hello <world>'), 'hello <world>');
});
