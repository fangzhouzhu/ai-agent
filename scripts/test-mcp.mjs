import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createTsLoader } from './lib/load-typescript.mjs'

let stored = []
const api = createTsLoader({
  './logger': { writeAppLog() {} },
  electron: { app: { getPath: () => '.' } },
  './persistence': { readActiveConfig: () => stored, atomicWriteJsonSync: (_, json) => { stored = JSON.parse(json) } }
})('src/main/runtime/mcp.ts')

test('MCP accepts only explicit loopback endpoints without credentials', () => {
  for (const url of ['http://example.com:8001/mcp','http://127.0.0.1:9000/?token=x','http://x@127.0.0.1:9000/mcp','file:///tmp/service']) {
    assert.throws(() => api.localEndpoint(url))
  }
})

test('SDK negotiates with a local server, discovers tools and honours cancellation and disabling', async t => {
  let calls = 0
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405).end(); return }
    let body = ''
    for await (const part of req) body += part
    const { id, method, params } = JSON.parse(body)
    if (id == null) { res.writeHead(202).end(); return }
    const result = method === 'initialize'
      ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
      : method === 'tools/list'
        ? { tools: [{ name: 'echo', description: 'echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }
        : { content: [{ type: 'text', text: params.arguments.text }] }
    if (method === 'tools/call') calls++
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp'
  const [service] = await api.changeConnection({ action: 'connect', name: 'test', url })
  assert.deepEqual(service.tools, ['echo'])
  const host = {
    signal: new AbortController().signal, call() {}, result() {},
    confirm: async () => false,
    infer: async messages => messages.length === 2
      ? { content: '', toolCalls: [{ id: 'one', function: { name: 'echo', arguments: '{"text":"test-value"}' } }] }
      : { content: messages.at(-1).content, toolCalls: [] }
  }
  assert.match(await api.runMcp('test','echo',host), /取消/)
  assert.equal(calls, 0)
  host.confirm = async () => true
  assert.match(await api.runMcp('test','echo',host), /test-value/)
  assert.equal(calls, 1)
  await api.changeConnection({ action: 'connect', name: 'other', url })
  assert.equal(new Set(api.registeredTools().map(t => t.id)).size, 2)
  host.confirm = async () => {
    for (let i = 0; i < 2; i++) await api.changeConnection({ action: 'toggle', name: 'test' })
    return true
  }
  await assert.rejects(api.runMcp('test','echo',host))
  assert.equal(calls, 1)
  await api.changeConnection({ action: 'toggle', name: 'test' })
  await assert.rejects(api.runMcp('test','echo',host), /启用/)
  assert.equal(calls, 1)
})
