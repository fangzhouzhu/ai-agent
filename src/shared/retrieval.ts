export type RetrievalSettings = {
  provider: 'keyword' | 'ollama' | 'online'
  profileId?: string
  model?: string
}
