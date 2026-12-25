// Only store identifiers. Resolve the current credentials in the main process.
export type ConversationModel =
  | { provider: 'ollama'; model: string }
  | { provider: 'openai-compatible'; model: string; profileId: string }

// Rebuild the reference at the IPC boundary so credentials cannot enter task storage.
export function taskModelReference(value: unknown): ConversationModel | undefined {
  if (value == null) return undefined
  if (typeof value === 'object' && 'model' in value && typeof value.model === 'string' && value.model.trim() && 'provider' in value) {
    const { provider, model } = value
    if (provider === 'ollama') return { provider, model }
    if (provider === 'openai-compatible' && 'profileId' in value && typeof value.profileId === 'string' && value.profileId.trim())
      return { provider, model, profileId: value.profileId }
  }
  throw new Error('任务模型配置无效，请重新选择模型。')
}
