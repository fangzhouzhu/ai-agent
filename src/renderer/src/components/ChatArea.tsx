import type { PreviewTarget } from '../../../shared/preview'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Message } from '../types/conversation'
import type { ImageAttachment } from '../../../preload'
import { prefersReducedMotion } from '../appearance'
import { PAGE_SIZE, useMessagePages } from './useMessagePages'
import ConversationTimeline from './ConversationTimeline'
import MessageBubble from './MessageBubble'
import styles from './ChatArea.module.css'
import AppIcon from './AppIcon'

interface Props {
  conversationId?: string | null
  projectMode?: boolean
  awaitingApproval?: boolean
  hasOlder?: boolean
  onLoadOlder?: (target?: string) => Promise<void>
  jumpTarget?: { messageId: string; requestId: number } | null
  onJumpHandled?: () => void
  messages: Message[]
  isLoading: boolean
  isGenerating?: boolean
  onToggleBookmark: (id: string) => void
  onCopyMessage: (message: Message) => void
  onEditUserMessage: (messageId: string, content: string) => void | Promise<void | boolean>
  onRegenerateMessage: (messageId: string) => void
  onCheckpoint?: (command: '/resume' | '/checkpoint' | '/discard') => void
  onAttachmentsReuse?: (attachments: ImageAttachment[]) => void
  onPreviewFile?: (change: PreviewTarget) => void
}

