import { z } from 'zod';
import type { CompatibleResponseMetadata } from '../openaiCompatible';
import type { ModelProvider } from '../storage';
import type { ReplayStore } from './projectReplay';

export type BudgetStore = {
  policy(): string | undefined;
  configure(payload: string): void;
  replay: ReplayStore;
};
const price = z.number().finite().min(0).max(100000);
const limit = z.number().int().positive().max(1_000_000_000);
const schema = z.object({
  window: z.number().int().min(4096).max(2_000_000).optional(),
  tokens: limit.optional(), requests: limit.optional(), milliseconds: limit.optional(),
  input: price.optional(), output: price.optional(), usd: price.positive().optional(),
}).strict().refine(p => p.usd === undefined || (p.input !== undefined && p.output !== undefined),
  '设置费用上限时需同时提供每百万输入和输出 Token 单价。');
type Policy = z.infer<typeof schema>;

// Keep read-only exploration at its original cost. Count actual file revisions
// and distinct paths, never model claims or repeated tool requests.
export function projectRounds(revisions: number, files: number, checks: number, duplicates: number, editing = false) {
  const edits = Math.min(4, revisions) + Math.min(4, Math.max(0, files - 1));
  const validation = revisions && checks ? 4 : 0;
  // Reserve two action rounds before the first edit and keep room for verification afterwards.
  const reserve = editing ? 2 : 0;
  return 16 + Math.min(12, reserve + edits + validation + Math.min(4, duplicates));
}
export type Usage = {
  input?: number; output?: number; total?: number; estimate?: number; retries?: number;
  micros?: number; estimatedMicros?: number; requestMs?: number;
};

export function budgetPolicy(store: BudgetStore | undefined, provider: ModelProvider, model: string): Policy {
  const raw = store?.policy();
  if (!raw) return {};
  const saved = JSON.parse(raw);
  const policy = schema.parse(saved.policy);
  if (saved.model === model && saved.provider === provider) return policy;
  if (policy.usd !== undefined) throw new Error('模型已变化，请用 /budget 更新价格或重置预算。');
  return { tokens: policy.tokens, requests: policy.requests, milliseconds: policy.milliseconds };
}

export function configureBudget(store: BudgetStore, provider: ModelProvider, model: string, args: string) {
  if (args) {
    const policy = schema.parse(args === 'off' ? {} : JSON.parse(args));
    store.configure(JSON.stringify({ provider, model, policy }));
  }
  return '当前项目对话预算（每次运行） · ' + model + '\n\n' + JSON.stringify(budgetPolicy(store, provider, model)) +
    '\n\n可配置 window、tokens、requests、milliseconds、usd、input、output。单价按每百万 Token 美元计。/budget off 重置。';
}

export function windowSize(policy: Policy, model: string, local: boolean) {
  return policy.window ?? (local ? 32768 : /^(deepseek|gpt-|glm-)/i.test(model) ? 128000 : 65536);
}

function usageRows(store: BudgetStore, run: string) {
  return store.replay.events(run).map(row => JSON.parse(row.payload));
}

export function totals(store: BudgetStore, run: string) {
  const events = usageRows(store, run);
  const rows: Usage[] = events.filter(e => e.kind === 'usage');
  const sum = (key: keyof Usage) => rows.reduce((n, row) => n + (row[key] ?? 0), 0);
  return { requests: rows.length, retries: sum('retries'), duration: sum('requestMs'),
    elapsed: events.length ? events.at(-1).at - events[0].at : 0,
    input: sum('input'), output: sum('output'), total: sum('total'), estimate: sum('estimate'),
    cost: sum('micros'), estimatedCost: sum('estimatedMicros'),
    priced: rows.some(row => row.micros !== undefined),
    estimatedPrice: rows.some(row => row.estimatedMicros !== undefined),
    knownInput: rows.some(row => row.input !== undefined), knownOutput: rows.some(row => row.output !== undefined),
    unknown: rows.filter(row => row.total === undefined).length,
    unknownPrice: rows.filter(row => row.micros === undefined && row.estimatedMicros === undefined).length,
    incomplete: !events.length || (events[0].status !== 'started' || events.some(e => e.gap) ||
      events.filter(e => e.kind === 'model' && e.status === 'started').length > rows.length) };
}

export function costReport(store: BudgetStore, id?: string) {
  const run = id || store.replay.list()[0]?.run;
  if (!run || !store.replay.list().some(item => item.run === run)) return '当前对话没有该运行。';
  const t = totals(store, run);
  return ['运行 ' + run, '模型请求 ' + t.requests + ' 次，重试 ' + t.retries + ' 次，模型耗时 ' + t.duration + ' ms，运行跨度 ' + t.elapsed + ' ms',
    '已报告 Token 合计 ' + (t.requests > t.unknown ? t.total : '未知') + '（输入 ' + (t.knownInput ? t.input : '未知') +
      '，输出 ' + (t.knownOutput ? t.output : '未知') + '），用量未知 ' + t.unknown + ' 次，另估 ' + t.estimate,
    '按已报告用量计价 ' + (t.priced ? '$' + t.cost / 1e6 : '未知') +
      (t.estimatedPrice ? '，另估 $' + t.estimatedCost / 1e6 : '') + '，费用未知 ' + t.unknownPrice + ' 次',
    t.incomplete && '事件不完整，统计可能缺失。'].filter(Boolean).join('\n\n');
}

export class BudgetPause extends Error {}
export function preflight(store: BudgetStore | undefined, run: string, policy: Policy, input: number, output: number) {
  if (!store || !(policy.tokens || policy.requests || policy.milliseconds || policy.usd)) return;
  const t = totals(store, run);
  if (t.incomplete || (policy.requests && t.requests >= policy.requests) ||
      (policy.tokens && t.total + t.estimate + input + output > policy.tokens) ||
      (policy.milliseconds && t.duration >= policy.milliseconds) ||
      (policy.usd && (t.unknownPrice || t.cost + t.estimatedCost + input * policy.input! + output * policy.output! > policy.usd * 1e6)))
    throw new BudgetPause('预算不足或历史用量不完整，已暂停。请用 /cost 核对，调整 /budget 后 /resume。');
}

export function account(policy: Policy, meta: CompatibleResponseMetadata | undefined, inputEstimate: number,
  outputEstimate: number, requestMs: number, retries: number): Usage {
  const valid = (n?: number) => n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
  const input = valid(meta?.inputTokens), output = valid(meta?.outputTokens);
  const total = valid(meta?.totalTokens) ?? (input !== undefined && output !== undefined ? input + output : undefined);
  const row: Usage = { input, output, total, retries, requestMs };
  if (total === undefined) row.estimate = (input ?? inputEstimate) + (output ?? outputEstimate);
  if (policy.input !== undefined && policy.output !== undefined) {
    if (input !== undefined && output !== undefined) row.micros = Math.ceil(input * policy.input + output * policy.output);
    else row.estimatedMicros = Math.ceil(total !== undefined ? total * Math.max(policy.input, policy.output)
      : (input ?? inputEstimate) * policy.input + (output ?? outputEstimate) * policy.output);
  }
  return row;
}
