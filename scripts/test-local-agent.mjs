import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsLoader } from './lib/load-typescript.mjs';
import { createServer, request } from 'node:http';

test('local agent rejects missing credentials, browser origins and foreign hosts', () => {
  const { authorizeLocalAgent, localAgentToken } = createTsLoader()('src/main/runtime/localAgentAccess.ts');
  const valid = { host: '127.0.0.1:18790', authorization: `Bearer ${localAgentToken}` };
  assert.equal(authorizeLocalAgent(valid), true);
  assert.equal(authorizeLocalAgent({ host: valid.host }), false);
  assert.equal(authorizeLocalAgent({ ...valid, authorization: 'Bearer centibot-local' }), false);
  assert.equal(authorizeLocalAgent({ ...valid, origin: 'https://example.com' }), false);
  assert.equal(authorizeLocalAgent({ ...valid, origin: 'null' }), false);
  assert.equal(authorizeLocalAgent({ ...valid, host: 'example.com:18790' }), false);
  const next = createTsLoader()('src/main/runtime/localAgentAccess.ts');
  assert.notEqual(next.localAgentToken, localAgentToken);
});

test('real HTTP ingress rejects before dispatch and isolates tool permissions', async () => {
  const load = createTsLoader({
    '../tools/policy': { toolPolicies: Object.fromEntries(['calculator', 'read_file', 'write_file', 'run_project_script', 'clipboard_copy'].map(name => [name, { name, risk: name === 'calculator' ? ['read'] : ['system'] }])) },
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
    for (const name of ['read_file', 'write_file', 'run_project_script', 'clipboard_copy']) assert.equal(isToolAllowed(name), false);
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
