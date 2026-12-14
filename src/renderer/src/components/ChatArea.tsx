import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Message } from '../types/conversation'
import { prefersReducedMotion } from '../appearance'
import MessageBubble from './MessageBubble'
import styles from './ChatArea.module.css'
import AppIcon, { type IconName } from './AppIcon'

interface Props {
  onSuggest: (prompt: string) => void
  onReviewDocuments: () => void
  jumpTarget?: { messageId: string; requestId: number } | null
  onJumpHandled?: () => void
  projectMode?: boolean
  messages: Message[]
  isLoading: boolean
  onCopyMessage: (message: Message) => void
  onEditUserMessage: (messageId: string, content: string) => void
  onRegenerateMessage: (messageId: string) => void
}

const WelcomeScreen: React.FC<Pick<Props, 'onSuggest' | 'onReviewDocuments'> & { projectMode: boolean }> = ({ projectMode, onSuggest, onReviewDocuments }) => {
  const features: { icon: IconName; title: string; description: string; prompt?: string }[] = projectMode ? [
    { icon: 'code', title: '实现新想法', description: '把需求变成可用的代码', prompt: '请先梳理现有实现，再给出分步方案。我想添加的功能是：' },
    { icon: 'document', title: '读懂项目', description: '梳理结构，理解现有实现', prompt: '请梳理这个项目的目录结构、启动入口和核心数据流，并列出建议先读的文件。' },
    { icon: 'tasks', title: '修复与优化', description: '定位问题，完善代码细节', prompt: '请分析以下问题的可能原因，给出最小修复方案和验证步骤：' },
    { icon: 'skills', title: '一起探索', description: '讨论方案，找到下一步', prompt: '请比较几种可行的实现方案，说明各自的成本和取舍。需求是：' },
  ] : [
    { icon: 'document', title: '核对两版文档', description: '查看原文差异并导出报告' },
    { icon: 'chat', title: '整理想法', description: '总结、改写，或聊聊灵感', prompt: '请把下面的想法整理成目标、关键问题和下一步行动：' },
    { icon: 'document', title: '分析文档', description: '从资料中找到关键信息', prompt: '请总结这份资料的核心结论，标注依据和仍需核实的内容。' },
    { icon: 'code', title: '编写代码', description: '在项目中实现你的想法', prompt: '请给出可运行的代码和测试示例。我的需求是：' },
  ]

  return (
    <div className={styles.welcome}>
      <div className={styles.welcomeIcon}><AppIcon name="brand" size={52} /></div>
      <h1 className={styles.welcomeTitle}>{projectMode ? '想在项目里做些什么？' : '今天想做些什么？'}</h1>
      <p className={styles.welcomeSubtitle}>选择一个起点，或直接在下方输入你的需求</p>
      <div className={styles.features}>
        {features.map(feature => (
          <button type="button" className={styles.feature} key={feature.title} onClick={() => feature.prompt ? onSuggest(feature.prompt) : onReviewDocuments()} title={feature.prompt ? '将建议添加到输入框' : '打开文档核对'}>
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
  onReviewDocuments,
  jumpTarget,
  onJumpHandled,
  projectMode = false,
  messages,
  isLoading,
  onCopyMessage,
  onEditUserMessage,
  onRegenerateMessage,
}) => {
  const bottomRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const previousSnapshotRef = useRef<{
    length: number
    lastMessageId: string | null
    lastMessageRole: Message['role'] | null
  }>({
    length: 0,
    lastMessageId: null,
    lastMessageRole: null,
  })
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const messageNodes = useRef(new Map<string, HTMLDivElement>())
  const [highlighted, setHighlighted] = useState<string | null>(null)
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

  useEffect(() => {
    if (jumpTarget) return
    const previousSnapshot = previousSnapshotRef.current
    const lastMessage = messages[messages.length - 1]
    const hasNewMessage = messages.length > previousSnapshot.length
    const appendedMessages = hasNewMessage
      ? messages.slice(previousSnapshot.length)
      : []
    const hasNewUserMessage = appendedMessages.some((message) => message.role === 'user')

    if (hasNewUserMessage) {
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

    previousSnapshotRef.current = {
      length: messages.length,
      lastMessageId: lastMessage?.id ?? null,
      lastMessageRole: lastMessage?.role ?? null,
    }

    updateScrollState()
  }, [messages, isLoading, updateScrollState, jumpTarget])

  useEffect(() => {
    if (!jumpTarget || handledJump.current === jumpTarget.requestId) return
    const node = messageNodes.current.get(jumpTarget.messageId)
    if (!node) return // Wait for lazily loaded conversation messages.
    handledJump.current = jumpTarget.requestId
    node.scrollIntoView({ behavior: 'auto', block: 'center' })
    setHighlighted(jumpTarget.messageId)
    updateScrollState()
    previousSnapshotRef.current = { length: messages.length, lastMessageId: messages.at(-1)?.id ?? null, lastMessageRole: messages.at(-1)?.role ?? null }
    onJumpHandled?.()
  }, [jumpTarget, messages, onJumpHandled, updateScrollState])

  useEffect(() => {
    if (!highlighted) return
    const timer = setTimeout(() => setHighlighted(null), 3500)
    return () => clearTimeout(timer)
  }, [highlighted])

  return (
    <div className={styles.container}>
      <div ref={scrollRef} className={styles.scroll} onScroll={updateScrollState}>
        {messages.length === 0 ? (
          isLoading ? <div role="status" className={styles.welcome}>正在加载对话…</div> : <WelcomeScreen projectMode={projectMode} onSuggest={onSuggest} onReviewDocuments={onReviewDocuments} />
        ) : (
          <div className={styles.messages}>
            {(() => {
              const lastUserIdx = messages.reduce((acc, m, i) => m.role === 'user' ? i : acc, -1)
              const lastAiIdx = messages.reduce((acc, m, i) => m.role === 'assistant' ? i : acc, -1)
              return messages.map((msg, idx) => (
                <div key={msg.id} data-message-id={msg.id} className={`${styles.messageAnchor} ${highlighted === msg.id ? styles.searchMatch : ''}`} ref={node => { if (node) messageNodes.current.set(msg.id, node); else messageNodes.current.delete(msg.id) }}>
                <MessageBubble
                  message={msg}
                  isLoading={isLoading}
                  isLast={msg.role === 'user' ? idx === lastUserIdx : idx === lastAiIdx}
                  onCopy={onCopyMessage}
                  onEdit={onEditUserMessage}
                  onRegenerate={onRegenerateMessage}
                />
                </div>
              ))
            })()}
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
