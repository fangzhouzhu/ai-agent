import React from 'react'
import { createPortal } from 'react-dom'
import { sourceLabel } from '../../../shared/evidence'
import type { EvidenceSnapshot, EvidenceSource } from '../../../shared/evidence'
import styles from './EvidencePanel.module.css'

export const sourceKey = (source: EvidenceSource) => `${source.documentId}:${source.chunkId}`

export type CitationAnchor = { key: string; rect: DOMRect }

type CitationContextValue = {
  sources: EvidenceSource[]
  activeKey: string | null
  toggle: (source: EvidenceSource, rect: DOMRect) => void
}

export const CitationContext = React.createContext<CitationContextValue>({ sources: [], activeKey: null, toggle: () => {} })

/** 读取节点开头的引用编号，例如 "[1] 知识库.txt：..." 返回 1。 */
function leadingCitationIndex(children: React.ReactNode): number | null {
  const items = React.Children.toArray(children)
  let node: React.ReactNode = items[0]
  if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.type === 'p') {
    node = React.Children.toArray(node.props.children)[0]
  }
  const matched = typeof node === 'string' ? /^\[(\d+)\]\s*/.exec(node) : null
  return matched ? Number(matched[1]) : null
}

type ElementProps = { children?: React.ReactNode }

/** 把以引用编号开头的列表项整行变成链接，点击后显示对应的原文快照。 */
export const EvidenceListItem: React.FC<React.ComponentProps<'li'>> = ({ children, ...props }) => {
  const { sources, activeKey, toggle } = React.useContext(CitationContext)
  const index = leadingCitationIndex(children)
  const source = index === null ? undefined : sources.find(item => item.index === index)
  if (!source) return <li {...props}>{children}</li>

  const isActive = activeKey === sourceKey(source)
  const link = (content: React.ReactNode) => <button
    type="button"
    data-citation-mark
    className={`${styles.evidenceLink} ${isActive ? styles.evidenceLinkActive : ''}`}
    aria-label={`查看引用 ${index} 的原文`}
    aria-expanded={isActive}
    onClick={event => toggle(source, event.currentTarget.getBoundingClientRect())}
  >{content}</button>

  const items = React.Children.toArray(children)
  const [first, ...rest] = items
  let content: React.ReactNode
  if (React.isValidElement<ElementProps>(first) && first.type === 'p') {
    content = [React.cloneElement(first, {}, link(first.props.children)), ...rest]
  } else {
    content = link(children)
  }
  return <li {...props}>{content}</li>
}

const POPOVER_WIDTH = 360
const POPOVER_GAP = 6

export function CitationPopover({ anchor, evidence, onClose }: {
  anchor: CitationAnchor
  evidence: EvidenceSnapshot
  onClose: () => void
}) {
  const [problem, setProblem] = React.useState('')
  const panelRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const closeOnOutsidePress = (event: MouseEvent) => {
      const target = event.target as Element
      if (panelRef.current?.contains(target) || target.closest('[data-citation-mark]')) return
      onClose()
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const closeOnScroll = (event: Event) => {
      if (!panelRef.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('mousedown', closeOnOutsidePress)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('resize', onClose)
    window.addEventListener('scroll', closeOnScroll, true)
    return () => {
      document.removeEventListener('mousedown', closeOnOutsidePress)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('scroll', closeOnScroll, true)
    }
  }, [onClose])

  const source = evidence.sources.find(item => sourceKey(item) === anchor.key)
  if (!source) return null

  const width = Math.min(POPOVER_WIDTH, window.innerWidth - 16)
  const left = Math.min(Math.max(anchor.rect.left, 8), window.innerWidth - width - 8)
  const opensBelow = anchor.rect.bottom + POPOVER_GAP + 200 <= window.innerHeight
  return createPortal(
    <div
      ref={panelRef}
      className={styles.popover}
      style={{
        left,
        width,
        ...(opensBelow
          ? { top: anchor.rect.bottom + POPOVER_GAP }
          : { bottom: window.innerHeight - anchor.rect.top + POPOVER_GAP }),
      }}
    >
      <div className={styles.popoverHeader}>
        <span>[{source.index}]</span>
        <strong title={source.originalPath}>{sourceLabel(source, evidence.sources)}</strong>
        {source.kbName && <span>{source.kbName}</span>}
      </div>
      <div className={styles.popoverMeta} title={source.version}>
        原文快照 · 版本 {source.version.slice(0, 8)} · {new Date(evidence.capturedAt).toLocaleString('zh-CN')}
      </div>
      {source.originalPath && <button type="button" className={styles.evidenceLink} title={source.originalPath}
        onClick={async () => {
          try {
            const error = await window.electronAPI.revealInFolder(source.originalPath!)
            setProblem(error ? '无法定位原文件，请检查文件是否仍在原位置。' : '')
          } catch { setProblem('无法定位原文件，请重试。') }
        }}>定位原文件{source.updatedAt ? ' · 更新于 ' + new Date(source.updatedAt).toLocaleString('zh-CN') : ''}</button>}
      {problem && <p role="alert">{problem}</p>}
      <blockquote>{source.content}</blockquote>
      <p className={styles.note}>回答基于检索片段，未表示已通读全文。快照为回答时的原文，资料之后可能已修改或移除。</p>
    </div>,
    document.body,
  )
}

export default function EvidencePanel({ evidence }: { evidence?: EvidenceSnapshot }) {
  if (!evidence) return null
  if (evidence.mode === 'fallback') return <p className={styles.note}>本次已回退为普通回答，不代表资料中存在依据。</p>
  if (!evidence.sources.length) return <p className={styles.note}>本轮未检索到可用资料依据。</p>
  const duplicates = evidence.sources.filter(s => evidence.sources.some(other =>
    s.documentId !== other.documentId && s.source.toLowerCase() === other.source.toLowerCase()))
  if (!duplicates.length) return null
  return <div className={styles.note}>存在同名资料，请核对来源和版本。
    {duplicates.map(s => <div key={sourceKey(s)} title={s.originalPath}>[{s.index}] {sourceLabel(s, duplicates)}</div>)}
  </div>
}
