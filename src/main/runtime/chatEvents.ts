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
