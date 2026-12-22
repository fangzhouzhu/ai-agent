import { randomUUID } from 'node:crypto';
import type { CompatibleMessage, CompatibleToolCall } from '../openaiCompatible';
import type { TaskPhase } from '../../shared/taskWorkflow';

export type WorkflowState = {
  version: 2; runId: string; phase: TaskPhase; messages: CompatibleMessage[]; plan: string; draft: string;
  round: number; calls: number; searches: number; repairs: number;
  receipts: Record<string, string>;
  cache?: Record<string, string>;
  pending?: { id: string; name: string; mutating: boolean };
};
export type WorkflowModelResult = { content: string; toolCalls: CompatibleToolCall[]; reasoningContent?: string; finishReason?: string };
export interface WorkflowHost {
  system(): string;
  planPrompt: string;
  needsEvidence?(): boolean;
  model(messages: CompatibleMessage[], tools: boolean, maxTokens: number): Promise<WorkflowModelResult>;
  execute(name: string, args: Record<string, unknown>): Promise<string>;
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
  return { version: 2, runId: randomUUID(), phase: 'planning', messages: [], plan: '', draft: '', round: 0, calls: 0, searches: 0, repairs: 0, receipts: {} };
}
const readOnly = new Set(['web_search', 'fetch_url', 'read_file', 'read_json', 'read_csv', 'list_directory', 'file_exists', 'path_stat', 'search_files', 'search_file_content', 'calculator', 'get_current_time', 'unit_convert', 'get_weather_current', 'currency_convert']);
function partial(state: WorkflowState): string {
  return state.draft.trim() || '尚未形成可核实的结论。已完成的资料采集和工具结果保留在本任务中，可继续处理。';
}
/** Explicit, checkpointed phases. Only the working phase may select tools. */
export async function runWorkflow(state: WorkflowState, host: WorkflowHost): Promise<string> {
  // Evidence repair has its own bounded allowance, even after collection exhausted its budget.
  const limitsForRun = () => {
    const base = host.limits();
    const repairs = Math.min(state.repairs, base.qualityRetries);
    return { ...base, calls: base.calls + repairs * 4, searches: base.searches + repairs * 2, rounds: base.rounds + repairs * 4 };
  };
  const enter = async (phase: TaskPhase) => { state.phase = phase; await host.save(state); };
  if (state.pending?.mutating && !Object.hasOwn(state.receipts, state.pending.id)) throw new WorkflowBlockedError(`上次执行 ${state.pending.name} 时中断，结果尚不确定。请先核对文件或外部状态，不能自动重复执行。`, 'UNCERTAIN_SIDE_EFFECT');
  if (state.phase === 'planning') {
    await host.ready();
    let rawPlan = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await host.model([{ role: 'system', content: host.system() }, { role: 'user', content: host.planPrompt }], false, attempt ? 8192 : 4096);
      if (response.content.trim() && response.finishReason !== 'length') { rawPlan = response.content; break; }
      host.event('thinking', '重新组织执行计划', `规划响应为空或被截断（${response.finishReason || 'unknown'}），正在进行有限重试。`);
      await host.save(state);
    }
    if (!rawPlan) throw new WorkflowBlockedError('规划阶段未返回完整正文，状态已保存，可继续重试。', 'EMPTY_PLAN');
    state.plan = host.acceptPlan(rawPlan);
    const instruction = host.needsEvidence?.() === false
      ? '按计划完成原任务，直接交付用户要求的答案或产物，不强制搜索或引用。'
      : '按计划执行。完成采集后输出带来源的结果，不在采集阶段生成 PDF/PPT。';
    state.messages = [{ role: 'system', content: host.system() }, { role: 'user', content: `${host.planPrompt}\n\n执行计划：\n${state.plan}\n${instruction}` }];
    host.event('plan', '执行计划', state.plan);
    await enter('working');
  }
  while (state.phase === 'working') {
    await host.ready();
    const limits = limitsForRun();
    // Resume an interrupted batch by completing its outstanding calls before asking the model again.
    const lastAssistant = [...state.messages].reverse().find(message => message.role === 'assistant' && message.tool_calls?.length);
    let calls = lastAssistant?.tool_calls?.filter(call => !state.messages.some(message => message.role === 'tool' && message.tool_call_id === call.id)) ?? [];
    if (!calls.length) {
      if (state.round >= limits.rounds || state.calls >= limits.calls) { await enter('synthesizing'); break; }
      state.round++;
      const response = await host.model(state.messages, true, 6144);
      // Persist the response before executing any external effect.
      const toolCalls = response.toolCalls.length ? response.toolCalls : host.collect?.(state) ?? [];
      if (!toolCalls.length) {
        state.draft = response.content.trim();
        await enter(response.finishReason === 'length' || !state.draft ? 'synthesizing' : 'checking');
        break;
      }
      const ids = new Set<string>();
      for (const call of toolCalls) {
        if (typeof call.id !== 'string' || !call.id || ids.has(call.id) || typeof call.function?.name !== 'string' || typeof call.function?.arguments !== 'string') throw new WorkflowBlockedError('模型返回了无效或重复的工具调用，未执行任何新操作。可继续重试。', 'INVALID_TOOL_RESPONSE');
        ids.add(call.id);
      }
      state.messages.push({ role: 'assistant', content: response.toolCalls.length ? response.content || '' : '', reasoning_content: response.toolCalls.length ? response.reasoningContent : undefined, tool_calls: toolCalls });
      await host.save(state);
      calls = toolCalls;
    }
    for (const call of calls) {
      await host.ready();
      let args: Record<string, unknown> = {}, result: string;
      let valid = true;
      try {
        const value = JSON.parse(call.function.arguments || '{}');
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
        args = value;
      } catch { valid = false; }
      if (!valid) result = '工具参数无效：arguments 必须为 JSON 对象。';
      else if (state.calls >= limits.calls) result = '工具预算已用尽，将进入结论整理阶段。';
      else if (call.function.name === 'web_search' && state.searches >= limits.searches) result = '搜索预算已用尽，请使用已收集的资料。';
      else if (['generate_pdf', 'generate_pptx'].includes(call.function.name)) result = '文件将在结论与证据核对后由交付阶段生成；请先完成研究和正文。';
      else {
        const rejected = host.validateTool(call.function.name, args);
        if (rejected) result = rejected;
        else if (Object.hasOwn(state.receipts, call.id)) result = state.receipts[call.id];
        else if (['fetch_url', 'web_search'].includes(call.function.name) && state.cache?.[`${call.function.name}:${JSON.stringify(args)}`]) result = state.cache[`${call.function.name}:${JSON.stringify(args)}`];
        else {
          state.calls++; if (call.function.name === 'web_search') state.searches++;
          state.pending = { id: call.id, name: call.function.name, mutating: !readOnly.has(call.function.name) };
          host.event('tool_call', call.function.name, JSON.stringify(args, null, 2));
          await host.save(state);
          try { result = await host.execute(call.function.name, args); }
          catch (error) { await host.ready(); result = `工具执行失败：${error instanceof Error ? error.message : String(error)}`; }
          // Do not checkpoint a late tool result after cancellation.
          await host.ready();
          Object.defineProperty(state.receipts, call.id, { value: result, enumerable: true, configurable: true, writable: true });
          if (['fetch_url', 'web_search'].includes(call.function.name) && !/失败|错误|failed|error/i.test(result)) {
            state.cache ??= {}; state.cache[`${call.function.name}:${JSON.stringify(args)}`] = result;
          }
          delete state.pending;
        }
      }
      host.recordTool(call.function.name, args, result);
      host.event('tool_result', `${call.function.name} 返回结果`, result.slice(0, 8000));
      state.messages.push({ role: 'tool', tool_call_id: call.id, content: result.slice(0, 10000) });
      await host.save(state);
    }
  }
  if (state.phase === 'synthesizing') {
    host.event('thinking', '整理已有资料', '进入独立汇总阶段，停止追加工具调用；保留已有来源和未解决问题。');
    for (let attempt = 0; attempt < 2; attempt++) {
      await host.ready();
      const response = await host.model([...state.messages, { role: 'user', content: host.needsEvidence?.() === false ? '直接输出原任务的最终答案，不调用工具，不要只给思考或计划。' : '现在输出最终正文，不调用工具。基于已获得的原文资料，逐项说明结论、来源链接、适用日期及未核实事项。资料不足时如实列出缺口，不编造。不要只给思考或计划。' }], false, attempt ? 16384 : 8192);
      if (response.content.trim()) state.draft = response.content.trim();
      await host.save(state);
      if (response.content.trim() && response.finishReason !== 'length') { await enter('checking'); break; }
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
