import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTsLoader } from './lib/load-typescript.mjs';

const load = createTsLoader();
const { resolveTaskStrategy: resolve, collectTaskEvidence: collect, evaluateTaskEvidence: evaluate } = load('src/main/runtime/taskStrategy.ts');
const { assertCompatibleToolHistory } = load('src/main/openaiCompatible.ts');
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const page = url => `网页标题: 原始资料\n链接: ${url}\n\n正文:\n${'公开资料正文，包含适用范围、事实条件和可供核对的信息。'.repeat(8)}`;

test('strategies cover domains, source policies, supplied material and rolling time without topic-specific routing', () => {
  for (const [prompt, domain] of [['咨询法律合同纠纷', 'legal'], ['查询医疗指南', 'medical'], ['金融投资风险分析', 'financial']]) {
    const strategy = resolve(prompt);
    assert.ok(strategy.domains.includes(domain));
    assert.ok(strategy.evidenceRequired && strategy.requireOfficialSource);
    assert.equal(strategy.minHosts, 2);
  }
  for (const prompt of ['翻译以下法律合同文档', '总结提供的医疗报告', '润色以下金融报告', '解释图片配置是什么意思', '写一首金融主题诗']) assert.equal(resolve(prompt).evidenceRequired, false, prompt);
  assert.deepEqual([...resolve('最近3个月新发布的手机信息').domains], []);
  assert.equal(resolve('最近3个月新发布的手机信息').mode, 'research');
  const strategy = resolve('整理最近3个月行业动态', new Date(2026, 11, 8));
  assert.match(strategy.timeScope, /2026-09-08 至 2026-12-08/);
  assert.match(resolve('近1个月动态', new Date(2026, 2, 31)).timeScope, /2026-02-28/);
  assert.match(resolve('写一封邮件').timeScope, /不得自行限定/);
});

test('evidence gates reject search snippets, spoofed official hosts, duplicates and unverified citations', () => {
  const strategy = resolve('研究医疗指南');
  assert.equal(collect('搜索摘要只有链接 https://who.int/', strategy), null);
  assert.equal(collect('网页抓取失败: timeout', strategy), null);
  const first = collect(page('https://www.who.int/guideline'), strategy);
  const second = collect(page('https://www.nhs.uk/conditions/example'), strategy);
  assert.equal(first.authority, 'official-candidate');
  assert.equal(first.publicationDate, null);
  assert.equal(collect(page('https://who.int.evil.example/fake'), strategy).authority, 'unclassified');
  assert.ok(evaluate(strategy, [first, first]).length);
  assert.equal(evaluate(strategy, [first, second], '依据 https://www.who.int/guideline 和 https://www.nhs.uk/conditions/example').length, 0);
  assert.ok(evaluate(strategy, [first, second], '无引用结论').length);
  assert.ok(evaluate(strategy, [first, second], '依据 https://www.who.int/guideline 和 https://invented.example/').some(issue => issue.includes('尚未抓取')));
});

test('tool protocol validates batches, orphan results, duplicate IDs and unfinished calls', () => {
  const batch = { role: 'assistant', tool_calls: [call('a', 'fetch_url', {}), call('b', 'fetch_url', {})] };
  assert.doesNotThrow(() => assertCompatibleToolHistory([batch, { role: 'tool', tool_call_id: 'a' }, { role: 'tool', tool_call_id: 'b' }]));
  assert.throws(() => assertCompatibleToolHistory([{ role: 'tool', tool_call_id: 'orphan' }]), /工具历史无效/);
  assert.throws(() => assertCompatibleToolHistory([batch]), /不完整/);
  assert.throws(() => assertCompatibleToolHistory([batch, { role: 'user', content: 'interrupt' }]), /未返回/);
  assert.throws(() => assertCompatibleToolHistory([{ role: 'assistant', tool_calls: [call('a', 'fetch_url', {}), call('a', 'fetch_url', {})] }]), /重复/);
});

