import React, { useEffect, useRef, useState } from 'react'
import {
  formatReviewReport, reviewDocuments, REVIEW_ALIGNMENT_NOTICE, REVIEW_VERSION_LABELS,
  type DocumentReview, type ReviewDocument, type ReviewVersion,
} from '../../../shared/documentReview'
import AppIcon from './AppIcon'
import styles from './DocumentReviewPanel.module.css'

const versions = ['before', 'after'] as const
const pageSize = 60

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
    : fallback
}

export default function DocumentReviewPanel({ hidden }: { hidden: boolean }) {
  const [documents, setDocuments] = useState<Partial<Record<ReviewVersion, ReviewDocument>>>({})
  const [review, setReview] = useState<DocumentReview | null>(null)
  const [busy, setBusy] = useState<ReviewVersion | 'save' | null>(null)
  const [page, setPage] = useState(0)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (!hidden) heading.current?.focus()
  }, [hidden])

  const clearResult = () => {
    setReview(null)
    setPage(0)
    setSaved(false)
    setError('')
  }

  const pick = async (version: ReviewVersion) => {
    setBusy(version)
    setError('')
    try {
      const document = await window.electronAPI.documentReview.pick(version)
      if (!document) return
      setDocuments(current => ({ ...current, [version]: document }))
      clearResult()
    } catch (error) {
      setError(errorMessage(error, '打开文档失败。'))
    } finally {
      setBusy(null)
    }
  }

  const compare = () => {
    if (!documents.before || !documents.after) return
    clearResult()
    setReview(reviewDocuments(documents.before, documents.after))
  }

  const save = async () => {
    if (!review) return
    setBusy('save')
    setError('')
    setSaved(false)
    try {
      setSaved(await window.electronAPI.documentReview.save(formatReviewReport(review)))
    } catch (error) {
      setError(errorMessage(error, '保存报告失败。'))
    } finally {
      setBusy(null)
    }
  }

  const changeCount = review?.changes.length ?? 0
  const firstIndex = page * pageSize
  const pageCount = Math.ceil(changeCount / pageSize)

  return (
    <section className={styles.workspace} hidden={hidden} aria-labelledby="document-review-title">
      <div className={styles.content}>
        <header className={styles.header}>
          <h1 id="document-review-title" tabIndex={-1} ref={heading}>文档核对</h1>
          <p>在本机对比两版文档，查看原文差异并导出报告。</p>
        </header>
        <div className={styles.controls}>
          <div className={styles.documents}>
            {versions.map(version => {
              const document = documents[version]
              const label = REVIEW_VERSION_LABELS[version]
              return (
                <div className={styles.document} key={version}>
                  <AppIcon name="document" />
                  <div className={styles.file}>
                    <strong>{label}</strong>
                    <span title={document?.name}>{document?.name ?? '未选择文件'}</span>
                  </div>
                  <button type="button" aria-label={`选择${label}文档`} disabled={busy !== null} onClick={() => void pick(version)}>
                    {document ? '更换' : '选择文件'}
                  </button>
                </div>
              )
            })}
          </div>
          <div className={styles.actions}>
            <p>支持 DOCX、含文字层的 PDF、TXT 和 Markdown。每个文件最多 10 MB。</p>
            <button type="button" className={styles.primary} disabled={busy !== null || !documents.before || !documents.after} onClick={compare}>
              开始核对
            </button>
          </div>
          {busy && busy !== 'save' && <p role="status">正在打开{REVIEW_VERSION_LABELS[busy]}文档…</p>}
          {error && <p className={styles.error} role="alert">{error}</p>}
        </div>

        {review && (
          <section className={styles.results} aria-labelledby="document-review-results">
            <div className={styles.resultHeader}>
              <div>
                <h2 id="document-review-results">核对结果</h2>
                <p role="status">
                  {!changeCount ? '提取的文本一致。'
                    : review.exactAlignment ? `新增 ${review.added} 行 · 删除 ${review.removed} 行`
                    : REVIEW_ALIGNMENT_NOTICE}
                </p>
              </div>
              <button type="button" onClick={() => void save()} disabled={busy !== null}>
                {busy === 'save' ? '正在保存…' : '导出 Markdown'}
              </button>
            </div>
            {saved && <p className={styles.saved} role="status">报告已保存。</p>}
            {changeCount > 0 && (
              <>
                <table className={styles.table}>
                  <caption>行号按提取后的文本计算。版式和图片需在原文件中核对。</caption>
                  <thead><tr><th scope="col">变动</th><th scope="col">版本</th><th scope="col">行号</th><th scope="col">原文</th></tr></thead>
                  <tbody>
                    {review.changes.slice(firstIndex, firstIndex + pageSize).map((line, index) => {
                      const added = line.kind === 'added'
                      return (
                        <tr key={firstIndex + index}>
                          <td className={review.exactAlignment ? added ? styles.added : styles.removed : undefined}>
                            {review.exactAlignment ? added ? '新增' : '删除' : '待核对'}
                          </td>
                          <td>{added ? '新版' : '旧版'}</td>
                          <td>{added ? line.newLine : line.oldLine}</td>
                          <td className={styles.source}>{line.text || '（空行）'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                {pageCount > 1 && (
                  <nav className={styles.pagination} aria-label="差异分页">
                    <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
                    <span role="status">第 {page + 1} / {pageCount} 页</span>
                    <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>下一页</button>
                  </nav>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </section>
  )
}
