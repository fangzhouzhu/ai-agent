import { stripOpenClawConversationMetadata, wechatReplyText } from '../../../shared/openclawMessages'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  OpenClawGatewayState,
  WechatBotMessage,
  WechatBotStatus,
} from '../../../preload/index'
import type { Message } from '../types/conversation'
import { prefersReducedMotion } from '../appearance'
import MessageBubble from './MessageBubble'
import { FormButton } from './FormField'
import styles from './WechatBotPanel.module.css'

const statusLabel: Record<WechatBotStatus['status'], string> = {
  idle: '未绑定',
  waiting_scan: '等待扫码',
  bound: '已绑定',
  error: '异常',
  unbound: '已解绑',
}

interface Props {
  onOpenSettings: () => void
}

function toChatMessage(message: WechatBotMessage): Message | null {
  if (message.role === 'system') return null

  return {
    id: message.id,
    role: message.role,
    content: message.text,
    toolCalls: message.toolCalls,
    toolResults: message.toolResults,
    modelInfo: message.modelInfo,
    durationMs: message.durationMs,
    isStreaming: message.isStreaming,
    isError: message.status === 'error',
  }
}

function shouldShowGatewayRestart(
  status: WechatBotStatus | null,
  gatewayState: OpenClawGatewayState | null
): boolean {
  if (!gatewayState) return false
  if (gatewayState.installing) return false
  if (gatewayState.lastError) return true

  return status?.status === 'bound' && gatewayState.running === false
}

function isGatewaySystemMessage(message: WechatBotMessage): boolean {
  return (
    message.role === 'system' &&
    message.source === 'system' &&
    /openclaw gateway|gateway did not become healthy|gateway exited/i.test(message.text)
  )
}

