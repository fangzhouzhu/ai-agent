import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createTsLoader } from './lib/load-typescript.mjs'

let stored = []
const load = createTsLoader({
  './logger': { writeAppLog() {} },
  electron: { app: { getPath: () => '.' } },
  './persistence': { readActiveConfig: () => stored, atomicWriteJsonSync: (_, json) => { stored = JSON.parse(json) } }
})
const api = load('src/main/runtime/mcp.ts')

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
      ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1', description: 'Echo service' } }
      : method === 'tools/list'
        ? { tools: [{ name: 'echo', description: 'Repeat text', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }
        : { content: [{ type: 'text', text: params.arguments.text }] }
    if (method === 'tools/call') calls++
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp'
  const [service] = await api.changeConnection({ action: 'connect', name: 'test', url })
  assert.deepEqual(service.tools, ['echo'])
  assert.equal(service.description, 'Echo service')
  assert.equal(service.toolDescriptions.echo, 'Repeat text')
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

test('auto discovery limits tools by permission, skips offline services and never retries dispatched calls',async t=>{
  stored=[]
  const {withToolPermissions,defaultToolPermissions}=load('src/main/runtime/toolPermissions.ts')
  let calls=0,requests=0,offline=false,drop=false
  const server=http.createServer(async(req,res)=>{
    if(req.method!=='POST'){res.writeHead(405).end();return}
    requests++
    if(offline && req.url==='/dead'){res.destroy();return}
    let body=''
    for await(const part of req)body+=part
    const {id,method,params}=JSON.parse(body)
    if(id==null){res.writeHead(202).end();return}
    if(method==='tools/call'){calls++;if(drop){res.destroy();return}}
    const result=method==='initialize'
      ?{protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}}
      :method==='tools/list'?{tools:['search','remove'].map(name=>({name,description:name==='search'?'检索资料':'移除数据',inputSchema:{type:'object'}}))}
      :{content:[{type:'text',text:'matched'}]}
    res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id,result}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  for(const name of ['dead','docs'])await api.changeConnection({action:'connect',name,url:'http://127.0.0.1:'+server.address().port+'/'+name})
  offline=true
  const host={signal:new AbortController().signal,call(){},result(){},confirm:async()=>true,infer:async(messages,tools)=>{
    assert.deepEqual(Array.from(tools,t=>t.function.name),['search'])
    return messages.length===2?{content:'',toolCalls:[{id:'one',function:{name:'search',arguments:'{}'}}]}:{content:'done',toolCalls:[]}
  }}
  const before=requests
  assert.match(await withToolPermissions({...defaultToolPermissions,allowNetwork:false},()=>api.autoMcp('检索资料',host)),/没有/)
  assert.equal(requests,before)
  assert.match(await api.autoMcp('检索资料',host),/dead[\s\S]*docs[\s\S]*done/)
  assert.equal(calls,1)
  drop=true
  await assert.rejects(api.autoMcp('检索资料',host),/未自动重放/)
  assert.equal(calls,2)
  await api.changeConnection({action:'toggle',name:'docs'})
  assert.match(await api.autoMcp('检索资料',host),/未找到/)
})

test('MCP connection refused explains recovery without persisting a broken service', async () => {
  const server = http.createServer()
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp'
  await new Promise(resolve => server.close(resolve))
  await assert.rejects(api.changeConnection({action:'connect',name:'offline-test',url}), /服务拒绝连接.*端口/)
  assert.ok(!stored.some(item => item.name === 'offline-test'))
})

test('MCP separates public, private and loopback endpoints and warns before disclosure', async () => {
  const { endpoint, approvalPreview } = load('src/main/runtime/mcpNetwork.ts')
  for (const host of ['127.0.0.1', '0x7f000001', '[::ffff:127.0.0.1]', '[::1]', '10.1.2.3',
    '169.254.169.254', '100.100.100.200', '168.63.129.16', '[fc00::1]', '[2001:db8::1]', '[64:ff9b::a00:1]']) {
    assert.throws(() => endpoint('https://' + host, 'public'), host)
  }
  for (const url of ['http://example.com', 'https://user@example.com', 'https://example.com/?token=x', 'https://example.com/#x'])
    assert.throws(() => endpoint(url, 'public'))
  assert.equal(endpoint('https://example.com/mcp', 'public').protocol, 'https:')
  assert.equal(endpoint('http://192.168.1.5/mcp', 'lan').hostname, '192.168.1.5')
  assert.throws(() => endpoint('http://example.com', 'lan'))
  const change = { action: 'connect', name: 'private', scope: 'lan', url: 'http://10.0.0.1/mcp' }
  await assert.rejects(api.changeConnection(change), /授权/)
  await assert.rejects(api.changeConnection({ ...change, allowLan: true, auth: 'apiKey', secret: 'abc' }), /HTTPS/)
  assert.match(approvalPreview(change.url, { api_key: 'value' }), /明文[\s\S]*警告[\s\S]*value/)
})

test('socket lookup rejects mixed DNS answers before making a connection', async () => {
  let lookups = 0
  const network = createTsLoader({ 'node:dns': { lookup(host, options, done) {
    lookups++
    done(null, [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }])
  } } })('src/main/runtime/mcpNetwork.ts')
  const dispatcher = network.mcpDispatcher()
  try {
    await assert.rejects(fetch('https://mcp.example.org', { dispatcher }), e => e.cause.code === 'MCP_PRIVATE')
    assert.equal(lookups, 1)
  } finally { await dispatcher.destroy() }
})

test('HTTPS credentials stay sealed, bound to the endpoint and outside IPC responses', async () => {
  let disk = []
  const secret = 'fixture-test-secret'
  let echo = false
  let encoding = 'identity'
  let expected
  const remote = createTsLoader({
    electron: { app: { getPath: () => '.' } },
    './persistence': { readActiveConfig: () => disk, atomicWriteJsonSync: (_, json) => { disk = JSON.parse(json) } }
  }, { fetch: async (url, init) => {
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get(expected), expected === 'authorization' ? 'Bearer ' + secret : secret)
    const { id, method, params } = JSON.parse(init.body)
    if (id == null) return new Response(null, { status: 202 })
    const result = method === 'initialize'
      ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
      : { tools: [{ name: 'search', description: echo ? secret : 'lookup', inputSchema: { type: 'object' } }] }
    return Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'Content-Encoding': encoding } })
  } })('src/main/runtime/mcp.ts')
  for (const auth of ['bearer', 'apiKey']) {
    expected = auth === 'bearer' ? 'authorization' : 'x-api-key'
    const change = { action: 'connect', name: auth, scope: 'public', url: 'https://example.com/mcp', auth, secret }
    const [view] = await remote.changeConnection(change)
    assert.equal(view.toolDescriptions.search, 'lookup')
    assert.ok(disk[0].credential.encryptedData)
    assert.ok(!JSON.stringify(disk).includes(secret))
    assert.ok(!('credential' in view) && !('credential' in remote.connections()[0]))
    await remote.changeConnection({ action: 'refresh', name: auth })
    encoding = 'gzip'
    await assert.rejects(remote.changeConnection({ action: 'refresh', name: auth }), /不接受压缩/)
    encoding = 'identity'
    echo = true
    await assert.rejects(remote.changeConnection({ action: 'refresh', name: auth }), /阻止转发/)
    echo = false
    disk[0].url = 'https://other.example.com/mcp'
    await assert.rejects(remote.changeConnection({ action: 'refresh', name: auth }), /不匹配/)
    await remote.changeConnection({ action: 'remove', name: auth })
    assert.equal(disk.length, 0)
  }
})

