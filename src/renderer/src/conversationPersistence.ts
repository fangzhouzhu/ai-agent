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
