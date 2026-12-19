import { lacksModelCredit } from '../../shared/modelErrors';
import { redactDiagnosticText } from './diagnostics';

export type ModelRetryNotice = { attempt: number; limit: number; delayMs: number; reason: string; endpoint: string };
export class ModelTransportError extends Error {
  constructor(message: string, public retryable: boolean, public code: string) { super(message); }
}
function endpointLabel(url: string): string {
  try { const parsed = new URL(url); return `${parsed.protocol}//${parsed.host}${parsed.pathname}`; } catch { return '模型服务'; }
}
function networkCode(error: unknown): string {
  const record = error as { code?: string; cause?: { code?: string }; name?: string };
  return String(record?.cause?.code || record?.code || record?.name || 'NETWORK_ERROR');
}
export async function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
/** Retry only model inference, never tool side effects or a partially consumed stream. */
export async function fetchModelResponse(url: string, init: RequestInit, onRetry?: (notice: ModelRetryNotice) => void, streaming = false): Promise<Response> {
  const endpoint = endpointLabel(url);
  for (let attempt = 1; attempt <= 3; attempt++) {
    init.signal?.throwIfAborted();
    let reason = '', retryable = true, code = '', retryDelay = attempt * 750;
    try {
      const response = await fetch(url, init);
      if (![408, 429, 500, 502, 503, 504].includes(response.status)) {
        if (response.ok && !streaming) await response.clone().text(); // Streaming callers consume the body once.
        return response;
      }
      code = `HTTP_${response.status}`; reason = `HTTP ${response.status}`;
      if (attempt === 3) return response;
      // Providers also use 429 for exhausted credit. Waiting cannot restore it.
      if (response.status === 429 && lacksModelCredit(await response.clone().text())) return response;
      const retryAfter = response.headers.get('retry-after');
      if (retryAfter) {
        const parsed = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
        if (Number.isFinite(parsed)) retryDelay = Math.max(retryDelay, Math.min(10000, parsed));
      }
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (init.signal?.aborted) throw init.signal.reason;
      code = networkCode(error);
      retryable = !/CERT|TLS_CERT|INVALID_URL|ENOTFOUND/.test(code);
      reason = redactDiagnosticText(`${code}: ${error instanceof Error ? error.message : String(error)}`).slice(0, 240);
      if (!retryable || attempt === 3) throw new ModelTransportError(`模型连接失败（${endpoint}，${reason}，尝试 ${attempt}/3）。请检查连接或代理后继续任务。`, retryable, code);
    }
    const delayMs = retryDelay;
    onRetry?.({ attempt, limit: 3, delayMs, reason, endpoint });
    await abortableDelay(delayMs, init.signal ?? undefined);
  }
  throw new ModelTransportError('模型请求未完成', true, 'NETWORK_ERROR');
}
