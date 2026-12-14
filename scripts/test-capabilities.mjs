import test from 'node:test';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { createTsLoader } from './lib/load-typescript.mjs';

function setup({ settings = {}, names = [], offline = false, shell = true, project = true } = {}) {
  let fetches = 0;
  const execFile = () => {};
  execFile[promisify.custom] = async executable => {
    assert.match(executable, /powershell\.exe$|\/bin\/sh$/i);
    if (!shell) throw new Error('spawn ENOENT');
    return { stdout: '' };
  };
  const load = createTsLoader({
    '../storage': { getModelSettings: () => settings },
    './projects': { getProject: () => { if (!project) throw new Error('项目目录授权已撤销'); return {}; } },
    electron: { app: {} },
    'node:child_process': { execFile },
  }, { fetch: async () => { fetches++; if (offline) throw new Error('fetch failed'); return { ok: true, json: async () => ({ models: names.map(name => ({ name })) }) }; } });
  return { check: load('src/main/runtime/capabilities.ts').checkCapability, fetches: () => fetches };
}

test('configured online chat does not depend on Ollama or send credentials during preflight', async () => {
  const env = setup({ settings: { chatProvider: 'openai-compatible', chatModel: 'test', online: { baseUrl: 'https://example.com/v1', apiKey: 'test-secret' } }, offline: true });
  assert.equal((await env.check('chat')).status, 'available'); assert.equal(env.fetches(), 0);
});
test('missing configuration, missing embedding model and offline Ollama give recovery actions', async () => {
  const missing = setup({ settings: { chatProvider: 'openai-compatible' } });
  assert.equal((await missing.check('chat')).status, 'unavailable');
  assert.match((await setup().check('document')).message, /ollama pull/);
  assert.match((await setup({ offline: true }).check('document')).message, /启动 Ollama/);
  assert.equal((await setup({ names: ['nomic-embed-text:latest'] }).check('document')).status, 'available');
});
test('project capability checks current grant and the system terminal', async () => {
  assert.match((await setup({ shell: false }).check('project', 'id')).message, /终端/);
  assert.equal((await setup().check('project', 'id')).status, 'available');
  assert.match((await setup({ project: false }).check('project', 'id')).message, /撤销/);
});
