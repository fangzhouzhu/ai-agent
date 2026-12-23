import type { ModelMetadata } from '../shared/modelMetadata'
import type { OnlineProviderProfile } from './storage'
import { readCompatibleModelList } from './openaiCompatible'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function label(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 160) || undefined : undefined
}

function tokens(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function millionTokenRate(value: unknown) {
  const price = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(price * 1e6) && price >= 0 ? price * 1e6 : undefined
}

function includes(value: unknown, item: string) {
  return Array.isArray(value) && value.includes(item)
}

function compatibleMetadata(row: Record<string, unknown>, openRouter: boolean): ModelMetadata | undefined {
  const architecture = record(row.architecture)
  const limits = record(row.top_provider)
  const caps = record(row.capabilities)
  const parameters = row.supported_parameters
  const inputs = row.input_modalities ?? architecture.input_modalities
  const effort = record(row.effort).supported_levels
  const capabilities = [
    (caps.vision === true || includes(inputs, 'image')) && '视觉输入',
    includes(inputs, 'audio') && '音频输入',
    includes(inputs, 'video') && '视频输入',
    (caps.function_calling === true || includes(parameters, 'tools')) && '工具调用',
    (caps.reasoning === true || includes(parameters, 'reasoning') || includes(parameters, 'include_reasoning') || (Array.isArray(effort) && effort.length > 0)) && '思考',
    includes(parameters, 'structured_outputs') && '结构化输出',
  ].filter((value): value is string => typeof value === 'string')
  const pricing = record(row.pricing)
  const input = millionTokenRate(pricing.prompt)
  const output = millionTokenRate(pricing.completion)
  const cache = millionTokenRate(pricing.input_cache_read)
  const info: ModelMetadata = {
    vision: Array.isArray(inputs) ? includes(inputs, 'image') : typeof caps.vision === 'boolean' ? caps.vision : undefined,
    name: label(row.name),
    owner: label(row.owned_by),
    type: caps.completion_chat === true ? '对话' : caps.embedding === true ? '向量嵌入' : undefined,
    context: tokens(row.context_window) ?? tokens(row.context_length) ?? tokens(row.max_context_length) ?? tokens(limits.context_length),
    maxOutput: tokens(row.max_output_tokens) ?? tokens(limits.max_completion_tokens),
    capabilities: capabilities.length ? capabilities : undefined,
    pricing: openRouter && (input !== undefined || output !== undefined || cache !== undefined)
      ? { currency: 'USD', input, output, cache, note: '目录参考价，实际按路由结算' }
      : undefined,
  }
  return Object.values(info).some(value => value !== undefined) ? info : undefined
}

export function readOllamaMetadata(payload: unknown): ModelMetadata | undefined {
  const row = record(payload)
  const details = record(row.details)
  const metadata = record(row.model_info)
  const architecture = label(metadata['general.architecture']) ?? label(details.family)
  const capabilities = [
    includes(row.capabilities, 'vision') && '视觉输入',
    includes(row.capabilities, 'tools') && '工具调用',
    includes(row.capabilities, 'thinking') && '思考',
  ].filter((value): value is string => typeof value === 'string')
  const info: ModelMetadata = {
    vision: Array.isArray(row.capabilities) ? includes(row.capabilities, 'vision') : undefined,
    type: includes(row.capabilities, 'embedding') ? '向量嵌入' : includes(row.capabilities, 'completion') ? '对话' : undefined,
    context: architecture ? tokens(metadata[`${architecture}.context_length`]) : undefined,
    parameterSize: label(details.parameter_size),
    quantization: label(details.quantization_level),
    capabilities: capabilities.length ? capabilities : undefined,
  }
  return Object.values(info).some(value => value !== undefined) ? info : undefined
}

export function assertVisionInput(model: string, info?: ModelMetadata) {
  if (info?.vision === false) throw new Error('当前模型 ' + model + ' 不支持图片输入，请切换到支持视觉输入的模型，或移除图片后重试。')
}

const catalogs = new Map<string, {
  base: string
  apiKey: string
  expires: number
  result: Promise<Map<string, ModelMetadata | undefined>>
}>()

export async function loadOnlineModelMetadata(profile: OnlineProviderProfile, model: string): Promise<ModelMetadata | undefined> {
  if (profile.provider === 'ChatGPT Plan') {
    const catalog = await (await import('./runtime/chatgptPlanResponses')).planModels(profile.apiKey);
    const selected = catalog.find(item => item.slug === model);
    return selected ? {name: selected.label} : undefined;
  }
  if (!URL.canParse(profile.baseUrl)) return undefined
  const url = new URL(profile.baseUrl)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    return undefined
  }
  const base = url.href.replace(/\/+$/, '')
  const apiKey = profile.apiKey?.trim() ?? ''
  const gemini = /^https:\/\/generativelanguage\.googleapis\.com\/v1(?:beta)?\/openai$/.test(base)
  const modelId = model.replace(/^models\//, '')
  if (gemini && !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(modelId)) return undefined
  const key = JSON.stringify(gemini ? [profile.id, model] : [profile.id])
  const existing = catalogs.get(key)
  if (existing?.base === base && existing.apiKey === apiKey && existing.expires > Date.now()) {
    return (await existing.result).get(model)
  }

  const result = (async () => {
    const signal = AbortSignal.timeout(8000)
    if (gemini) {
      const response = await fetch(`${base.slice(0, -'/openai'.length)}/models/${encodeURIComponent(modelId)}`, {
        headers: apiKey ? { 'x-goog-api-key': apiKey } : {}, signal, redirect: 'error',
      })
      if (response.status === 404) return new Map<string, ModelMetadata>()
      if (!response.ok) throw new Error('无法读取 Gemini 模型信息')
      const row = record(await response.json())
      if (row.name !== `models/${modelId}`) return new Map<string, ModelMetadata>()
      return new Map<string, ModelMetadata>([[model, {
        name: label(row.displayName),
        maxInput: tokens(row.inputTokenLimit),
        maxOutput: tokens(row.outputTokenLimit),
        type: includes(row.supportedGenerationMethods, 'generateContent') ? '内容生成' : includes(row.supportedGenerationMethods, 'embedContent') ? '向量嵌入' : undefined,
        capabilities: row.thinking === true ? ['思考'] : undefined,
      }]])
    }

    const endpoint = `${base}/models`
    const init = { method: 'GET', headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined, signal, redirect: 'error' } as const
    const response = await fetch(endpoint, init)
    if (response.status === 404 || response.status === 405 || response.status === 501) return new Map<string, ModelMetadata>()
    if (!response.ok) throw new Error('无法读取服务商模型目录')
    const rows = await readCompatibleModelList(endpoint, response, init)
    const openRouter = base === 'https://openrouter.ai/api/v1'
    return new Map([...rows].map(([id, row]) => [id, compatibleMetadata(row, openRouter)]))
  })().catch(() => {
    if (catalogs.get(key)?.result === result) catalogs.delete(key)
    throw new Error('读取模型信息失败')
  })
  if (catalogs.size >= 32 && !catalogs.has(key)) {
    const oldest = catalogs.keys().next().value
    if (oldest !== undefined) catalogs.delete(oldest)
  }
  catalogs.set(key, { base, apiKey, expires: Date.now() + 10 * 60_000, result })
  return (await result).get(model)
}
