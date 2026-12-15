import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Message } from '../types/conversation'
import type { ImageAttachment } from '../../../preload'
import { prefersReducedMotion } from '../appearance'
import { PAGE_SIZE, useMessagePages } from './useMessagePages'
import ConversationTimeline from './ConversationTimeline'
import MessageBubble from './MessageBubble'
import styles from './ChatArea.module.css'
import AppIcon, { type IconName } from './AppIcon'

interface Props {
  onSuggest: (prompt: string) => void
  jumpTarget?: { messageId: string; requestId: number } | null
  onJumpHandled?: () => void
  projectMode?: boolean
  messages: Message[]
  isLoading: boolean
  onToggleBookmark: (id: string) => void
  onCopyMessage: (message: Message) => void
  onEditUserMessage: (messageId: string, content: string) => void
  onRegenerateMessage: (messageId: string) => void
  onAttachmentsReuse?: (attachments: ImageAttachment[]) => void
}

const WelcomeScreen: React.FC<Pick<Props, 'onSuggest'> & { projectMode: boolean }> = ({ projectMode, onSuggest }) => {
  const features: { icon: IconName; title: string; description: string; prompt: string }[] = projectMode ? [
    { icon: 'code', title: '实现新想法', description: '把需求变成可用的代码', prompt: '请先梳理现有实现，再给出分步方案。我想添加的功能是：' },
    { icon: 'document', title: '读懂项目', description: '梳理结构，理解现有实现', prompt: '请梳理这个项目的目录结构、启动入口和核心数据流，并列出建议先读的文件。' },
    { icon: 'tasks', title: '修复与优化', description: '定位问题，完善代码细节', prompt: '请分析以下问题的可能原因，给出最小修复方案和验证步骤：' },
    { icon: 'skills', title: '一起探索', description: '讨论方案，找到下一步', prompt: '请比较几种可行的实现方案，说明各自的成本和取舍。需求是：' },
  ] : [
    { icon: 'chat', title: '整理想法', description: '总结、改写，或聊聊灵感', prompt: '请把下面的想法整理成目标、关键问题和下一步行动：' },
    { icon: 'document', title: '分析文档', description: '从资料中找到关键信息', prompt: '请总结这份资料的核心结论，标注依据和仍需核实的内容。' },
    { icon: 'code', title: '编写代码', description: '在项目中实现你的想法', prompt: '请给出可运行的代码和测试示例。我的需求是：' },
    { icon: 'skills', title: '完成任务', description: '让工具协助处理日常工作', prompt: '请把以下目标拆成可执行的步骤，标出优先级和完成标准：' },
  ]

  return (
    <div className={styles.welcome}>
      <div className={styles.welcomeIcon}><AppIcon name="brand" size={52} /></div>
      <h1 className={styles.welcomeTitle}>{projectMode ? '想在项目里做些什么？' : '今天想做些什么？'}</h1>
      <p className={styles.welcomeSubtitle}>选择一个起点，或直接在下方输入你的需求</p>
      <div className={styles.features}>
        {features.map(feature => (
          <button type="button" className={styles.feature} key={feature.title} onClick={() => onSuggest(feature.prompt)} title="将建议添加到输入框">
            <span className={styles.featureIcon}><AppIcon name={feature.icon} size={19} /></span>
            <span className={styles.featureCopy}><strong>{feature.title}</strong><span>{feature.description}</span></span>
            <AppIcon name="arrow" size={16} className={styles.featureArrow} />
          </button>
        ))}
      </div>
    </div>
  )
}

const ChatArea: React.FC<Props> = ({
  onSuggest,
  jumpTarget,
  onJumpHandled,
  projectMode = false,
  messages,
  isLoading,
  onToggleBookmark,
  onCopyMessage,
  onEditUserMessage,
  onRegenerateMessage,
  onAttachmentsReuse,
}) => {
  const bottomRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const previousLength = useRef(0)
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const messageNodes = useRef(new Map<string, HTMLDivElement>())
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [timelineTarget, setTimelineTarget] = useState<string | null>(null)
  const { listRef, pages } = useMessagePages(scrollRef, messages.length)
  const targetId = jumpTarget?.messageId ?? timelineTarget ?? highlighted
  const targetPage = targetId ? Math.floor(messages.findIndex(m => m.id === targetId) / PAGE_SIZE) : -1
  const handledJump = useRef<number | null>(null)

  const updateScrollState = useCallback(() => {
    const container = scrollRef.current
    if (!container) return

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight
    const nearBottom = distanceFromBottom < 120

    isNearBottomRef.current = nearBottom
    setShowScrollToBottom(messages.length > 0 && !nearBottom)
  }, [messages.length])

  const handleScrollToBottom = useCallback(() => {
    bottomRef.current?.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'end' })
  }, [])

  useLayoutEffect(() => {
    if (jumpTarget) return
    const previous = previousLength.current
    previousLength.current = messages.length
    if (!messages.length) return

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
    } else if (isNearBottomRef.current) {
      bottomRef.current?.scrollIntoView({
        behavior: isLoading || prefersReducedMotion() ? 'instant' : 'smooth',
        block: 'end',
      })
    }

    updateScrollState()
  }, [messages, isLoading, updateScrollState, jumpTarget])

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
      <div ref={scrollRef} className={styles.scroll} onScroll={updateScrollState}>
        {messages.length === 0 ? (
          isLoading ? <div role="status" className={styles.welcome}>正在加载对话…</div> : <WelcomeScreen projectMode={projectMode} onSuggest={onSuggest} />
        ) : (
          <div ref={listRef} className={styles.messages}>
            {pages.map(({ start, mounted, height }, page) => {
              const visible = mounted || page === targetPage
              return (
                <div key={start} data-page={page} style={visible ? undefined : { height, overflowAnchor: 'none' }}>
                  {visible && messages.slice(start, start + PAGE_SIZE).map((msg, offset) => (
                    <div key={msg.id} data-message-id={msg.id}
                      className={`${styles.messageAnchor} ${highlighted === msg.id ? styles.searchMatch : ''}`}
                      ref={node => {
                        if (node) messageNodes.current.set(msg.id, node)
                        else messageNodes.current.delete(msg.id)
                      }}>
                      <MessageBubble
                        message={msg}
                        isLoading={isLoading}
                        isLast={start + offset === (msg.role === 'user' ? lastUserIdx : lastAiIdx)}
                        onCopy={onCopyMessage}
                        onEdit={onEditUserMessage}
                        onRegenerate={onRegenerateMessage}
                        onAttachmentsReuse={onAttachmentsReuse}
                      />
                    </div>
                  ))}
                </div>
              )
            })}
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

      {showScrollToBottom && (
        <button
          type="button"
          className={styles.scrollToBottomBtn}
          onClick={handleScrollToBottom}
          title="滚动到最新消息"
          aria-label="滚动到最新消息"
        >
          <AppIcon name="send" size={24} className={styles.scrollToBottomIcon} />
        </button>
      )}
    </div>
  )
}

export default ChatArea
