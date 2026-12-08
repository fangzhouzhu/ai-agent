import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsLoader } from './lib/load-typescript.mjs';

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
