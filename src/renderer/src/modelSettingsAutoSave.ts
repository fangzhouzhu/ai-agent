import type { ModelRouteConfig } from './modelSettings'

export type ModelSaveState = { status: 'idle' | 'saving' | 'saved' | 'error'; error?: string }

export function createModelSettingsAutoSave(options: {
  persist: (config: ModelRouteConfig) => Promise<ModelRouteConfig>
  onDraft: (config: ModelRouteConfig) => void
  onSaved: (config: ModelRouteConfig) => void
  onState: (state: ModelSaveState) => void
}) {
  let revision = 0
  let pending: ModelRouteConfig | null = null
  let queue: Promise<void> = Promise.resolve()
  const save = (config: ModelRouteConfig): Promise<void> => {
    const version = ++revision
    pending = config
    options.onDraft(config)
    options.onState({ status: 'saving' })
    queue = queue.then(async () => {
      try {
        const saved = await options.persist(config)
        options.onSaved(saved)
        if (version !== revision) return
        pending = null
        options.onDraft(saved)
        options.onState({ status: 'saved' })
      } catch (error) {
        if (version === revision) options.onState({ status: 'error', error: error instanceof Error ? error.message : '自动保存失败，请重试。' })
      }
    })
    return queue
  }
  return { save, retry: () => pending ? save(pending) : queue, flush: () => queue, pending: () => pending }
}
