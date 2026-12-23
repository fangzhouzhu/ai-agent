import { modelRequest, modelTimeout } from './modelGateway';
import { fingerprint } from './toolGuard';
import { randomUUID } from 'node:crypto';
import type { CompatibleToolCall } from '../openaiCompatible';
import { runWithSignal } from './async';

// Executor timeouts start after approval. Waiting for the user is cancellable but untimed.
export const executionTimeout = { model: modelTimeout.normal, projectModel: modelTimeout.project, tool: 45_000, command: 120_000 } as const;

type Args = Record<string, unknown>;
export type RunLimits = { rounds: number; calls: number };
type Status = 'completed' | 'failed' | 'denied' | 'timeout' | 'cancelled' | 'duplicate' | 'invalid' | 'budget' | 'cached';
export type ToolReceipt = {
  runId: string; stepId: string; callId: string; name: string; round: number;
  status: Status; durationMs: number; effect?: string;
};
// Optional on disk so existing v2 task checkpoints remain readable.
export type RunState = { runId: string; round: number; calls: number; steps?: ToolReceipt[] };
export const newRun = (): RunState => ({ runId: randomUUID(), round: 0, calls: 0, steps: [] });

export function validBatch(calls: CompatibleToolCall[]): boolean {
  const ids = new Set<string>();
  for (const call of calls) {
    if (typeof call?.id !== 'string' || !call.id.trim() || ids.has(call.id) ||
        typeof call.function?.name !== 'string' || !call.function.name.trim() ||
        typeof call.function.arguments !== 'string') return false;
    ids.add(call.id);
  }
  return true;
}

export function parseArguments(raw: string): Args | undefined {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Incomplete arguments must never reach an executor. */ }
}

const reads = new Set(['web_search', 'fetch_url', 'read_file', 'read_json', 'read_csv', 'list_directory',
  'file_exists', 'path_stat', 'search_files', 'search_file_content', 'calculator', 'get_current_time',
  'unit_convert', 'get_os_info', 'list_running_apps', 'list_special_folder']);
export const isMutation = (name: string) => !reads.has(name);

export function failureStatus(detail = ''): Status {
  if (/超时|timeout|timed out/i.test(detail)) return 'timeout';
  if (/未授权|权限禁止|需要用户确认|未允许|未授予|只读|拒绝访问/.test(detail)) return 'denied';
  if (/参数校验失败|参数无效/.test(detail)) return 'invalid';
  return 'failed';
}

type DispatchOptions<T> = {
  duplicateReason?: string;
  maxRepeats?: number;
  effectKey?: string | false;
  timeoutMs?: number;
  // Cooperative child processes must finish cancellation and publish their change scan first.
  awaitCancellation?: boolean;
  cached?: () => string | undefined;
  authorize?: (args: Args) => string | null;
  before?: (args: Args, stepId: string, effect?: string) => Promise<void>;
  classify?: (value: T) => Status;
};
type Outcome<T> = ToolReceipt & ({ executed: true; value: T } | { executed: false; message: string });

export class AgentRuntime {
  private sequence = 0;
  constructor(readonly state: RunState, readonly signal?: AbortSignal,
    private readonly observe?: (receipt: ToolReceipt) => void) {}

  nextRound(limits: RunLimits): boolean {
    this.signal?.throwIfAborted();
    if (this.state.round >= limits.rounds || this.state.calls >= limits.calls) return false;
    this.state.round++;
    return true;
  }

  reserve(limit: number): boolean {
    this.signal?.throwIfAborted();
    if (this.state.calls >= limit) return false;
    this.state.calls++;
    return true;
  }

  model<T>(invoke: (signal: AbortSignal) => Promise<T>, timeoutMs: number = executionTimeout.model, label = '模型响应') {
    return modelRequest(invoke, this.signal, timeoutMs, label);
  }

  async dispatch<T>(call: CompatibleToolCall, limits: RunLimits | 'external', invoke: (args: Args, signal: AbortSignal) => Promise<T>,
    options: DispatchOptions<T> = {}): Promise<Outcome<T>> {
    this.signal?.throwIfAborted();
    const { runId, round } = this.state;
    const steps = this.state.steps ??= [];
    const name = call.function.name;
    this.sequence = Math.max(this.sequence, steps.length) + 1;
    const stepId = runId + ':' + this.sequence;
    const started = Date.now();
    const finish = (status: Status, effect?: string): ToolReceipt => {
      const receipt = { runId, round, stepId, callId: call.id, name, status, effect, durationMs: Date.now() - started };
      steps.push(receipt);
      this.observe?.(receipt);
      return receipt;
    };
    const skip = (status: Status, message: string, effect?: string): Outcome<T> =>
      ({ ...finish(status, effect), executed: false, message });
    const args = parseArguments(call.function.arguments);
    if (!args) return skip('invalid', '工具参数无效：arguments 必须为 JSON 对象。');
    const denied = options.authorize?.(args);
    if (denied) return skip('denied', denied);
    const cached = options.cached?.();
    if (cached !== undefined) return skip('cached', cached);
    if (options.duplicateReason) return skip('duplicate', options.duplicateReason);
    const effect = options.effectKey === false ? undefined
      : options.effectKey !== undefined ? fingerprint(name, { key: options.effectKey })
      : isMutation(name) || options.maxRepeats ? fingerprint(name, args) : undefined;
    if (steps.some(step => step.callId === call.id) ||
        (effect && steps.filter(step => step.effect === effect).length >= (options.maxRepeats ?? 1))) {
      return skip('duplicate', '已跳过重复调用。请使用已返回的结果，避免重复执行可能有副作用的操作。');
    }
    if (limits !== 'external' && !this.reserve(limits.calls)) return skip('budget', '工具预算已用尽，将进入结论整理阶段。');
    // Persist intent before any side effect. A failed checkpoint must stop the run.
    await options.before?.(args, stepId, effect);
    let value: T;
    try {
      this.signal?.throwIfAborted();
      value = options.awaitCancellation && this.signal && options.timeoutMs === undefined
        ? await invoke(args, this.signal)
        : await runWithSignal(signal => invoke(args, signal), {
          signal: this.signal, timeoutMs: options.timeoutMs, label: name,
        });
      this.signal?.throwIfAborted();
    } catch (error) {
      if (this.signal?.aborted) {
        finish('cancelled', effect);
        throw this.signal.reason;
      }
      const detail = error instanceof Error ? error.message : String(error);
      return skip(failureStatus(detail), '工具执行失败：' + detail, effect);
    }
    const status = options.classify?.(value) ?? 'completed';
    return { ...finish(status, effect), executed: true, value };
  }
}
