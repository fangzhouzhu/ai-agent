import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import type { ToolApprovalRequest } from './ToolExecutor'
import { runWithSignal } from './async'

type Pending = {
  ownerId: number
  event: import('../../preload').ChatToolApprovalRequestEvent
  resolve: (approved: boolean) => void
}
const pending = new Map<string, Pending>()

// Replay on the same event channel so cancellations stay ordered with requests.
export function replayApprovals(owner: WebContents, conversationId?: string): boolean {
  let found = false
  for (const item of pending.values()) {
    if (item.ownerId !== owner.id || (conversationId && item.event.conversationId !== conversationId)) continue
    owner.send('chat:tool-approval-request', item.event)
    found = true
  }
  return found
}

export function requestApproval(request: ToolApprovalRequest, options: {
  webContents: WebContents
  conversationId: string
  source?: { title: string; project?: string; root?: string; runId: string }
  signal?: AbortSignal
}): Promise<boolean> {
  return runWithSignal(async signal => {
    signal.throwIfAborted()
    if (options.webContents.isDestroyed()) throw new Error('确认窗口已关闭')
    const requestId = randomUUID()
    let finish: (approved: boolean) => void = () => {}
    const result = new Promise<boolean>(resolve => { finish = resolve })
    const cancel = () => finish(false)
    const event = {
      requestId, source: options.source, conversationId: options.conversationId,
      toolName: request.toolName, input: request.args, policy: request.policy, preview: request.preview,
    }
    pending.set(requestId, { event, ownerId: options.webContents.id, resolve: finish })
    signal.addEventListener('abort', cancel, { once: true })
    options.webContents.once('destroyed', cancel)
    try {
      options.webContents.send('chat:tool-approval-request', event)
      return await result
    } finally {
      pending.delete(requestId)
      if (!options.webContents.isDestroyed()) options.webContents.send('chat:tool-approval-cancelled', requestId)
      signal.removeEventListener('abort', cancel)
      options.webContents.removeListener('destroyed', cancel)
    }
  }, { signal: options.signal, timeoutMs: ['generate_pptx','generate_pdf'].includes(request.toolName) ? undefined : 300_000, label: '等待工具确认' })
}

export function resolveApproval(requestId: string, approved: boolean, ownerId: number,
  source?: { conversationId: string; runId: string }): boolean {
  const item = pending.get(requestId)
  if (!item || item.ownerId !== ownerId) return false
  if (source && (item.event.conversationId !== source.conversationId || (item.event.source?.runId ?? requestId) !== source.runId)) return false
  pending.delete(requestId)
  item.resolve(approved)
  return true
}

export function resolveConversationApprovals(conversationId: string, approved: boolean): void {
  for (const [id, item] of pending) {
    if (item.event.conversationId !== conversationId) continue
    pending.delete(id)
    item.resolve(approved)
  }
}
