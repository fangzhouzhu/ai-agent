export type ReplyContext = {
  historyCount: number
  attachments: string[]
  knowledge: string[]
  traceId: string
}
export type ReplyVersion = {
  context?: ReplyContext
  skill?: string
  toolCount?: number
  prompt: string
  content: string
  model?: string
  savedAt: number
}
