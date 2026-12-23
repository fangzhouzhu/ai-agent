import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsLoader } from './lib/load-typescript.mjs';
const load = createTsLoader();
const { newWorkflow, runWorkflow } = load('src/main/runtime/taskWorkflow.ts');
const clone = value => JSON.parse(JSON.stringify(value));
const toolCall = (id, name = 'fetch_url') => ({ id, type: 'function', function: { name, arguments: '{"url":"https://example.org/original"}' } });
function host(overrides = {}) {
  return { system: () => 'system', planPrompt: 'goal', model: async () => ({ content: 'answer', toolCalls: [] }), execute: async () => 'result', validateTool: () => null, recordTool: () => {}, acceptPlan: raw => raw, limits: () => ({ calls: 3, searches: 2, rounds: 3, qualityRetries: 1 }), check: () => [], deliver: async () => {}, save: async () => {}, event: () => {}, ready: async () => {}, ...overrides };
}

test('resuming verification retries delivery using the saved draft without a model call', async () => {
  const state = { ...newWorkflow(), phase: 'verifying', draft: '已核对的任务正文' };
  const deliveries = [];
  const result = await runWorkflow(state, host({
    model: () => assert.fail('Verification must not call the model again'),
    deliver: async answer => { deliveries.push(answer); },
  }));
  assert.deepEqual(deliveries, [state.draft]);
  assert.equal(result, state.draft);
});

test('exhausted collection budget reserves bounded automatic evidence repair calls', async () => {
  const state = newWorkflow(); state.phase = 'checking'; state.draft = 'unchecked';
  state.calls = 3; state.searches = 2; state.round = 3;
  let executions = 0;
  await runWorkflow(state, host({
    check: () => executions ? [] : ['引用尚未抓取验证：https://example.org/original'],
    model: async () => executions ? { content: 'verified result', toolCalls: [] } : { content: '', toolCalls: [toolCall('repair')] },
    execute: async () => { executions++; return 'verified source'; },
  }));
  assert.equal(executions, 1);
  assert.equal(state.repairs, 1);
  assert.equal(state.draft, 'verified result');
  assert.equal(state.phase, 'delivering');
});

