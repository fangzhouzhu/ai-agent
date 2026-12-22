import type { ModelProvider, OnlineProviderSettings } from '../storage';
import type { invokeOpenAICompatibleChat } from '../openaiCompatible';
import { lacksToolSupport } from '../../shared/modelErrors';
import { runWithSignal } from './async';

export const ollamaBase = (process.env.SAGE_OLLAMA_URL || 'http://localhost:11434').replace(/\/(?:v1\/?)?$/, '');
export const modelTimeout = { normal: 120_000, project: 300_000, probe: 20_000 };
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
