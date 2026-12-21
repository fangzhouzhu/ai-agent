/** Per-model reasoning effort sent to OpenAI-compatible providers (Zhipu uses `thinking`). */
export type ThinkingLevel = 'auto' | 'disabled' | 'low' | 'high' | 'max'

export const THINKING_LEVEL_OPTIONS: { value: ThinkingLevel; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'disabled', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'high', label: '高' },
  { value: 'max', label: '极高' },
]

export type ModelPerConfig = { thinking?: ThinkingLevel }

export type AvailabilityProfile = {
  id: string
  baseUrl?: string
  apiKey?: string
  enabled?: boolean
  models?: string[]
  disabledModels?: string[]
  /** Per-model overrides keyed by model name, e.g. { "glm-5.3-flash": { thinking: "low" } }. */
  modelConfigs?: Record<string, ModelPerConfig>
  chatModel?: string
  agentModel?: string
  ragModel?: string
}

export function profileModelConfigs(profile: AvailabilityProfile | undefined): Record<string, ModelPerConfig> {
  return profile?.modelConfigs && typeof profile.modelConfigs === 'object' ? profile.modelConfigs : {}
}

export function requiresThinking(model: string): boolean {
  return /^glm-5\.3(?:-flash(?:x(?:-legal)?)?)?$/i.test(model.trim())
}

export function modelThinkingLevel(profile: AvailabilityProfile | undefined, model: string): ThinkingLevel | undefined {
  const entry = profileModelConfigs(profile)[model.trim()]
  const level = entry?.thinking
  if (level === 'disabled' && requiresThinking(model)) return undefined
  return level && THINKING_LEVEL_OPTIONS.some(option => option.value === level) ? level : undefined
}
export type AvailabilitySettings = {
  onlineProfiles?: AvailabilityProfile[]
  online?: { baseUrl?: string; apiKey?: string }
  activeOnlineProfileId?: string | null
  localEnabled?: boolean
  localDisabledModels?: string[]
}
export function profileModels(profile: AvailabilityProfile): string[] {
  return [...new Set([profile.chatModel, profile.agentModel, profile.ragModel, ...(profile.models ?? [])].filter((model): model is string => typeof model === 'string' && Boolean(model.trim())).map(model => model.trim()))]
}
export function enabledProfileModels(profile: AvailabilityProfile): string[] {
  return profile.enabled === false ? [] : profileModels(profile).filter(model => !profile.disabledModels?.includes(model))
}
export function isModelAvailable(settings: AvailabilitySettings, provider: string, model: string): boolean {
  if (!model.trim()) return false
  if (provider === 'ollama') return settings.localEnabled !== false && !settings.localDisabledModels?.includes(model)
  const profile = settings.activeOnlineProfileId
    ? settings.onlineProfiles?.find(item => item.id === settings.activeOnlineProfileId)
    : settings.onlineProfiles?.find(item => Boolean(settings.online?.apiKey) && item.baseUrl === settings.online?.baseUrl && item.apiKey === settings.online?.apiKey)
  if (settings.activeOnlineProfileId && !profile) return false
  return !profile || (profile.enabled !== false && !profile.disabledModels?.includes(model))
}
export function assertModelAvailable(settings: AvailabilitySettings, provider: string, model: string): void {
  if (!isModelAvailable(settings, provider, model)) throw new Error('当前配置或模型已停用，请在模型设置中启用模型或选择其他默认模型。')
}