const WechatBotPanel: React.FC<Props> = ({ onOpenSettings }) => {
  const [status, setStatus] = useState<WechatBotStatus | null>(null)
  const [messages, setMessages] = useState<WechatBotMessage[]>([])
  const [gatewayState, setGatewayState] = useState<OpenClawGatewayState | null>(null)
  const [isRestartingGateway, setIsRestartingGateway] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [loadRevision, setLoadRevision] = useState(0)
  const [awayFromLatest, setAwayFromLatest] = useState(false)
  const chatRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let disposed = false

    const load = async () => {
      const [nextStatus, nextMessages, nextGatewayState] = await Promise.all([
        window.electronAPI.getWechatBotStatus(),
        window.electronAPI.listWechatBotMessages(),
        window.electronAPI.getOpenClawGatewayState(),
      ])

      if (disposed) return
      setStatus(nextStatus)
      setMessages(nextMessages)
      setGatewayState(nextGatewayState)
    }

    void load().catch(error => {
      if (!disposed) setLoadError(error instanceof Error ? error.message : '无法读取微信消息。')
    })

    const timer = window.setInterval(() => {
      void window.electronAPI
        .getOpenClawGatewayState()
        .then((nextGatewayState) => {
          if (!disposed) {
            setGatewayState(nextGatewayState)
          }
        })
        .catch(() => {})
    }, 5000)

    const remove = window.electronAPI.onWechatBotUpdate((data) => {
      setStatus(data.status)
      setMessages(data.messages)
    })

    return () => {
      disposed = true
      window.clearInterval(timer)
      remove()
    }
  }, [loadRevision])

  useLayoutEffect(() => {
    const chat = chatRef.current
    if (chat && !awayFromLatest) chat.scrollTop = chat.scrollHeight
  }, [messages, awayFromLatest])

  const isBound = status?.status === 'bound'
  const showRestartGateway = shouldShowGatewayRestart(status, gatewayState)
  const gatewayErrorText = gatewayState?.lastError || 'OpenClaw gateway 当前未正常运行。'
  const displayMessages = useMemo(
    () => messages
      .map((message) => message.role === 'user'
        ? { ...message, text: stripOpenClawConversationMetadata(message.text) }
        : message.role === 'assistant'
          ? { ...message, text: wechatReplyText(message.text) }
          : message)
      .filter((message) => (message.role !== 'user' || message.text.trim()) && !isGatewaySystemMessage(message) && message.text !== '已刷新微信 ClawBot 绑定二维码'),
    [messages]
  )
  const renderedMessages = useMemo(
    () =>
      displayMessages.map((message) => ({
        raw: message,
        chat: toChatMessage(message),
      })),
    [displayMessages]
  )

  const gatewayStatus = useMemo(() => {
    if (!gatewayState) {
      return {
        tone: 'neutral' as const,
        title: '网关状态未知',
        text: '正在读取 OpenClaw gateway 状态。',
      }
    }

    if (gatewayState.installing) {
      return {
        tone: 'warn' as const,
        title: '网关环境安装中',
        text: 'OpenClaw 运行时正在准备，请稍候。',
      }
    }

    if (gatewayState.lastError) {
      return {
        tone: 'error' as const,
        title: '网关异常',
        text: gatewayErrorText,
      }
    }

    if (gatewayState.running) {
      return {
        tone: 'ok' as const,
        title: '网关运行中',
        text: gatewayState.runtimeReady
          ? 'OpenClaw gateway 已正常运行，可接收微信消息转发。'
          : 'OpenClaw gateway 已启动，运行时仍在准备。',
      }
    }

    return {
      tone: 'warn' as const,
      title: isBound ? '网关未运行' : '等待绑定后启动网关',
      text: isBound
        ? '微信已绑定，但 OpenClaw gateway 当前未运行。'
        : '完成微信 ClawBot 绑定后会自动启动 OpenClaw gateway。',
    }
  }, [gatewayErrorText, gatewayState, isBound])

  const lastUserIdx = useMemo(
    () => renderedMessages.reduce((acc, item, index) => (item.chat?.role === 'user' ? index : acc), -1),
    [renderedMessages]
  )
  const lastAiIdx = useMemo(
    () => renderedMessages.reduce((acc, item, index) => (item.chat?.role === 'assistant' ? index : acc), -1),
    [renderedMessages]
  )

  return (
    <div className={styles.container}>
      <header className={styles.topbar}>
        <div className={styles.headerMain}>
          <div className={styles.headerInfo}>
            <h2>微信 ClawBot</h2>
          </div>
          <div className={styles.headerActions}>
            {(isBound || gatewayState?.installing || gatewayState?.lastError) && <div
              className={`${styles.gatewayInline} ${
                gatewayStatus.tone === 'ok'
                  ? styles.gatewayInlineOk
                  : gatewayStatus.tone === 'error'
                    ? styles.gatewayInlineError
                    : gatewayStatus.tone === 'warn'
                      ? styles.gatewayInlineWarn
                      : styles.gatewayInlineNeutral
              }`}
              title={gatewayStatus.text}
            >
              <div className={styles.gatewayInlineMain}>
                <span className={styles.gatewayInlineLabel}>网关</span>
                <span className={styles.gatewayInlineTitle}>{gatewayStatus.title}</span>
                <span className={styles.gatewayInlineText}>{gatewayStatus.text}</span>
              </div>
              {showRestartGateway && (
                <button
                  className={`${styles.sendBtn} ${styles.restartBtn} ${styles.gatewayInlineBtn}`}
                  disabled={isRestartingGateway}
                  onClick={async () => {
                    try {
                      setIsRestartingGateway(true)
                      const nextGatewayState = await window.electronAPI.restartOpenClawGateway()
                      setGatewayState(nextGatewayState)
                    } catch (error) {
                      setGatewayState((current) => ({
                        running: false,
                        installing: current?.installing ?? false,
                        runtimeReady: current?.runtimeReady ?? false,
                        logs: current?.logs ?? [],
                        lastError: error instanceof Error ? error.message : '重启 OpenClaw gateway 失败',
                      }))
                    } finally {
                      setIsRestartingGateway(false)
                    }
                  }}
                >
                  {isRestartingGateway ? '重启中...' : '重启'}
                </button>
              )}
            </div>}
            <span className={`${styles.badge} ${isBound ? styles.badgeOn : ''}`}>
              {status ? statusLabel[status.status] : loadError ? '读取失败' : '正在连接'}
            </span>
            {(!status || isBound || renderedMessages.length > 0) && <button className={styles.settingsBtn} onClick={onOpenSettings}>
              绑定设置
            </button>}
          </div>
        </div>
        <p className={styles.headerDesc}>
          查看来自微信 ClawBot 的消息与 Sage 回复。
        </p>
      </header>

      <main ref={chatRef} className={styles.chatArea} onScroll={event => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
        setAwayFromLatest(scrollHeight - scrollTop - clientHeight > 48)
      }}>
        {loadError && <div className={styles.emptyState}>
          <div className={styles.emptyTitle} role="alert">无法同步微信消息</div>
          <p className={styles.emptyText}>{loadError}</p>
          <FormButton className={styles.emptyAction} onClick={() => { setLoadError(''); setLoadRevision(value => value + 1) }}>重试</FormButton>
        </div>}
        {renderedMessages.length === 0 && !loadError ? (
          <div className={styles.emptyState}>
            <div className={styles.emptyTitle}>{!status ? '正在读取微信状态…' : isBound ? '等待微信消息' : '绑定微信 ClawBot'}</div>
            {status && <p className={styles.emptyText}>{isBound ? '在微信中发起对话后，消息会自动显示在这里。' : '扫码绑定后，可以在这里查看微信消息和回复。'}</p>}
            {status && !isBound && <FormButton variant="primary" className={styles.emptyAction} onClick={onOpenSettings}>绑定设置</FormButton>}
          </div>
        ) : renderedMessages.length > 0 && (
          <div className={styles.messages}>
            {renderedMessages.map(({ raw, chat }, index) => {
              if (!chat) {
                return (
                  <div key={raw.id} className={styles.systemRow}>
                    <div
                      className={`${styles.systemBubble} ${
                        raw.status === 'error' ? styles.systemBubbleError : ''
                      }`}
                    >
                      {raw.text}
                    </div>
                  </div>
                )
              }

              return (
                <MessageBubble
                  key={chat.id}
                  message={chat}
                  isLoading={Boolean(chat.isStreaming)}
                  isLast={chat.role === 'user' ? index === lastUserIdx : index === lastAiIdx}
                  readOnly
                  onCopy={async (message) => {
                    try {
                      await navigator.clipboard.writeText(message.content)
                    } catch (error) {
                      console.error('复制微信消息失败', error)
                    }
                  }}
                  onEdit={() => {}}
                  onRegenerate={() => {}}
                />
              )
            })}
          </div>
        )}
      </main>

      {awayFromLatest && renderedMessages.length > 0 && <div className={styles.latestAction}>
        <FormButton variant="outline" onClick={() => {
          const chat = chatRef.current
          chat?.scrollTo({ top: chat.scrollHeight, behavior: prefersReducedMotion() ? 'instant' : 'smooth' })
        }}>查看最新消息</FormButton>
      </div>}
    </div>
  )
}

export default WechatBotPanel