async function runScenario(t, prompt, respond, execute) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-general-task-'));
  const requests = [], executed = [];
  const createLoader = () => createTsLoader({
    electron: { app: { getPath: () => root }, BrowserWindow: { getAllWindows: () => [] } },
    './runtime/logger': { writeAppLog: () => {} },
    './agent': { getAgentProvider: () => 'openai-compatible', getAgentModel: () => 'mock', getOnlineSettings: () => ({ baseUrl: 'https://mock.invalid', apiKey: 'test' }) },
    './storage': { isRestorePending: () => false, getAgentProfile: () => null },
    './tools/policy': { getDefaultArtifactDir: () => root },
    './runtime/toolPermissions': { withToolPermissions: (_permissions, work) => work(), filterAllowedTools: tools => tools, describeAllowedTools: () => 'fetch_url, web_search, write_file, generate_pdf' },
    './runtime/ToolExecutor': { executeTool: async (_task, args) => { executed.push([_task, args]); return { result: execute(_task, args) }; } },
    './runtime/artifactValidation': { ...load('src/main/runtime/artifactValidation.ts'), verifyTaskArtifacts: async () => ({ passed: true, checkedAt: Date.now(), checks: [] }) },
    './openaiCompatible': { OPENAI_COMPATIBLE_TOOLS: [], invokeOpenAICompatibleChat: async options => {
      assertCompatibleToolHistory(options.messages);
      requests.push(JSON.parse(JSON.stringify(options)));
      return respond(requests.length, options);
    } },
  });
  const runner = createLoader()('src/main/taskRunner.ts');
  const id = runner.createAndRunTask(prompt);
  for (let i = 0; runner.hasActiveTasks() && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(runner.hasActiveTasks(), false);
  await runner.flushTaskWrites();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { task: runner.getTask(id), requests, executed, runner, createLoader };
}

for (const topic of ['最近3个月新发布的手机', '最近3个月法律政策', '最新医疗指南', '最近金融政策']) {
  test(`generic research handles ${topic} with valid tool pairs and cited output`, async t => {
    const urls = ['https://www.nhc.gov.cn/example', 'https://www.who.int/example'];
    // Use topic-specific official candidates without changing the execution path.
    if (topic.includes('法律')) urls[0] = 'https://www.gov.cn/example';
    if (topic.includes('金融')) urls[0] = 'https://www.csrc.gov.cn/example';
    const result = await runScenario(t, `研究${topic}`, n => n === 1 ? { content: '搜索、取证、核对、汇总', toolCalls: [] }
      : n === 2 ? { content: '', reasoningContent: 'opaque', toolCalls: urls.map((url, index) => call(`fetch-${index}`, 'fetch_url', { url })) }
      : { content: `基于来源的说明，发布日期未核实。${urls.join(' ')}，适用范围须进一步核对。`, toolCalls: [] }, (_tool, args) => page(args.url));
    assert.equal(result.task.status, 'completed');
    assert.equal(result.task.evidence.length, 2);
    assert.equal(result.executed.length, 2);
    assert.equal(result.requests[2].messages.find(message => message.tool_calls)?.reasoning_content, 'opaque');
    assert.equal(result.requests.some(request => JSON.stringify(request).includes('ithome.com/tag/')), false);
  });
}

test('missing evidence blocks after bounded retries and never writes a premature PDF', async t => {
  const result = await runScenario(t, '研究医疗指南并生成pdf', n => n === 1 ? { content: 'plan', toolCalls: [] }
    : n === 2 ? { content: '', toolCalls: [call('pdf', 'generate_pdf', { content: '无来源结论' })] }
    : { content: '无法核实', toolCalls: [] }, () => { throw new Error('must not execute'); });
  assert.equal(result.task.status, 'blocked');
  assert.equal(result.executed.length, 0);
  assert.equal(result.requests.length, 5);
  assert.ok(result.task.evidenceIssues.length);
});

test('ordinary tasks complete without network research or forced artifacts', async t => {
  const result = await runScenario(t, '解释图片配置是什么意思', n => ({ content: n === 1 ? 'plan' : '配置是相关参数的设置。', toolCalls: [] }), () => { throw new Error('must not execute'); });
  assert.equal(result.task.status, 'completed');
  assert.equal(result.task.strategy.evidenceRequired, false);
  assert.equal(result.executed.length, 0);
});

test('generic requested PDF uses task result and sources, not a fixed industry report', async t => {
  const result = await runScenario(t, '编写团队会议议程并生成PDF', n => ({ content: n === 1 ? 'plan' : '团队会议议程：回顾工作、讨论问题、确定分工。', toolCalls: [] }), (tool, args) => {
    assert.equal(tool, 'generate_pdf');
    assert.match(args.content, /团队会议议程/);
    assert.doesNotMatch(args.content, /中国手机|最近三个月/);
    return `PDF 已生成：${args.filePath}`;
  });
  assert.equal(result.task.status, 'completed');
  assert.equal(result.task.outputFiles.length, 1);
});


test('missing input waits without tool calls, then replans with submitted information', async t => {
  const result = await runScenario(t, '翻译以下法律合同文档', n => ({ content: n === 1 ? 'TASK_DOMAINS: legal\nINPUT_REQUIRED: 请提供要翻译的合同条款。' : n === 2 ? '翻译条款' : 'Payment is due tomorrow.', toolCalls: [] }), () => { throw new Error('must not execute'); });
  assert.equal(result.task.status, 'waiting_for_input');
  assert.match(result.task.inputRequest, /合同条款/);
  assert.equal(result.executed.length, 0);
  assert.equal(result.runner.submitTaskInput(result.task.id, '   '), false);
  assert.equal(result.runner.submitTaskInput(result.task.id, '明日支付款项'), true);
  for (let i = 0; result.runner.hasActiveTasks() && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 5));
  await result.runner.flushTaskWrites();
  assert.equal(result.runner.getTask(result.task.id).status, 'completed');
  assert.equal(result.runner.getTask(result.task.id).inputRequest, undefined);
  assert.match(JSON.stringify(result.requests[1]), /明日支付款项/);
  assert.equal(result.runner.submitTaskInput(result.task.id, 'late'), false);
});

