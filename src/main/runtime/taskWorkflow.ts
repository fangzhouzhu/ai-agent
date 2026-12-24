import { chatModelRequest } from './modelGateway';
import { AgentRuntime, isMutation, newRun, validBatch, type RunState } from './agentRuntime';
import type { CompatibleMessage, CompatibleToolCall } from '../openaiCompatible';
import type { TaskPhase } from '../../shared/taskWorkflow';

export type WorkflowState = RunState & {
  deck?: import('./presentation/planner').Checkpoint;
  version: 2; phase: TaskPhase; messages: CompatibleMessage[]; plan: string; draft: string;
  searches: number; repairs: number;
  receipts: Record<string, string>;
  cache?: Record<string, string>;
  pending?: { id: string; name: string; mutating: boolean };
};
export type WorkflowModelResult = { content: string; toolCalls: CompatibleToolCall[]; reasoningContent?: string; finishReason?: string };
export interface WorkflowHost {
  system(): string;
  planPrompt: string;
  originalPrompt?: string;
  needsEvidence?(): boolean;
  signal?: AbortSignal;
  model(messages: CompatibleMessage[], tools: boolean, maxTokens: number, signal: AbortSignal, activity: () => void): Promise<WorkflowModelResult>;
  execute(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<string | { result: string; status?: 'cancelled' | 'completed' }>;
  validateTool(name: string, args: Record<string, unknown>): string | null;
  recordTool(name: string, args: Record<string, unknown>, result: string): void;
  acceptPlan(raw: string): string;
  limits(): { calls: number; searches: number; rounds: number; qualityRetries: number };
  check(answer: string): string[];
  collect?(state: WorkflowState): CompatibleToolCall[];
  canDeliver?(answer: string): string[];
  limitedResult?(issues: string[]): string;
  deliver(answer: string): Promise<void>;
  save(state: WorkflowState): Promise<void>;
  event(kind: 'plan' | 'thinking' | 'tool_call' | 'tool_result' | 'output', title: string, detail: string): void;
  ready(): Promise<void>;
}
export class WorkflowBlockedError extends Error { constructor(message: string, public code = 'EVIDENCE_INSUFFICIENT') { super(message); } }
export function newWorkflow(): WorkflowState {
  return { ...newRun(), version: 2, phase: 'planning', messages: [], plan: '', draft: '', searches: 0, repairs: 0, receipts: {} };
}
function partial(state: WorkflowState): string {
  return state.draft.trim() || '尚未形成可核实的结论。已完成的资料采集和工具结果保留在本任务中，可继续处理。';
}
/** Explicit, checkpointed phases. Only the working phase may select tools. */
// Preserve quoted examples inside the answer. Only the planner's prefix is private.
function taskBody(content: string): string {
  return content.trim().replace(/^(?:(?:TASK_DOMAINS|TASK_MODE):[^\r\n]*(?:\r?\n\s*|$))+/i, '');
}

export async function runWorkflow(state: WorkflowState, host: WorkflowHost): Promise<string> {
  const runtime = new AgentRuntime(state, host.signal);
  const model = async (messages: CompatibleMessage[], tools: boolean, maxTokens: number) => {
    const request = (budget:number) => chatModelRequest((signal, activity) =>
      host.model(messages, tools, budget, signal, activity), host.signal);
    let reply = await request(maxTokens);
    if (tools && reply.toolCalls.length && ['length','max_tokens'].includes(reply.finishReason ?? '')) {
      host.event('thinking','重新请求工具参数','上一批输出被截断，未执行任何不完整指令。');
      reply = await request(16384);
    }
    return reply.finishReason === 'max_tokens' ? { ...reply, finishReason:'length' } : reply;
  };
  // Evidence repair has its own bounded allowance, even after collection exhausted its budget.
  const limitsForRun = () => {
    const base = host.limits();
    const repairs = Math.min(state.repairs, base.qualityRetries);
    return { ...base, calls: base.calls + repairs * 4, searches: base.searches + repairs * 2, rounds: base.rounds + repairs * 4 };
  };
  state.draft = taskBody(state.draft);
  const enter = async (phase: TaskPhase) => { state.phase = phase; await host.save(state); };
  if (state.pending?.mutating && !Object.hasOwn(state.receipts, state.pending.id)) throw new WorkflowBlockedError(`上次执行 ${state.pending.name} 时中断，结果尚不确定。请先核对文件或外部状态，不能自动重复执行。`, 'UNCERTAIN_SIDE_EFFECT');
  if (state.phase === 'planning') {
    await host.ready();
    let rawPlan = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await model([{ role: 'system', content: host.system() }, { role: 'user', content: host.planPrompt }], false, attempt ? 8192 : 4096);
      if (response.content.trim() && response.finishReason !== 'length') { rawPlan = response.content; break; }
      host.event('thinking', '重新组织执行计划', `规划响应为空或被截断（${response.finishReason || 'unknown'}），正在进行有限重试。`);
      await host.save(state);
    }
    if (!rawPlan) throw new WorkflowBlockedError('规划阶段未返回完整正文，状态已保存，可继续重试。', 'EMPTY_PLAN');
    state.plan = host.acceptPlan(rawPlan);
    const instruction = host.needsEvidence?.() === false
      ? '按计划完成原任务，直接交付用户要求的答案或产物，不强制搜索或引用。'
      : '按计划执行。完成采集后输出带来源的结果，不在采集阶段生成 PDF/PPT。';
    state.messages = [{ role: 'system', content: host.system() }, { role: 'user', content: `${host.originalPrompt ?? host.planPrompt}\n\n执行计划：\n${state.plan}\n${instruction}` }];
    host.event('plan', '执行计划', state.plan);
    await enter('working');
  }
  while (state.phase === 'working') {
    await host.ready();
    const limits = limitsForRun();
    // Resume an interrupted batch by completing its outstanding calls before asking the model again.
    const lastAssistant = [...state.messages].reverse().find(message => message.role === 'assistant' && !!message.tool_calls?.length);
    const position = lastAssistant ? state.messages.lastIndexOf(lastAssistant) : -1;
    let calls = lastAssistant?.tool_calls?.filter(call => !state.messages.slice(position + 1).some(message => message.role === 'tool' && message.tool_call_id === call.id)) ?? [];
    if (!calls.length) {
      if (!runtime.nextRound(limits)) { await enter('synthesizing'); break; }
      const response = await model(state.messages, true, 6144);
      if (response.toolCalls.length && ['length', 'max_tokens'].includes(response.finishReason ?? '')) {
        throw new WorkflowBlockedError('工具响应被截断，未执行这一批。', 'INVALID_TOOL_RESPONSE');
      }
      // Persist the response before executing any external effect.
      const toolCalls = response.toolCalls.length ? response.toolCalls : host.collect?.(state) ?? [];
      if (!toolCalls.length) {
        state.draft = taskBody(response.content);
        await enter(response.finishReason === 'length' || !state.draft ? 'synthesizing' : 'checking');
        break;
      }
      if (!validBatch(toolCalls)) throw new WorkflowBlockedError('模型返回了无效或重复的工具调用，未执行任何新操作。可继续重试。', 'INVALID_TOOL_RESPONSE');
      state.messages.push({ role: 'assistant', content: response.toolCalls.length ? response.content || '' : '', reasoning_content: response.toolCalls.length ? response.reasoningContent : undefined, tool_calls: toolCalls });
      await host.save(state);
      calls = toolCalls;
    }
    for (const call of calls) {
      await host.ready();
      const name = call.function.name;
      let args: Record<string, unknown> = {};
      let cacheKey: string | undefined;
      const outcome = await runtime.dispatch(call, limits, async (input, signal) => {
        const value = await host.execute(name, input, signal);
        return typeof value === 'string' ? { result: value } : value;
      }, {
        authorize: input => {
          args = input;
          if (name === 'web_search' && state.searches >= limits.searches) return '搜索预算已用尽，请使用已收集的资料。';
          if (['generate_pdf', 'generate_pptx'].includes(name)) return '文件将在结论与证据核对后由交付阶段生成；请先完成研究和正文。';
          if (['fetch_url', 'web_search'].includes(name)) cacheKey = name + ':' + JSON.stringify(input);
          return host.validateTool(name, input);
        },
        cached: () => !state.steps?.some(step => step.callId === call.id) && Object.hasOwn(state.receipts, call.id) ? state.receipts[call.id] : cacheKey ? state.cache?.[cacheKey] : undefined,
        before: async input => {
          if (name === 'web_search') state.searches++;
          state.pending = { id: call.id, name, mutating: isMutation(name) };
          host.event('tool_call', name, JSON.stringify(input, null, 2));
          await host.save(state);
        },
        classify: value => value.status ?? 'completed',
      });
      await host.ready();
      const result = outcome.executed ? outcome.value.result : outcome.message;
      if (state.pending?.id === call.id) {
        Object.defineProperty(state.receipts, call.id, { value: result, enumerable: true, configurable: true, writable: true });
        if (cacheKey && outcome.status === 'completed' && !/失败|错误|failed|error/i.test(result)) {
          state.cache ??= {}; state.cache[cacheKey] = result;
        }
        delete state.pending;
      }
      host.recordTool(call.function.name, args, result);
      host.event('tool_result', `${call.function.name} 返回结果`, result.slice(0, 8000));
      state.messages.push({ role: 'tool', tool_call_id: call.id, content: result.slice(0, 10000) });
      await host.save(state);
      if (outcome.status === 'cancelled') throw new WorkflowBlockedError('工具调用已取消。', 'TOOL_CANCELLED');
    }
  }
  if (state.phase === 'synthesizing') {
    host.event('thinking', '整理已有资料', '进入独立汇总阶段，停止追加工具调用；保留已有来源和未解决问题。');
    for (let attempt = 0; attempt < 2; attempt++) {
      await host.ready();
      const response = await model([...state.messages, { role: 'user', content: host.needsEvidence?.() === false ? '直接输出原任务的最终答案，不调用工具，不要只给思考或计划。' : '现在输出最终正文，不调用工具。基于已获得的原文资料，逐项说明结论、来源链接、适用日期及未核实事项。资料不足时如实列出缺口，不编造。不要只给思考或计划。' }], false, attempt ? 16384 : 8192);
      const body = taskBody(response.content);
      if (body) state.draft = body;
      await host.save(state);
      if (body && response.finishReason !== 'length') { await enter('checking'); break; }
    }
    if (state.phase === 'synthesizing') throw new WorkflowBlockedError(`模型未能形成完整正文，已保留资料。${partial(state)}`, 'EMPTY_OR_TRUNCATED_RESULT');
  }
  if (state.phase === 'checking') {
    const issues = host.check(state.draft);
    if (issues.length) {
      if (state.repairs < host.limits().qualityRetries) {
        state.repairs++;
        host.event('thinking', '补充缺失证据', issues.join('；'));
        state.messages.push({ role: 'user', content: `证据核对尚未通过：${issues.join('；')}。请自行抓取缺失引用，失败时搜索替代原文，删除无法验证的断言和引用。不要要求用户补充信息，避免反复检索同一来源。` });
        await enter('working');
        return runWorkflow(state, host);
      }
      // Never promote the unchecked draft to a verified report. Deliver a conservative gap report.
      state.draft = host.limitedResult?.(issues) || `## 任务结果与限制\n\n自动核对已达到重试上限，本次未形成可核实的完整结论。\n\n${issues.map(issue => `- ${issue}`).join('\n')}\n\n未核实的草稿不作为结论，无需补充输入。`;
      host.event('thinking', host.canDeliver?.(state.draft).length ? '资料核对未通过' : '按已核实范围交付', issues.join('；'));
    }
    await enter('delivering');
  }
  // A resumed acceptance check may still be missing a requested file.
  // The host skips formats already on record and verifies the output afterward.
  if (state.phase === 'delivering' || state.phase === 'verifying') {
    await host.ready();
    const issues = host.canDeliver?.(state.draft) ?? [];
    if (issues.length) {
      state.draft = host.limitedResult?.(issues) || issues.join('\n');
      await host.save(state);
      throw new WorkflowBlockedError(`资料不足，无法交付请求的文件。${issues.join('；')}`);
    }
    await host.deliver(state.draft);
    // Real file verification belongs to the host, prior to marking the workflow done.
  }
  return state.draft;
}