test('failed repairs terminate with a gap report and never deliver the unchecked draft', async () => {
  const state = newWorkflow(); state.phase = 'checking'; state.draft = 'unverified claim';
  let models = 0, delivered = '';
  await runWorkflow(state, host({
    check: () => ['原文不可访问'],
    model: async () => { models++; return { content: 'unverified claim', toolCalls: [] }; },
    deliver: async answer => { delivered = answer; },
  }));
  assert.equal(state.repairs, 1);
  assert.equal(models, 1);
  assert.match(delivered, /原文不可访问/);
  assert.doesNotMatch(delivered, /unverified claim/);
  assert.equal(state.phase, 'delivering');
});
test('an empty working response transitions into independent synthesis and delivers a real result', async () => {
  const requests = [], deliveries = [], state = newWorkflow();
  const output = await runWorkflow(state, host({ model: async (_messages, tools, tokens) => {
    requests.push({ tools, tokens });
    return { content: requests.length === 1 ? 'plan' : requests.length === 2 ? '' : '完整正文与已核实来源', toolCalls: [], finishReason: 'stop' };
  }, deliver: async text => deliveries.push(text) }));
  assert.equal(output, '完整正文与已核实来源');
  assert.equal(requests[2].tools, false);
  assert.equal(deliveries.length, 1);
  assert.equal(state.phase, 'delivering');
});
test('truncated or reasoning-only synthesis preserves a draft and blocks rather than claiming completion', async () => {
  const state = newWorkflow(); let calls = 0, deliveries = 0;
  await assert.rejects(runWorkflow(state, host({ model: async () => ({ content: ++calls === 1 ? 'plan' : '不完整草稿', toolCalls: [], finishReason: calls === 1 ? 'stop' : 'length' }), deliver: async () => deliveries++ })), error => error.code === 'EMPTY_OR_TRUNCATED_RESULT');
  assert.equal(deliveries, 0);
  assert.equal(state.draft, '不完整草稿');
  assert.equal(calls, 4);
});
test('tool budgets lead to synthesis without dropping unmatched results from a batch', async () => {
  const state = newWorkflow(); let calls = 0, executions = 0;
  await runWorkflow(state, host({ limits: () => ({ calls: 1, searches: 1, rounds: 3, qualityRetries: 1 }), model: async (messages, tools) => {
    calls++;
    if (calls === 1) return { content: 'plan', toolCalls: [] };
    if (calls === 2) return { content: '', toolCalls: [toolCall('a'), toolCall('b')] };
    assert.equal(tools, false);
    assert.equal(messages.filter(message => message.role === 'tool').length, 2);
    return { content: '现有资料与未覆盖事项', toolCalls: [] };
  }, execute: async () => { executions++; return 'source'; } }));
  assert.equal(executions, 1);
});
test('checkpoint replay completes only outstanding calls and keeps inference reasoning private to state', async () => {
  const state = newWorkflow(); state.phase = 'working'; state.plan = 'plan';
  state.messages = [{ role: 'user', content: 'request' }, { role: 'assistant', reasoning_content: 'private protocol metadata', tool_calls: [toolCall('a'), toolCall('b')] }, { role: 'tool', tool_call_id: 'a', content: 'already done' }];
  state.receipts.a = 'already done'; state.pending = { id: 'b', name: 'fetch_url', mutating: false };
  const resumed = clone(state); const executed = [];
  await runWorkflow(resumed, host({ execute: async name => { executed.push(name); return 'new result'; }, model: async () => ({ content: 'finished', toolCalls: [] }) }));
  assert.equal(executed.length, 1);
  assert.equal(resumed.messages.filter(message => message.tool_call_id === 'a').length, 1);
  assert.equal(resumed.messages.find(message => message.role === 'assistant').reasoning_content, 'private protocol metadata');
});
test('uncertain interrupted mutations never replay automatically', async () => {
  const state = newWorkflow(); state.phase = 'working'; state.pending = { id: 'write', name: 'write_file', mutating: true };
  let executions = 0;
  await assert.rejects(runWorkflow(clone(state), host({ execute: async () => { executions++; return 'must not run'; } })), error => error.code === 'UNCERTAIN_SIDE_EFFECT');
  assert.equal(executions, 0);
});
test('a failed checkpoint write prevents the external side effect', async () => {
  const state = newWorkflow(); let calls = 0, executions = 0;
  await assert.rejects(runWorkflow(state, host({ model: async () => ++calls === 1 ? { content: 'plan', toolCalls: [] } : { content: '', toolCalls: [toolCall('write', 'write_file')] }, save: async state => { if (state.pending) throw new Error('disk full'); }, execute: async () => { executions++; return ''; } })), /disk full/);
  assert.equal(executions, 0);
});
test('network inference retries are bounded, redact endpoints, and do not retry authentication responses', async () => {
  let requests = 0;
  const notices = [];
  const loader = createTsLoader({}, { setTimeout: (fn, ms) => setTimeout(fn, ms < 2000 ? 0 : ms), fetch: async () => {
    requests++;
    if (requests < 3) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    return new Response('{"ok":true}');
  } });
  const { fetchModelResponse } = loader('src/main/runtime/modelTransport.ts');
  assert.equal((await fetchModelResponse('https://user:secret@example.org/chat?token=private', {}, notice => notices.push(notice))).status, 200);
  assert.equal(requests, 3);
  assert.equal(notices.length, 2);
  assert.doesNotMatch(JSON.stringify(notices), /secret|private|token=/);
  let auth = 0;
  const { fetchModelResponse: authFetch } = createTsLoader({}, { fetch: async () => { auth++; return new Response('unauthorized', { status: 401 }); } })('src/main/runtime/modelTransport.ts');
  assert.equal((await authFetch('https://example.org', {})).status, 401);
  assert.equal(auth, 1);
});
test('quota errors keep the original response and skip automatic retries', async () => {
  let calls = 0
  const { fetchModelResponse } = createTsLoader({}, { fetch: async () => {
    calls++
    return Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 })
  } })('src/main/runtime/modelTransport.ts')
  const response = await fetchModelResponse('https://example.org', {})
  assert.equal((await response.json()).error.code, 'insufficient_quota')
  assert.equal(calls, 1)
})

