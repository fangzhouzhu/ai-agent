import { lacksModelCredit } from '../../shared/modelErrors';
import { redactDiagnosticText } from './diagnostics';

export type ModelRetryNotice = { attempt: number; limit: number; delayMs: number; reason: string; endpoint: string };
export class ModelTransportError extends Error {
  constructor(message: string, public retryable: boolean, public code: string) { super(message); }
}
const FIRST_PACKET_TIMEOUT_MS = 60_000;
const STREAM_IDLE_TIMEOUT_MS = 45_000;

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

type ModelFetch = (url: string, init: RequestInit) => Promise<Response>;

async function requestModel(url: string, init: RequestInit, fetcher: ModelFetch): Promise<Response> {
  const controller = new AbortController();
  const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
  // The runtime's connector has its own shorter timeout. This deadline covers
  // receiving headers and the first body packet, including headers-only replies.
  const firstPacketTimer = setTimeout(() => controller.abort(new ModelTransportError(
    `等待模型首包超时（${FIRST_PACKET_TIMEOUT_MS / 1000} 秒内未收到响应数据）。`, true, 'FIRST_PACKET_TIMEOUT',
  )), FIRST_PACKET_TIMEOUT_MS);
  try {
    const response = await fetcher(url, { ...init, signal });
    if (!response.body) return response;

    const reader = response.body.getReader();
    const first = response.ok ? await reader.read() : undefined;
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        if (first?.done) stream.close();
        else if (first) stream.enqueue(first.value);
      },
      async pull(stream) {
        const idleTimer = setTimeout(() => controller.abort(new ModelTransportError(
          `模型流式读取空闲超时（连续 ${STREAM_IDLE_TIMEOUT_MS / 1000} 秒未收到数据）。`, false, 'STREAM_IDLE_TIMEOUT',
        )), STREAM_IDLE_TIMEOUT_MS);
        try {
          const { done, value } = await reader.read();
          if (done) stream.close();
          else stream.enqueue(value);
        } catch (error) {
          if (signal.aborted) throw signal.reason;
          const code = networkCode(error);
          if (code === 'UND_ERR_BODY_TIMEOUT') {
            throw new ModelTransportError('模型流式读取空闲超时。', false, 'STREAM_IDLE_TIMEOUT');
          }
          throw new ModelTransportError(`模型连接在输出完成前中断（${redactDiagnosticText(code).slice(0, 80)}）。`, false, 'STREAM_DISCONNECTED');
        } finally {
          clearTimeout(idleTimer);
        }
      },
      cancel: reason => reader.cancel(reason),
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw error;
  } finally {
    clearTimeout(firstPacketTimer);
  }
}

/** Retry only model inference, never tool side effects or a partially consumed stream. */
export async function fetchModelResponse(url: string, init: RequestInit, onRetry?: (notice: ModelRetryNotice) => void, streaming = false, fetcher: ModelFetch = fetch): Promise<Response> {
  const endpoint = endpointLabel(url);
  for (let attempt = 1; attempt <= 3; attempt++) {
    init.signal?.throwIfAborted();
    let reason = '', retryable = true, code = '', retryDelay = attempt * 750;
    try {
      const response = await requestModel(url, init, fetcher);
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
      retryable = error instanceof ModelTransportError ? error.retryable : !/CERT|TLS_CERT|INVALID_URL|ENOTFOUND/.test(code);
      const detail = error instanceof ModelTransportError ? code
        : redactDiagnosticText(`${code}: ${error instanceof Error ? error.message : String(error)}`).slice(0, 240);
      reason = error instanceof ModelTransportError ? error.message : code === 'UND_ERR_CONNECT_TIMEOUT'
        ? '连接模型服务超时。'
        : code === 'UND_ERR_HEADERS_TIMEOUT'
          ? '等待模型首包超时。'
          : '无法连接模型服务。';
      if (!retryable || attempt === 3) {
        throw new ModelTransportError(`${reason}\n${endpoint} · 尝试 ${attempt}/3\n${detail}`, retryable, code);
      }
    }
    const delayMs = retryDelay;
    onRetry?.({ attempt, limit: 3, delayMs, reason, endpoint });
    await abortableDelay(delayMs, init.signal ?? undefined);
  }
  throw new ModelTransportError('模型请求未完成', true, 'NETWORK_ERROR');
}