test('large tool batches obey the hard budget while returning a result for every call', async t => {
  const calls = Array.from({ length: 30 }, (_, index) => call(`calc-${index}`, 'calculator', { expression: `${index}+1` }));
  const result = await runScenario(t, '执行计算并解释结果', n => n === 1 ? { content: 'plan', toolCalls: [] }
    : n === 2 ? { content: '', toolCalls: calls } : { content: '已完成部分计算，剩余受预算限制。', toolCalls: [] }, () => '计算结果');
  assert.equal(result.executed.length, 15);
  assert.equal(result.requests[2].messages.filter(message => message.role === 'tool').length, 30);
  assert.equal(result.task.status, 'completed');
});

test('duplicate fetches are reused, and invalid argument objects never reach tools', async t => {
  const url = 'https://example.org/article';
  const result = await runScenario(t, '解释提供的内容', n => n === 1 ? { content: 'plan', toolCalls: [] } : n === 2 ? { content: '', toolCalls: [
    call('one', 'fetch_url', { url }), call('two', 'fetch_url', { url }),
    { id: 'invalid', type: 'function', function: { name: 'calculator', arguments: 'null' } },
  ] } : { content: '内容解释', toolCalls: [] }, (_tool, args) => page(args.url));
  assert.equal(result.executed.length, 1);
  assert.equal(result.task.evidence.length, 1);
  assert.match(result.requests[2].messages.find(message => message.tool_call_id === 'invalid').content, /参数无效/);
  assert.equal(result.task.status, 'completed');
});


test('semantic planner hints elevate implicit professional questions without permitting unknown policy IDs', async t => {
  const result = await runScenario(t, '反复咳嗽该怎么办', n => n === 1 ? { content: 'TASK_DOMAINS: medical, unrestricted\n1. 核对适用指南', toolCalls: [] }
    : { content: '暂缺资料', toolCalls: [] }, () => { throw new Error('must not execute'); });
  assert.equal(result.task.status, 'blocked');
  assert.deepEqual([...result.task.strategy.domains], ['medical']);
  assert.equal(result.task.strategy.requireOfficialSource, true);
  assert.equal(resolve('法律咨询', new Date(), ['general']).domains.includes('legal'), true);
});


test('semantic research mode applies evidence checks to new topics without keyword routing', async t => {
  const result = await runScenario(t, '比较两家供应商的服务表现', n => n === 1 ? { content: 'TASK_DOMAINS: general\nTASK_MODE: research\n1. 收集服务证据', toolCalls: [] }
    : { content: '尚无来源', toolCalls: [] }, () => { throw new Error('must not execute'); });
  assert.equal(result.task.strategy.mode, 'research');
  assert.equal(result.task.status, 'blocked');
  assert.equal(resolve('最新医疗指南', new Date(), ['general'], 'response').evidenceRequired, true);
});


test('a new runtime resumes persisted tool results after model failure without repeating collection', async t => {
  const urls = ['https://example.org/a', 'https://example.org/b'];
  const result = await runScenario(t, '研究公开资料', n => {
    if (n === 1) return { content: 'plan', toolCalls: [] };
    if (n === 2) return { content: '', reasoningContent: 'internal protocol field', toolCalls: urls.map((url, index) => call(`source-${index}`, 'fetch_url', { url })) };
    if (n === 3) throw new TypeError('fetch failed');
    return { content: `有依据的结论 ${urls.join(' ')}`, toolCalls: [] };
  }, (_tool, args) => page(args.url));
  assert.equal(result.task.status, 'failed');
  assert.equal(result.task.workflow.recoverable, true);
  assert.equal('_workflow' in result.task, false);
  const restarted = result.createLoader()('src/main/taskRunner.ts');
  assert.equal(restarted.resumeTask(result.task.id), true);
  for (let i = 0; restarted.hasActiveTasks() && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 5));
  await restarted.flushTaskWrites();
  assert.equal(restarted.getTask(result.task.id).status, 'completed');
  assert.equal(result.executed.length, 2);
  assert.equal(JSON.stringify(restarted.listTasks()).includes('internal protocol field'), false);
  assert.equal(restarted.getTask(result.task.id).evidence.length, 2);
});
