import type { WebContents } from 'electron'

// A cancelled stream can settle after a new turn has already claimed the same
// conversation. Its tokens, tool events and completion must stay with the old run.
export function bindChatEvents(
  requests: ReadonlyMap<string, { controller: AbortController }>,
  id: string,
  controller: AbortController,
  target: Pick<WebContents, 'send' | 'isDestroyed'>,
) {
  return (channel: string, payload: object) => {
    if (requests.get(id)?.controller !== controller || target.isDestroyed()) return
    target.send(channel, { ...payload, conversationId: id })
  }
}

// Reloading the main frame loses its stream listeners. Do not leave the next
// renderer locked out or deliver the previous stream into a different reply.
export function detachChatRuns<T extends { controller: AbortController; webContents: WebContents; project: boolean }>(
  requests: Map<string, T>, owner: WebContents, dismiss: (id: string) => void,
) {
  for (const [id, run] of requests) {
    if (run.webContents !== owner || run.controller.signal.aborted) continue
    // File operations retain their lock until their finally block has completed.
    if (!run.project) requests.delete(id)
    run.controller.abort()
    dismiss(id)
  }
}
