import type { ConversationModel } from '../../shared/conversationModel'
import { enabledProfileModels, isModelAvailable } from '../../shared/modelAvailability'
export type ModelProvider = 'ollama' | 'openai-compatible'
export type RouteModelConfig = { provider: ModelProvider; model: string }
export type OnlineProviderConfig = { name: string; provider: string; baseUrl: string; apiKey: string }
export type SavedOnlineProfile = OnlineProviderConfig & {
  modelLabels?: Record<string,string>
  id: string
  enabled?: boolean
  disabledModels?: string[]
  /** Per-model overrides keyed by model name, e.g. { "glm-5.3-flash": { thinking: "low" } }. */
  modelConfigs?: Record<string, import('../../shared/modelAvailability').ModelPerConfig>
  chatModel?: string
  agentModel?: string
  ragModel?: string
  models?: string[]
  createdAt: number
  updatedAt: number
}
export type ModelRouteConfig = {
  retrieval?: import('../../shared/retrieval').RetrievalSettings
  chat: RouteModelConfig
  agent: RouteModelConfig
  rag: RouteModelConfig
  online: OnlineProviderConfig
  onlineProfiles: SavedOnlineProfile[]
  activeOnlineProfileId: string | null
  localEnabled?: boolean
  localDisabledModels?: string[]
}

export function validateOnlineConnection(online: OnlineProviderConfig): string | null {
  try {
    const url = new URL(online.baseUrl.trim())
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      return '请输入有效的 HTTP 或 HTTPS 接口地址，不要包含密钥、查询参数或片段。'
    }
  } catch {
    return '请填写完整的接口地址，例如 https://api.openai.com/v1。'
  }
  if (online.provider === 'ChatGPT Plan') return online.baseUrl.trim().replace(/\/+$/, '') !== 'https://api.openai.com/v1' || !/^siwc:[0-9a-f-]{36}$/.test(online.apiKey) ? '请先登录 ChatGPT 并授权订阅额度。' : null
  if (!online.apiKey.trim()) return '请填写 API Key。'
  return null
}

// Save the editor and its profile together so one click cannot leave a stale preset.
export function prepareModelSettings(config: ModelRouteConfig, newId: string, fetchedModels: string[]): ModelRouteConfig {
  const route = { ...config.chat, model: config.chat.model.trim() }
  if (!route.model) throw new Error('请选择或输入默认模型。')
  const next = { ...config, chat: route, agent: { ...route }, rag: { ...route } }
  if (route.provider === 'ollama') return next
  const error = validateOnlineConnection(config.online)
  if (error) throw new Error(error)
  const online = {
    ...config.online,
    name: config.online.name.trim() || config.online.provider,
    baseUrl: config.online.baseUrl.trim().replace(/\/+$/, ''),
    apiKey: config.online.apiKey.trim(),
  }
  const existing = config.onlineProfiles.find((p) => p.id === config.activeOnlineProfileId)
  if (config.onlineProfiles.some((p) => p.id !== existing?.id && p.name.trim() === online.name)) {
    throw new Error('配置名称已存在，请换一个名称。')
  }
  const now = Date.now()
  const sameConnection = existing?.provider === online.provider
    && existing?.baseUrl.replace(/\/+$/, '') === online.baseUrl
    && existing?.apiKey === online.apiKey
  const profile: SavedOnlineProfile = {
    ...existing,
    ...online,
    id: existing?.id ?? newId,
    chatModel: route.model,
    agentModel: route.model,
    ragModel: route.model,
    models: [...new Set([route.model, ...(fetchedModels.length ? fetchedModels : sameConnection ? existing?.models ?? [] : [])])],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  return {
    ...next,
    online,
    activeOnlineProfileId: profile.id,
    onlineProfiles: existing
      ? config.onlineProfiles.map((p) => p.id === profile.id ? profile : p)
      : [profile, ...config.onlineProfiles],
  }
}


export function selectProfileModel(config: ModelRouteConfig, profile: SavedOnlineProfile, model: string): ModelRouteConfig {
  if (!enabledProfileModels(profile).includes(model)) throw new Error('请先启用该配置和模型。')
  const route: RouteModelConfig = { provider: 'openai-compatible', model }
  return { ...config, activeOnlineProfileId: profile.id, online: { name: profile.name, provider: profile.provider, baseUrl: profile.baseUrl, apiKey: profile.apiKey }, chat: route, agent: { ...route }, rag: { ...route } }
}
export function reconcileModelSelection(config: ModelRouteConfig, localModels: string[]): ModelRouteConfig {
  if (isModelAvailable(config, config.chat.provider, config.chat.model)) return { ...config, agent: { ...config.chat }, rag: { ...config.chat } }
  const current = config.onlineProfiles.find(p => p.id === config.activeOnlineProfileId)
  const profiles = current ? [current, ...config.onlineProfiles.filter(p => p.id !== current.id)] : config.onlineProfiles
  for (const profile of profiles) {
    const model = enabledProfileModels(profile)[0]
    if (model) return selectProfileModel(config, profile, model)
  }
  const model = config.localEnabled === false ? '' : localModels.find(m => !/embed/i.test(m) && !config.localDisabledModels?.includes(m)) ?? ''
  const route: RouteModelConfig = { provider: 'ollama', model }
  return { ...config, activeOnlineProfileId: null, chat: route, agent: { ...route }, rag: { ...route } }
}

export function defaultConversationModel(config: ModelRouteConfig, route = config.chat): ConversationModel | undefined {
  const { provider, model } = route
  if (!model) return undefined
  if (provider === 'ollama') return { provider, model }
  const profileId = config.activeOnlineProfileId
  return profileId ? { provider, model, profileId } : undefined
}

// Older replies stored display labels, sometimes only a model name. Never guess between profiles.
export function restoreConversationModel(config: ModelRouteConfig, localModels: string[], label?: string) {
  if (label) {
    const matches: ConversationModel[] = []
    for (const model of localModels) {
      if ((label === model || label === model + ' · Ollama') && isModelAvailable(config, 'ollama', model))
        matches.push({ provider: 'ollama', model })
    }
    for (const profile of config.onlineProfiles) {
      for (const model of enabledProfileModels(profile)) {
        if (label === model || label === (profile.name || profile.provider) + ' · ' + model)
          matches.push({ provider: 'openai-compatible', model, profileId: profile.id })
      }
    }
    if (matches.length === 1) return matches[0]
  }
  return defaultConversationModel(config)
}
