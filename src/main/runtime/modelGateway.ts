import type { ModelProvider, OnlineProviderSettings } from '../storage';
import type { invokeOpenAICompatibleChat } from '../openaiCompatible';
import { lacksToolSupport } from '../../shared/modelErrors';
import { MODEL_INACTIVITY_MS, ModelTransportError } from './modelTransport';
import { runWithSignal } from './async';

export const ollamaBase = (process.env.SAGE_OLLAMA_URL || 'http://localhost:11434').replace(/\/(?:v1\/?)?$/, '');
export const modelTimeout = { normal: MODEL_INACTIVITY_MS, stream: 30 * 60_000, project: 300_000, probe: 20_000 };
export function connection(provider: ModelProvider, settings: OnlineProviderSettings) {
  return provider === 'ollama'
    ? { baseUrl: ollamaBase + '/v1', apiKey: 'ollama', provider: 'ollama' }
    : { ...settings, baseUrl: settings.baseUrl?.trim().replace(/\/+$/, '') };
}

export function modelRequest<T>(work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal,
  timeoutMs: number = modelTimeout.normal, label = '模型响应') {
  return runWithSignal(work, { signal, timeoutMs, label }).catch(error => {
    if (!signal?.aborted && lacksToolSupport(String(error))) {
      const reason = '当前模型不支持工具调用，请更换支持工具的模型。';
      if (error instanceof Error) error.message = reason + ' ' + error.message;
      else throw new Error(reason + ' ' + String(error));
    }
    throw error;
  });
}

// Only parsed model output counts as activity. SSE keepalives can arrive indefinitely.
export async function chatModelRequest<T>(
  work: (signal: AbortSignal, onActivity: () => void) => Promise<T>, signal?: AbortSignal,
) {
  const idle = new AbortController();
  const stop = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal;
  const seconds = MODEL_INACTIVITY_MS / 1000;
  const deadline = (started: boolean) => setTimeout(() => idle.abort(started
    ? new ModelTransportError(`模型流式读取空闲超时（连续 ${seconds} 秒未收到有效输出）。`, false, 'STREAM_IDLE_TIMEOUT')
    : new ModelTransportError(`等待模型首个响应超时（${seconds} 秒内未收到有效输出）。`, false, 'FIRST_PACKET_TIMEOUT')
  ), MODEL_INACTIVITY_MS);
  let timer = deadline(false);
  try {
    return await modelRequest(abort => work(abort, () => {
      if (abort.aborted) return;
      clearTimeout(timer);
      timer = deadline(true);
    }), stop, modelTimeout.stream, '单次模型请求');
  } finally {
    clearTimeout(timer);
  }
}

// The probe never hands a returned call to a tool executor.
export async function probeModel(provider: ModelProvider, settings: OnlineProviderSettings, model: string,
  invoke: typeof invokeOpenAICompatibleChat, signal?: AbortSignal) {
  const result = await modelRequest(abort => invoke({
    settings: connection(provider, settings), model, signal: abort, maxTokens: 256,
    messages: [{ role: 'user', content: 'Call capability_probe once with value 42. Do not reply in text.' }],
    tools: [{ type: 'function', function: { name: 'capability_probe', description: 'Return the provided value.',
      parameters: { type: 'object', properties: { value: { type: 'integer' } }, required: ['value'] } } }],
  }), signal, modelTimeout.probe, '工具能力探测');
  const call = result.toolCalls?.[0];
  if (result.toolCalls?.length === 1 && call?.function.name === 'capability_probe' && call.id) {
    try { if (JSON.parse(call.function.arguments).value === 42) return '模型已返回有效的结构化工具调用。'; }
    catch { /* capability remains unconfirmed */ }
  }
  return '模型已连接，但未返回有效的工具调用，无法确认编码能力。';
}
