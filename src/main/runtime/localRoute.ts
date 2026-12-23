import { ollamaBase } from './modelGateway';

export function localEndpoint(base = ollamaBase) {
  const url = new URL(base);
  if (url.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(url.hostname) ||
      url.password || url.username || url.search || url.hash || url.pathname !== '/')
    throw new Error('本地限定模式只接受本机回环 Ollama 服务，已停止请求。');
  return url.origin;
}

export const localFetch: typeof fetch = (input, init) => {
  const raw = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
  if (new URL(raw).origin !== localEndpoint()) throw new Error('禁止转发本地限定任务。');
  return fetch(input, { ...init, redirect: 'error' });
};

export function localModel(value: string) {
  localEndpoint();
  if (!/^[\w][\w./:-]{0,127}$/.test(value) || /(?:^|[:-])cloud(?:$|[:-])/i.test(value))
    throw new Error('请选择本机已安装的非云端模型。');
  return value;
}

export async function verifyLocal(value: string, signal: AbortSignal, images = false) {
  const model = localModel(value);
  const stop = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  const res = await localFetch(localEndpoint() + '/api/show', { method: 'POST', signal: stop,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) });
  if (!res.ok) throw new Error('无法核实本机模型，未尝试其他供应商。');
  const data = await res.json() as { remote_model?: string; remote_host?: string; details?: { parameter_size?: string }; capabilities?: string[] };
  if (data.remote_model || data.remote_host || !data.details?.parameter_size) throw new Error('拒绝远程或来源不明的模型。');
  if (images && data.capabilities && !data.capabilities.includes('vision')) throw new Error('该本地模型不支持图片输入，请切换到支持视觉输入的本地模型。');
  if (data.capabilities && !data.capabilities.includes('tools')) throw new Error('本地模型不支持工具调用，请更换模型。');
  return model;
}
