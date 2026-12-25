import type { Conversation, Message } from './types/conversation'

// A late completion can arrive after the index was reloaded or a reply was replaced.
export function finishReply(conversation: Conversation, replyId: string, update: Partial<Message>): Conversation | undefined {
  if (!conversation.loaded) return
  const index = conversation.messages.findIndex(message => message.id === replyId && message.isStreaming)
  if (index < 0) return
  const messages = conversation.messages.slice()
  messages[index] = { ...messages[index], ...update, isStreaming: false }
  return { ...conversation, messages, updatedAt: Date.now() }
}

// Retain the latest unsaved snapshot; a stale write must not clear newer errors.
export function trackConversationSave<T extends { id: string }>(
  pending: Map<string, T>, snapshot: T, save: Promise<void>,
  onSaved: (id: string) => void, onError: (id: string, error: unknown) => void,
): Promise<void> {
  pending.set(snapshot.id, snapshot)
  void save.then(() => {
    if (pending.get(snapshot.id) !== snapshot) return
    pending.delete(snapshot.id)
    onSaved(snapshot.id)
  }, error => {
    if (pending.get(snapshot.id) === snapshot) onError(snapshot.id, error)
  })
  return save
}

// Reordering requires all rows after the first changed ID, including moved messages.
export function messageDelta<T extends { id: string }>(messages: T[], previous: T[] = []) {
  let retained = 0
  const changes: T[] = []
  while (retained < messages.length && messages[retained].id === previous[retained]?.id) {
    if (messages[retained] !== previous[retained]) changes.push(messages[retained])
    retained++
  }
  const patch = retained ? { retained, anchor: messages[retained - 1].id, editCount: changes.length } : undefined
  return { changes: changes.concat(messages.slice(retained)), patch }
}