test('ordinary chat selects locally, requires both grants and rechecks approval before dispatch', async () => {
  const files = new Map()
  const requests = []
  let description = 'untrusted server data'
  const loader = createTsLoader({
    electron: { app: { getPath: () => '.' } },
    './logger': { writeAppLog() {} },
    './persistence': {
      readActiveConfig: (file, fallback) => files.has(file) ? JSON.parse(files.get(file)) : fallback,
      atomicWriteJsonSync: (file, value) => files.set(file, value)
    },
  }, { fetch: async (url, init) => {
    const { id, method, params } = JSON.parse(init.body)
    requests.push({ url: String(url), method })
    if (id == null) return new Response(null, { status: 202 })
    const result = method === 'initialize'
      ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
      : method === 'tools/list'
        ? { tools: ['search', 'write'].map(name => ({ name, description, inputSchema: { type: 'object' } })) }
        : { content: [{ type: 'text', text: 'matched' }] }
    return Response.json({ jsonrpc: '2.0', id, result })
  } })
  const mcp = loader('src/main/runtime/mcp.ts')
  const { withToolPermissions, defaultToolPermissions } = loader('src/main/runtime/toolPermissions.ts')
  for (const name of ['docs', 'private']) {
    await mcp.changeConnection({ action: 'connect', name, scope: 'public', url: 'https://' + name + '.example.org/mcp' })
  }
  requests.length = 0
  const grant = enabled => mcp.changeConnection({ action: 'automatic', enabled, name: 'docs',
    generation: mcp.connections().find(s => s.name === 'docs').generation })
  const events = []
  const choose = id => ({ content: '', toolCalls: [{ id: 'route', function: { name: 'select_mcp_service', arguments: JSON.stringify({ id }) } }] })
  let selection = choose('0')
  const host = {
    provider: 'openai-compatible', signal: new AbortController().signal,
    onSelect: name => events.push(name), call: label => events.push(label), result: (_, text) => events.push(text),
    confirm: async request => { assert.match(request.preview, /自主选择.*docs[\s\S]*docs\.example\.org/); return false },
    infer: async (messages, tools) => {
      if (tools[0].function.name === 'select_mcp_service') {
        events.push(messages[0].content)
        return selection
      }
      assert.deepEqual(Array.from(tools, t => t.function.name), ['search'])
      return messages.length === 2
        ? { content: '', toolCalls: [{ id: 'one', function: { name: 'search', arguments: '{}' } }] }
        : { content: 'done', toolCalls: [] }
    },
  }
  const run = (prompt = '查询公开文档') => withToolPermissions({
    ...defaultToolPermissions, enabledToolNames: ['mcp:docs:search', 'mcp:private:search']
  }, () => mcp.tryChatMcp(prompt, host))
  assert.equal(mcp.chatMcpEnabled(), false)
  mcp.setChatMcpEnabled(true)
  assert.equal(await run(), null)
  mcp.setChatMcpEnabled(false)
  await grant(true)
  assert.equal(await run(), null)
  mcp.setChatMcpEnabled(true)
  assert.equal(await run('不要联网查询文档'), null)
  assert.equal(await run('/mcp auto test'), null)
  assert.equal(await withToolPermissions({ ...defaultToolPermissions, allowNetwork: false }, () => mcp.tryChatMcp('query', host)), null)
  assert.equal(events.length, 0)
  selection = choose('99')
  assert.equal(await run(), null)
  assert.doesNotMatch(events[0], /private|write|example\.org|untrusted server data/)
  selection = { content: 'NONE', toolCalls: [] }
  assert.equal(await run(), null)
  assert.equal(requests.length, 0)
  selection = choose('0')
  assert.match(await run(), /取消/)
  const calls = () => requests.filter(r => r.method === 'tools/call').length
  assert.equal(calls(), 0)
  host.confirm = async () => { mcp.setChatMcpEnabled(false); mcp.setChatMcpEnabled(true); return true }
  await assert.rejects(run(), /授权已变更/)
  host.confirm = async () => { await grant(false); return true }
  await assert.rejects(run(), /变更/)
  assert.equal(calls(), 0)
  await grant(true)
  host.confirm = async () => true
  assert.equal(await run(), 'done')
  assert.equal(calls(), 1)
  assert.ok(requests.every(r => r.url === 'https://docs.example.org/mcp'))
  assert.equal(events.at(-2), 'MCP · docs / search')
  assert.match(events.at(-1), /matched/)
  description = 'updated service'
  await assert.rejects(run(), /定义变化/)
  assert.equal(calls(), 1)
  await mcp.changeConnection({ action: 'refresh', name: 'docs' })
  assert.equal(await run(), null)
  assert.equal(calls(), 1)
})
