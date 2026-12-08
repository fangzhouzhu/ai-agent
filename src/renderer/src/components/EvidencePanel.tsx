import type { EvidenceSnapshot } from '../../../shared/evidence'
import styles from './EvidencePanel.module.css'

export default function EvidencePanel({ evidence }: { evidence?: EvidenceSnapshot }) {
  if (!evidence) return null
  if (evidence.mode === 'fallback') return <p className={styles.note}>本次已回退为普通回答，不代表资料中存在依据。</p>
  if (!evidence.sources.length) return <p className={styles.note}>本轮未检索到可用资料依据。</p>
  return <details className={styles.panel}>
    <summary>查看依据 · {evidence.sources.length} 个片段</summary>
    <p className={styles.note}>回答基于检索片段，未表示已通读全文。以下为回答时的原文快照；资料之后可能已修改或移除。</p>
    {evidence.sources.map(source => <details key={`${source.documentId}:${source.chunkId}`} className={styles.source}>
      <summary>[{source.index}] {source.source}{source.kbName ? ` · ${source.kbName}` : ''} · {source.documentId.slice(0, 8)}</summary>
      <p className={styles.note} title={source.version}>版本 {source.version.slice(0, 8)} · {new Date(evidence.capturedAt).toLocaleString('zh-CN')}</p>
      <blockquote>{source.content}</blockquote>
    </details>)}
  </details>
}
