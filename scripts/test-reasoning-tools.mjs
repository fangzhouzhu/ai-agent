import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsLoader } from './lib/load-typescript.mjs';

test('streaming ordinary chat collects search calls and only publishes visible content', async () => {
  const chunks = []
  const deltas = [
    { reasoning_content: 'private' },
    { tool_calls: [{ index: 0, id: 's1', function: { name: 'web_search', arguments: '{"query":' } }] },
    { tool_calls: [{ index: 0, function: { arguments: '"通知"}' } }] },
  ]
  const load = createTsLoader({}, { TextDecoder, fetch: async (_url, init) => {
    const request = JSON.parse(init.body)
    assert.equal(request.stream, true)
    assert.equal(request.tool_choice, 'auto')
    const body = deltas.map(delta => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n').join('')
    return new Response(body + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  } })
  const { invokeOpenAICompatibleChat } = load('src/main/openaiCompatible.ts')
  const invoke = () => invokeOpenAICompatibleChat({
    settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'mock' }, model: 'deepseek-flash',
    messages: [{ role: 'user', content: '还有余票吗' }],
    tools: [{ type: 'function', function: { name: 'web_search', parameters: { type: 'object' } } }],
    onContent: text => chunks.push(text),
  })
  const result = await invoke()
  assert.deepEqual(chunks, [])
  assert.equal(result.toolCalls[0].function.arguments, '{"query":"通知"}')
  deltas.splice(0, deltas.length, { content: '第一段' }, { content: '第二段' })
  assert.equal((await invoke()).content, '第一段第二段')
  assert.deepEqual(chunks, ['第一段', '第二段'])
})

test('thinking tool requests retain reasoning and tolerate synthetic tool history', async () => {
  const requests = [];
  const call = { id: 'weather-1', type: 'function', function: { name: 'get_weather_current', arguments: '{"location":"北京"}' } };
  const reasoning = 'opaque reasoning returned by provider';
  const load = createTsLoader({}, { fetch: async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: requests.length === 1
      ? { content: null, reasoning_content: reasoning, tool_calls: [call] }
      : { content: '天气结果' }, finish_reason: requests.length === 1 ? 'tool_calls' : 'stop' }] }));
  } });
  const { invokeOpenAICompatibleChat: invoke } = load('src/main/openaiCompatible.ts');
  const settings = { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'test-key', provider: 'deepseek' };
  const tools = [{ type: 'function', function: { name: 'get_weather_current', parameters: { type: 'object' } } }];
  const messages = [
    { role: 'user', content: '明天北京天气怎么样' },
    { role: 'assistant', content: '', tool_calls: [{ ...call, id: 'precall_0' }] },
    { role: 'tool', tool_call_id: 'precall_0', content: '实时天气' },
  ];
  const first = await invoke({ settings, model: 'deepseek-flash', messages, tools });
  assert.equal(first.reasoningContent, reasoning);
  assert.equal(first.content, '');
  assert.equal(requests[0].messages[1].reasoning_content, '');
  assert.equal('reasoning_content' in messages[1], false, 'input history is not mutated');
  messages.push({ role: 'assistant', content: first.content, tool_calls: first.toolCalls, reasoning_content: first.reasoningContent });
  messages.push({ role: 'tool', tool_call_id: call.id, content: '预报结果' });
  const second = await invoke({ settings, model: 'deepseek-flash', messages, tools });
  assert.equal(requests[1].messages[3].reasoning_content, reasoning);
  assert.equal(requests[1].messages[3].tool_calls[0].id, 'weather-1');
  assert.equal(second.content, '天气结果');
  await invoke({ settings: { ...settings, provider: 'other', baseUrl: 'https://mock.invalid/v1' }, model: 'other', messages: messages.slice(0, 3), tools });
  assert.equal('reasoning_content' in requests[2].messages[1], false);
});

test('chat streaming retries a transient response on the same model before emitting text', async () => {
  const requests = [], retries = [], tokens = []
  const load = createTsLoader({}, {
    fetch: async (_url, init) => {
      requests.push(JSON.parse(init.body))
      return requests.length === 1
        ? new Response('temporarily unavailable', { status: 503 })
        : Response.json({ choices: [{ message: { content: '连接已恢复。' } }] })
    },
  })
  const { streamOpenAICompatibleChat } = load('src/main/openaiCompatible.ts')
  const reply = await streamOpenAICompatibleChat({
    settings: { baseUrl: 'https://fixture.invalid/v1', apiKey: 'fixture' },
    model: 'fixture-model',
    messages: [{ role: 'user', content: '你好' }],
    onToken: token => tokens.push(token),
    onRetry: notice => retries.push(notice),
  })
  assert.equal(reply, '连接已恢复。')
  assert.equal(tokens.join(''), reply)
  assert.equal(retries.length, 1)
  assert.equal(retries[0].reason, 'HTTP 503')
  assert.deepEqual(requests.map(request => request.model), ['fixture-model', 'fixture-model'])
})
