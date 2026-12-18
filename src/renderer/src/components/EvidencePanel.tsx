import React from 'react'
import { createPortal } from 'react-dom'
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

const CitationMark: React.FC<{ index: number }> = ({ index }) => {
  const { sources, activeKey, toggle } = React.useContext(CitationContext)
  const source = sources.find(item => item.index === index)
  if (!source) return <span>[{index}]</span>
  const isActive = activeKey === sourceKey(source)
  return <button
    type="button"
    data-citation-mark
    className={`${styles.citation} ${isActive ? styles.citationActive : ''}`}
    aria-label={`查看引用 ${index} 的原文`}
    aria-expanded={isActive}
    onClick={event => toggle(source, event.currentTarget.getBoundingClientRect())}
  >{index}</button>
}

/** 将文本节点中的 [n] 替换为可点击的引用标记，保留其余节点结构。 */
export function renderWithCitations(node: React.ReactNode): React.ReactNode {
  if (typeof node === 'string') {
    const parts = node.split(/(\[\d+\])/)
    if (parts.length === 1) return node
    return parts.map((part, index) => {
      const matched = /^\[(\d+)\]$/.exec(part)
      return matched ? <CitationMark key={index} index={Number(matched[1])} /> : part
    })
  }
  if (Array.isArray(node)) return node.map(renderWithCitations)
  if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.props.children !== undefined) {
    if (node.type === 'code' || node.type === 'pre') return node
    return React.cloneElement(node, undefined, renderWithCitations(node.props.children))
  }
  return node
}

const POPOVER_WIDTH = 360
const POPOVER_GAP = 6

export function CitationPopover({ anchor, evidence, onClose }: {
  anchor: CitationAnchor
  evidence: EvidenceSnapshot
  onClose: () => void
}) {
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
        <strong>{source.source}</strong>
        {source.kbName && <span>{source.kbName}</span>}
      </div>
      <div className={styles.popoverMeta} title={source.version}>
        原文快照 · 版本 {source.version.slice(0, 8)} · {new Date(evidence.capturedAt).toLocaleString('zh-CN')}
      </div>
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
  return null
}
