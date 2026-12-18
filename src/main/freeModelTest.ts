import { FREE_MODELS } from '../shared/freeModels'

// Never accept endpoints, prompts, tool definitions or fallback models from the UI.
export async function testFreeModel(model: string, key: string) {
  const preset = FREE_MODELS.find(item => item.model === model)
  const apiKey = typeof key === 'string' ? key.trim() : ''
  if (!preset || !apiKey) return { ok: false, message: '请选择免费模型并填写 API Key。' }
  const started = Date.now()
  const signal = AbortSignal.timeout(30_000)
  try {
    const response = await fetch(preset.baseUrl + '/chat/completions', {
      method: 'POST', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({
        model: preset.model, messages: [{ role: 'user', content: 'Reply with OK only.' }],
        stream: false, max_tokens: 256,
        thinking: preset.provider === '智谱 AI' ? { type: 'disabled' } : undefined,
      }),
    })
    if (!response.ok) {
      const hint = response.status === 429 ? '请求受限，请稍后重试或检查免费额度。'
        : [401, 403].includes(response.status) ? '请检查 API Key 和模型权限。'
        : response.status === 402 ? '当前账户无法使用此免费额度，请检查账户限制。'
        : '请检查模型是否可用，或稍后重试。'
      return { ok: false, message: '测试失败（HTTP ' + response.status + '）。' + hint }
    }
    const data = await response.json() as { choices?: { message?: { content?: string } }[] }
    const text = data?.choices?.[0]?.message?.content
    if (typeof text !== 'string' || !text.trim()) return { ok: false, message: '未收到有效的文字回复，请稍后再试。' }
    return { ok: true, message: '已收到模型回复，耗时 ' + (Date.now() - started) + ' ms。' }
  } catch {
    return { ok: false, message: signal.aborted ? '测试超时，请稍后重试。' : '连接失败或响应无效，请检查网络及服务状态。' }
  }
}
