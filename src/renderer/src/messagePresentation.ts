import type { Message } from './types/conversation'

// Results may arrive without an earlier tool returning (abort/error). Pair by
// tool name and occurrence so another tool's output never appears under a call.
export function pairToolRuns(calls: NonNullable<Message['toolCalls']>, results: NonNullable<Message['toolResults']>) {
  const pending = new Map<string, string[]>()
  for (const result of results) {
    const queue = pending.get(result.toolName) ?? []
    queue.push(result.result)
    pending.set(result.toolName, queue)
  }
  return calls.map(call => ({ ...call, result: pending.get(call.toolName)?.shift() }))
}

export function cleanScene(scene: string): string {
  return scene.split(/\s*[·｜|]\s*/)[0].trim()
}
