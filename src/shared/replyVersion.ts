export type ReplyContext = {
  historyCount: number
  attachments: string[]
  knowledge: string[]
  traceId: string
}
export type ReplyVersion = {
  answerView?: import('./answerView').AnswerView;
  context?: ReplyContext
  skill?: string
  toolCount?: number
  prompt: string
  content: string
  model?: string
  savedAt: number
}