const ChatArea: React.FC<Props> = ({
  conversationId,
  projectMode,
  awaitingApproval,
  jumpTarget,
  hasOlder: hasOlderOnDisk,
  onLoadOlder,
  onJumpHandled,
  messages: history,
  isLoading,
  isGenerating,
  onToggleBookmark,
  onCopyMessage,
  onEditUserMessage,
  onRegenerateMessage,
  onCheckpoint,
  onAttachmentsReuse,
  onPreviewFile,
}) => {
  const [recovery, setRecovery] = useState<{ id: string; action: Message['checkpoint'] }>()
  const latest = history.at(-1)?.id
  useEffect(() => {
    if (!conversationId || !projectMode || !latest || isLoading || !window.electronAPI.projects?.checkpoint) return
    let current = true
    void window.electronAPI.projects.checkpoint(conversationId).then(action => {
      if (current) setRecovery({ id: latest, action })
    }).catch(() => { if (current) setRecovery({ id: latest, action: 'review' }) })
    return () => { current = false }
  }, [conversationId, projectMode, latest, isLoading])
  // Keep memoized bubbles stable while their event handlers see the latest
  // conversation state, including edits and a newly selected preview target.
  const actions = useRef({ onEditUserMessage, onRegenerateMessage, onPreviewFile, onCopyMessage, onAttachmentsReuse })
  useLayoutEffect(() => {
    actions.current = { onEditUserMessage, onRegenerateMessage, onPreviewFile, onCopyMessage, onAttachmentsReuse }
  })
  const edit = useCallback((id: string, text: string) => actions.current.onEditUserMessage(id, text), [])
  const regenerate = useCallback((id: string) => actions.current.onRegenerateMessage(id), [])
  const copy = useCallback((message: Message) => actions.current.onCopyMessage(message), [])
  const preview = useCallback((change: PreviewTarget) => actions.current.onPreviewFile?.(change), [])
  const reuse = useCallback((images: ImageAttachment[]) => actions.current.onAttachmentsReuse?.(images), [])
  const [hiddenCount, setHiddenCount] = useState(() => Math.max(0, history.length - PAGE_SIZE))
  const searchIndex = jumpTarget ? history.findIndex(message => message.id === jumpTarget.messageId) : -1
  const start = searchIndex >= 0 ? Math.min(searchIndex, hiddenCount) : hiddenCount
  const messages = React.useMemo(() => start ? history.slice(start) : history, [history, start])
  const hasOlder = start > 0 || hasOlderOnDisk

  useLayoutEffect(() => {
    if (start < hiddenCount) setHiddenCount(start)
  }, [start, hiddenCount])

  const bottomRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const streamingId = useRef<string>()
  const previousLength = useRef(0)
  const previousFirst = useRef<string>()
  const anchor = useRef<{ id: string; top: number }>()
  const previousTop = useRef(0)
  const loadingHistory = useRef(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const attemptedSearch = useRef<number>()
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const messageNodes = useRef(new Map<string, HTMLDivElement>())
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [timelineTarget, setTimelineTarget] = useState<string | null>(null)
  const { listRef, pages } = useMessagePages(scrollRef, messages)
  const targetId = jumpTarget?.messageId ?? timelineTarget ?? highlighted
  const targetPage = targetId ? Math.floor(messages.findIndex(m => m.id === targetId) / PAGE_SIZE) : -1
  const prependedCount = previousFirst.current && previousFirst.current !== messages[0]?.id
    ? messages.findIndex(message => message.id === previousFirst.current) : 0
  const anchorPage = anchor.current ? Math.floor(messages.findIndex(message => message.id === anchor.current?.id) / PAGE_SIZE) : -1
  const handledJump = useRef<number | null>(null)

  const updateScrollState = useCallback(() => {
    const container = scrollRef.current
    if (!container) return

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight
    const nearBottom = distanceFromBottom < 48

    isNearBottomRef.current = nearBottom
    setShowScrollToBottom(messages.length > 0 && !nearBottom)
  }, [messages.length])

  // Don't move a tool result out from under keyboard focus or a text selection.
  const readingDetails = useCallback(() => {
    const container = scrollRef.current
    if (!container) return false
    const selection = window.getSelection()
    return (container.contains(document.activeElement) && !!document.activeElement?.closest('details[open]'))
      || Boolean(selection && !selection.isCollapsed && container.contains(selection.anchorNode))
  }, [])

  // A verified answer can arrive in one chunk, just before or at completion.
  // Keep the beginning in view instead of skipping a screenful of new text.
  const keepAnswerStart = useCallback((container: HTMLElement) => {
    if (container.scrollHeight - container.scrollTop <= container.clientHeight * 2) return false
    const bodies = container.querySelectorAll('.markdown-body')
    const body = bodies[bodies.length - 1]
    if (!body || body.closest<HTMLElement>('[data-message-id]')?.dataset.messageId !== streamingId.current) return false
    const start = body.getBoundingClientRect().top - container.getBoundingClientRect().top
    container.scrollTop += Math.max(0, start - container.clientHeight * 0.2)
    updateScrollState()
    return true
  }, [updateScrollState])

  // Batched Markdown can change height between message updates.
  const usedTools = Boolean(messages.at(-1)?.toolCalls?.length)
  const followStream = useCallback(() => {
    const container = scrollRef.current
    if (!container || !isNearBottomRef.current || jumpTarget || readingDetails()) return
    if (usedTools && keepAnswerStart(container)) return
    container.scrollTop = container.scrollHeight
  }, [jumpTarget, readingDetails, keepAnswerStart, usedTools])

  const rememberAnchor = useCallback(() => {
    const container = scrollRef.current
    if (!container) return
    const viewTop = container.getBoundingClientRect().top
    const firstVisible = Array.from(container.querySelectorAll<HTMLElement>('[data-message-id]')).find(node =>
      node.getBoundingClientRect().bottom > viewTop)
    if (firstVisible) anchor.current = { id: firstVisible.dataset.messageId!, top: firstVisible.getBoundingClientRect().top }
  }, [])

  const loadOlder = useCallback(async (target?: string) => {
    if (loadingHistory.current) return
    rememberAnchor()
    if (!target && start > 0) {
      setHiddenCount(Math.max(0, start - PAGE_SIZE))
      return
    }
    if (!onLoadOlder || !hasOlderOnDisk || loadingHistory.current) return
    setHiddenCount(0)
    loadingHistory.current = true
    setHistoryBusy(true)
    setHistoryError('')
    try {
      await onLoadOlder(target)
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '加载历史消息失败')
      if (target) onJumpHandled?.()
    } finally {
      loadingHistory.current = false
      setHistoryBusy(false)
    }
  }, [onLoadOlder, hasOlderOnDisk, start, rememberAnchor, onJumpHandled])

  const handleScroll = () => {
    const container = scrollRef.current
    if (!container) return
    updateScrollState()
    const top = container.scrollTop
    rememberAnchor()
    const upward = top < previousTop.current
    previousTop.current = top
    if (upward && top <= 64 && !jumpTarget && !historyError) void loadOlder()
  }

  useEffect(() => {
    if (!jumpTarget || targetPage >= 0 || historyBusy || !messages.length ||
        attemptedSearch.current === jumpTarget.requestId) return
    attemptedSearch.current = jumpTarget.requestId
    if (!hasOlder) onJumpHandled?.()
    else void loadOlder(jumpTarget.messageId)
  }, [jumpTarget, targetPage, historyBusy, messages.length, hasOlder, loadOlder, onJumpHandled])

  const handleScrollToBottom = useCallback(() => {
    bottomRef.current?.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'end' })
  }, [])

  useLayoutEffect(() => {
    const first = messages[0]?.id
    const oldFirst = previousFirst.current
    previousFirst.current = first
    const prepended = !!oldFirst && first !== oldFirst && messages.some(message => message.id === oldFirst)
    if (prepended && !jumpTarget) {
      const saved = anchor.current
      const node = saved && messageNodes.current.get(saved.id)
      if (node && scrollRef.current) {
        scrollRef.current.scrollTop += node.getBoundingClientRect().top - saved.top
      }
      previousLength.current = messages.length
      previousTop.current = scrollRef.current?.scrollTop ?? 0
      updateScrollState()
      return
    }
    if (jumpTarget) return
    const previous = previousLength.current
    previousLength.current = messages.length
    if (!messages.length) return
    const last = messages[messages.length - 1]
    const finished = last.id === streamingId.current && !last.isStreaming

    // ChatArea is keyed by conversation. Position the first non-empty render
    // before paint, including when history arrives asynchronously.
    if (previous === 0) {
      const container = scrollRef.current
      if (container) container.scrollTo({ top: container.scrollHeight, behavior: 'instant' })
    } else if (messages.length > previous && messages.slice(previous).some(message => message.role === 'user')) {
      isNearBottomRef.current = true
      bottomRef.current?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'instant' : 'smooth',
        block: 'end',
      })
    } else if (isNearBottomRef.current && !readingDetails()) {
      const container = scrollRef.current
      if (!(finished && container && keepAnswerStart(container))) {
        bottomRef.current?.scrollIntoView({
          behavior: isLoading || finished || prefersReducedMotion() ? 'instant' : 'smooth',
          block: 'end',
        })
      }
    }

    streamingId.current = last.isStreaming ? last.id : undefined
    previousTop.current = scrollRef.current?.scrollTop ?? 0
    updateScrollState()
  }, [messages, isLoading, updateScrollState, jumpTarget, readingDetails, keepAnswerStart])

  useLayoutEffect(() => {
    const id = jumpTarget?.messageId ?? timelineTarget
    if (!id || (jumpTarget && handledJump.current === jumpTarget.requestId)) return
    const node = messageNodes.current.get(id)
    if (!node) return // Wait for lazily loaded conversation messages.
    node.scrollIntoView({ behavior: 'instant', block: jumpTarget ? 'center' : 'start' })
    setHighlighted(id)
    setTimelineTarget(null)
    updateScrollState()
    previousLength.current = messages.length
    if (jumpTarget) {
      handledJump.current = jumpTarget.requestId
      onJumpHandled?.()
    }
  }, [jumpTarget, timelineTarget, messages, onJumpHandled, updateScrollState])

  useEffect(() => {
    if (!highlighted) return
    const timer = setTimeout(() => setHighlighted(null), 3500)
    return () => clearTimeout(timer)
  }, [highlighted])

  const lastIndex = (role: Message['role']) => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === role) return i
    return -1
  }
  const lastUserIdx = lastIndex('user')
  const lastAiIdx = lastIndex('assistant')

  return (
    <div className={styles.container}>
      <div ref={scrollRef} className={styles.scroll} onScroll={handleScroll}
        onWheel={event => {
          if (event.deltaY < 0 && event.currentTarget.scrollTop === 0 && !jumpTarget && !historyError) void loadOlder()
        }}>
        {messages.length === 0 ? (
          <div role="status" className={styles.loading}>正在加载对话…</div>
        ) : (
          <div className={styles.messages}>
            {hasOlder && <button type="button" className={styles.loadHistory} disabled={historyBusy} onClick={() => void loadOlder()}>
              {historyBusy ? '正在加载历史消息…' : '加载更早消息'}
            </button>}
            {historyError && <p role="alert" className={styles.loadHistory}>{historyError}</p>}
            <div ref={listRef}>
              {pages.map(({ start, mounted, height }, page) => {
                const justPrepended = start < prependedCount && start >= prependedCount - PAGE_SIZE
                const visible = mounted || justPrepended || page === targetPage || page === anchorPage
                return (
                  <div key={messages[start].id} data-page={page} data-page-id={messages[start].id} style={visible ? undefined : { height, overflowAnchor: 'none' }}>
                    {visible && messages.slice(start, start + PAGE_SIZE).map((msg, offset) => (
                      <div key={msg.id} data-message-id={msg.id}
                        className={`${styles.messageAnchor} ${highlighted === msg.id ? styles.searchMatch : ''}`}
                        ref={node => {
                          if (node) messageNodes.current.set(msg.id, node)
                          else messageNodes.current.delete(msg.id)
                        }}>
                        <MessageBubble
                          message={recovery?.id === msg.id ? { ...msg, checkpoint: recovery.action } : msg}
                          projectMode={projectMode}
                          awaitingApproval={awaitingApproval}
                          isLoading={isLoading}
                          isLast={start + offset === (msg.role === 'user' ? lastUserIdx : lastAiIdx)}
                          onCopy={copy}
                          onStreamLayout={msg.isStreaming ? followStream : undefined}
                          onEdit={edit}
                          onRegenerate={regenerate}
                          onCheckpoint={onCheckpoint}
                          onAttachmentsReuse={onAttachmentsReuse && reuse}
                          onPreviewFile={onPreviewFile && preview}
                        />
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
            {isLoading && messages[messages.length - 1]?.role === 'user' && (
              <div className={styles.thinkingWrapper}>
                <div className={styles.thinkingDots}>
                  <span /><span /><span />
                </div>
              </div>
            )}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {messages.length > 0 && (
        <ConversationTimeline
          messages={messages}
          scrollRef={scrollRef}
          messageNodes={messageNodes}
          onToggleBookmark={onToggleBookmark}
          listRef={listRef}
          onJump={setTimelineTarget}
        />
      )}

      {(showScrollToBottom || isGenerating) && (
        <div className={styles.bottomControls}>
          <button
            type="button"
            className={styles.scrollToBottomBtn}
            disabled={!showScrollToBottom}
            onClick={handleScrollToBottom}
            title={showScrollToBottom ? '滚动到最新消息' : '正在处理请求'}
            aria-label={showScrollToBottom ? '滚动到最新消息' : '正在生成回复'}
            aria-description={isGenerating && showScrollToBottom ? '正在处理请求' : undefined}
          >
            {isGenerating && (
              <span className={styles.activityWave} role="img" aria-label="正在处理请求">
                <svg width="18" height="18" viewBox="0 -9 18 18" fill="currentColor" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map(i => (
                    <rect key={i} x={i * 4} y="-8" width="2" height="16" rx="1">
                      <animateTransform attributeName="transform" type="scale"
                        values="1 .2;1 1;1 .2" begin={((i - 5) * 144) + 'ms'} dur="720ms"
                        calcMode="spline" keySplines=".42 0 .58 1;.42 0 .58 1" repeatCount="indefinite" />
                    </rect>
                  ))}
                </svg>
              </span>
            )}
            {showScrollToBottom && <AppIcon name="send" size={22} className={styles.scrollToBottomIcon} />}
          </button>
        </div>
      )}
    </div>
  )
}

export default ChatArea
