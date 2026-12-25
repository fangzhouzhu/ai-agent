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
import { PrimaryButton, FormButton } from './FormField'
import AppIcon from './AppIcon'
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

  const followStream = React.useCallback(() => {
    const chat = chatRef.current
    if (chat && !awayFromLatest) chat.scrollTop = chat.scrollHeight
  }, [awayFromLatest])
  useLayoutEffect(followStream, [messages, followStream])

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
  const hasGatewayWarning = Boolean(gatewayState?.installing || gatewayState?.lastError || showRestartGateway)
  const showHeaderSettings = !status || isBound || renderedMessages.length > 0

  async function restartGateway() {
    setIsRestartingGateway(true)
    try {
      setGatewayState(await window.electronAPI.restartOpenClawGateway())
    } catch (error) {
      setGatewayState(current => ({
        running: false,
        installing: current?.installing ?? false,
        runtimeReady: current?.runtimeReady ?? false,
        logs: current?.logs ?? [],
        lastError: error instanceof Error ? error.message : '重启 OpenClaw gateway 失败',
      }))
    } finally {
      setIsRestartingGateway(false)
    }
  }

  return (
    <div className={styles.container}>
      <header className={styles.topbar}>
        <div className={styles.headerMain}>
          <div className={styles.headerInfo}>
            <span className={styles.channelIcon}><AppIcon name="wechat" size={21} /></span>
            <div>
              <h1>微信 ClawBot</h1>
              <div className={styles.connection} role="status">
                <span data-bound={isBound}>{status ? statusLabel[status.status] : loadError ? '读取失败' : '正在读取绑定状态'}</span>
                {isBound && !hasGatewayWarning && <span title={gatewayStatus.text}>{gatewayStatus.title}</span>}
              </div>
            </div>
          </div>
          {showHeaderSettings && <PrimaryButton icon="settings" onClick={onOpenSettings}>绑定设置</PrimaryButton>}
        </div>
        {(hasGatewayWarning || isRestartingGateway) && <div className={styles.gateway} data-tone={gatewayStatus.tone}>
          <AppIcon name="activity" size={18} />
          <div className={styles.gatewayDetails} role="status">
            <strong>{isRestartingGateway ? '正在重启网关…' : gatewayStatus.title}</strong>
            {!isRestartingGateway && <p>{gatewayStatus.text}</p>}
          </div>
          {(showRestartGateway || isRestartingGateway) && <PrimaryButton icon="restart" aria-busy={isRestartingGateway} disabled={isRestartingGateway} onClick={() => void restartGateway()}>重启网关</PrimaryButton>}
        </div>}
      </header>

      <main ref={chatRef} className={styles.chatArea} aria-label="微信消息" tabIndex={0} onScroll={event => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
        setAwayFromLatest(scrollHeight - scrollTop - clientHeight > 48)
      }}>
        {loadError && <div className={styles.emptyState}>
          <div className={styles.emptyTitle} role="alert">无法同步微信消息</div>
          <p className={styles.emptyText}>{loadError}</p>
          <FormButton className={styles.emptyAction} onClick={() => { setLoadError(''); setLoadRevision(value => value + 1) }}>重试</FormButton>
        </div>}
        {renderedMessages.length === 0 && !loadError ? (
          <div className={styles.emptyState} role={status ? undefined : 'status'}>
            <AppIcon name="chat" size={26} />
            <div className={styles.emptyTitle}>{!status ? '正在读取微信状态…' : isBound ? '等待微信消息' : '绑定微信 ClawBot'}</div>
            {status && <p className={styles.emptyText}>{isBound ? '在微信中发起对话后，消息会自动显示在这里。' : '扫码绑定后，可以在这里查看微信消息和回复。'}</p>}
            {status && !isBound && !showHeaderSettings && <PrimaryButton icon="settings" className={styles.emptyAction} onClick={onOpenSettings}>绑定设置</PrimaryButton>}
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
                  onStreamLayout={followStream}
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
          chat?.focus({ preventScroll: true })
          chat?.scrollTo({ top: chat.scrollHeight, behavior: prefersReducedMotion() ? 'instant' : 'smooth' })
        }}>查看最新消息</FormButton>
      </div>}
    </div>
  )
}

export default WechatBotPanel
