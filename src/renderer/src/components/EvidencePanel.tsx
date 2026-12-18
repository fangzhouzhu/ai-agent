import React from 'react'
import type { EvidenceSnapshot } from '../../../shared/evidence'
import styles from './EvidencePanel.module.css'

const sourceKey = (source: EvidenceSnapshot['sources'][number]) => `${source.documentId}:${source.chunkId}`

export default function EvidencePanel({ evidence }: { evidence?: EvidenceSnapshot }) {
  const [activeKey, setActiveKey] = React.useState<string | null>(null)
  if (!evidence) return null
  if (evidence.mode === 'fallback') return <p className={styles.note}>本次已回退为普通回答，不代表资料中存在依据。</p>
  if (!evidence.sources.length) return <p className={styles.note}>本轮未检索到可用资料依据。</p>
  const active = evidence.sources.find(source => sourceKey(source) === activeKey)
  return <div className={styles.panel}>
    <div className={styles.sources}>
      <span className={styles.label}>引用</span>
      {evidence.sources.map(source => {
        const key = sourceKey(source)
        const isActive = key === activeKey
        return <button
          key={key}
          type="button"
          className={`${styles.link} ${isActive ? styles.linkActive : ''}`}
          aria-expanded={isActive}
          onClick={() => setActiveKey(isActive ? null : key)}
        >
          <span className={styles.index}>{source.index}</span>
          <span className={styles.name}>{source.source}</span>
          {source.kbName && <span className={styles.kb}>{source.kbName}</span>}
        </button>
      })}
    </div>
    {active && <div className={styles.snapshot}>
      <div className={styles.snapshotMeta} title={active.version}>
        原文快照 · 版本 {active.version.slice(0, 8)} · {new Date(evidence.capturedAt).toLocaleString('zh-CN')}
      </div>
      <blockquote>{active.content}</blockquote>
    </div>}
    <p className={styles.note}>回答基于检索片段，未表示已通读全文。快照为回答时的原文，资料之后可能已修改或移除。</p>
  </div>
}
