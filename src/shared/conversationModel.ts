// Only store identifiers. Resolve the current credentials in the main process.
export type ConversationModel =
  | { provider: 'ollama'; model: string }
  | { provider: 'openai-compatible'; model: string; profileId: string }
