export type AvailabilityProfile = {
  id: string
  baseUrl?: string
  apiKey?: string
  enabled?: boolean
  models?: string[]
  disabledModels?: string[]
  chatModel?: string
  agentModel?: string
  ragModel?: string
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