test('aborting during retry wait prevents another request', async () => {
  let requests = 0; const controller = new AbortController();
  const { fetchModelResponse } = createTsLoader({}, { fetch: async () => { requests++; throw new TypeError('fetch failed'); } })('src/main/runtime/modelTransport.ts');
  await assert.rejects(fetchModelResponse('https://example.org', { signal: controller.signal }, () => controller.abort(new Error('cancelled'))), /cancelled/);
  assert.equal(requests, 1);
});
test('web extraction strips scripts before tags and search results remain topic-neutral', async () => {
  const html = '<body><nav>navigation</nav><main><h1>政策原文</h1><script>var secretNoise = 1; function broken(){}</script><style>.noise{color:red}</style><p>适用条件及有效期，完整政策正文。</p></main></body>';
  const { fetchUrlTool, filterRelevantSearchResults } = createTsLoader({ '../runtime/toolContext': { fetchWithToolSignal: async () => new Response(html) } })('src/main/tools/webTools.ts');
  const result = await fetchUrlTool.invoke({ url: 'https://example.org/policy' });
  assert.match(result, /政策原文/); assert.doesNotMatch(result, /secretNoise|broken|color:red|navigation/);
  assert.throws(() => filterRelevantSearchResults('搜索关键词: 新能源汽车政策\n\n1. 哔哩哔哩\nhttps://www.bilibili.com/\n动漫视频', '新能源汽车政策'), /不符/);
  const mixed = filterRelevantSearchResults('搜索关键词: 中国手机\n\n1. 2026 年节假日安排\nhttps://example.org/calendar\n中国国务院官方发布\n\n2. 新款手机亮相\nhttps://example.org/device', '2026年3月-2026年6月 中国 手机厂商 发布 新手机');
  assert.match(mixed, /example\.org\/device/);
  assert.doesNotMatch(mixed, /calendar/);
  assert.match(filterRelevantSearchResults('搜索关键词: 合同法规\n\n1. 合同法规原文\nhttps://www.gov.cn/law', '合同法规'), /gov.cn/);
  const { resolveTaskStrategy, collectTaskEvidence } = load('src/main/runtime/taskStrategy.ts');
  assert.equal(collectTaskEvidence('网页标题: 文件发布\n链接: https://example.org/index.html\n正文:\n' + '目录条目与导航'.repeat(30), resolveTaskStrategy('法律研究')), null);
  assert.equal(collectTaskEvidence('网页标题: 检索结果\n链接: https://sousuo.www.gov.cn/search-gov/data?q=test\n正文:\n' + '检索记录'.repeat(30), resolveTaskStrategy('法律研究')), null);
});

test('Chinese web search extracts direct sources before considering fallback providers', async () => {
  const html = `<h3 class="res-title"><a href="https://www.so.com/link?m=opaque" data-mdurl="https://example.org/device?a=1&amp;b=2">新款<em>手机</em>发布</a></h3>
    <h3 class="res-title"><a href="https://ai.so.com/search/summary">手机搜索摘要</a></h3>`;
  const { webSearchTool } = createTsLoader({ '../runtime/toolContext': { fetchWithToolSignal: async url => {
    assert.equal(new URL(url).hostname, 'www.so.com');
    return new Response(html);
  } } })('src/main/tools/webTools.ts');
  const result = await webSearchTool.invoke({ query: '手机发布' });
  assert.match(result, /新款手机发布\nhttps:\/\/example\.org\/device\?a=1&b=2/);
  assert.doesNotMatch(result, /so\.com/);
});


test('bounded scheduling queues excess tasks and cancellation releases queued work safely', async () => {
  const { createTaskScheduler } = load('src/main/runtime/taskScheduler.ts');
  const scheduler = createTaskScheduler(2);
  const releaseA = await scheduler.acquire(new AbortController().signal);
  const releaseB = await scheduler.acquire(new AbortController().signal);
  const cancelled = new AbortController();
  const queued = scheduler.acquire(cancelled.signal);
  cancelled.abort(new Error('queued cancelled'));
  await assert.rejects(queued, /queued cancelled/);
  let started = false;
  const next = scheduler.acquire(new AbortController().signal).then(release => { started = true; return release; });
  await Promise.resolve(); assert.equal(started, false);
  releaseA(); releaseA();
  const releaseNext = await next;
  assert.equal(started, true);
  releaseB(); releaseNext();
});


test('malformed model batches are rejected before any external operation', async () => {
  let modelCalls = 0, tools = 0;
  await assert.rejects(runWorkflow(newWorkflow(), host({ model: async () => ++modelCalls === 1 ? { content: 'plan', toolCalls: [] } : { content: '', toolCalls: [toolCall('same', 'write_file'), toolCall('same', 'write_file')] }, execute: async () => { tools++; return 'must not execute'; } })), error => error.code === 'INVALID_TOOL_RESPONSE');
  assert.equal(tools, 0);
});

test('task metadata stays out of direct, synthesized and resumed deliverables', async () => {
  const prefix = ' TASK_DOMAINS: general\r\n TASK_MODE: response\r\n'
  const body = '14\n示例\nTASK_MODE: research'
  for (const phase of ['working', 'synthesizing', 'verifying']) {
    const state = { ...newWorkflow(), phase, draft: prefix + body }
    let delivered
    const result = await runWorkflow(state, host({
      model: async () => ({ content: prefix + body, toolCalls: [] }),
      check: value => { assert.equal(value, body); return [] },
      deliver: async value => { delivered = value },
    }))
    assert.equal(delivered, body)
    assert.equal(result, body)
    assert.equal(state.draft, body)
  }
})
