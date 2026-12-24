import React, { createContext, lazy, Suspense, useContext, useState } from 'react'
import type { Message } from '../types/conversation'
import styles from './OpenUISurface.module.css'

export type Surface = { messageId: string; key: string; title: string; code: string }
export type UIRequest = { surface: Surface } | { url: string }
export type Fields = Record<string, unknown>
export const UIMessage = createContext<Pick<Message, 'id' | 'openUIState' | 'isStreaming'> & { version?: number } | null>(null)
export const UIHost = createContext<{
  open: (surface: Surface) => void
  source?: (url: string) => void
  save: (surface: Surface, state: Fields) => void
} | null>(null)

const Runtime = lazy(() => {
  // react-lang 1.4.2 auto-mounts a CDN-backed inspector in dev. Sage owns keyboard shortcuts
  // and must also work offline. Set the upstream guard before loading any OpenUI module.
  Reflect.set(globalThis, Symbol.for('openui.devtools.autoMount'), true)
  return import('./OpenUIRuntime')
})

export function Fallback({ code }: { code: string }) {
  return <details className={styles.fallback}>
    <summary>交互内容未能显示，查看原文</summary>
    <pre>{code}</pre>
  </details>
}

class Boundary extends React.Component<{ code: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidUpdate(previous: { code: string }) {
    if (this.state.failed && previous.code !== this.props.code) this.setState({ failed: false })
  }
  render() { return this.state.failed ? <Fallback code={this.props.code} /> : this.props.children }
}

export function OpenUISurface({ code, offset = 0, panel, streaming = false }: {
  code: string; offset?: number; panel?: Surface; streaming?: boolean
}) {
  const message = useContext(UIMessage)
  const [source, setSource] = useState(false)
  const title = code.match(/CardHeader\(\s*"([^"\n]{1,64})"/)?.[1] || '交互视图'
  const surface = panel ?? { code, key: (message?.version == null ? '' : 'version-' + message.version + '-') + 'block-' + offset, title, messageId: message?.id ?? '' }
  const pending = <div className={styles.pending} role="status">{streaming ? '正在生成交互内容…' : '正在加载交互组件…'}</div>
  if (code.length > 64000 || code.includes(']]>openui:') || /\b(?:Query|Mutation)\s*\(|@(?:OpenUrl|Run)\s*\(|\b(?:password|__proto__|prototype|constructor)\b/i.test(code)) {
    return <Fallback code={code} />
  }
  if (!code.trim()) return streaming ? pending : <Fallback code={code} />
  return <section className={styles.shell} aria-label={title} data-panel={!!panel}>
    <Boundary code={code}>
      <Suspense fallback={pending}>
        <Runtime surface={surface} panel={!!panel} streaming={streaming} />
      </Suspense>
    </Boundary>
    {panel && <details onToggle={event => setSource(event.currentTarget.open)}>
      <summary>OpenUI 源码</summary>{source && <pre>{code}</pre>}
    </details>}
  </section>
}
