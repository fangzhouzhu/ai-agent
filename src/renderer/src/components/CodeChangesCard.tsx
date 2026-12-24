import React, { useEffect, useRef, useState } from 'react'
import type { CodeChange, CodeDiff } from '../../../preload'
import ArtifactCard from './ArtifactCard'
import { pathKey, type PreviewTarget } from '../../../shared/preview'
import AppIcon from './AppIcon'
import styles from './CodeChangesCard.module.css'

const Counts: React.FC<{ change: CodeChange }> = ({ change }) => <span className={styles.counts}><span>+{change.added}</span><span>−{change.removed}</span></span>

type Props = {
  changes: CodeChange[]
  disabled?: boolean
  thumbnails?: { path: string; src: string }[]
  onPreviewFile?: (target: PreviewTarget) => void
}

const CodeChangesCard: React.FC<Props> = ({ changes: initial, disabled, thumbnails, onPreviewFile }) => {
  const [changes, setChanges] = useState(initial)
  const [expanded, setExpanded] = useState(false)
  const [viewing, setViewing] = useState(false)
  const [selected, setSelected] = useState('')
  const [diff, setDiff] = useState<CodeDiff | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const request = useRef(0)
  useEffect(() => {
    let alive = true
    setChanges(initial)
    void window.electronAPI.changes.status(initial.map(change => change.id)).then(saved => { if (alive) setChanges(saved) }).catch(() => { /* Keep the saved message summary; detail actions report errors. */ })
    return () => { alive = false }
  }, [initial])
  useEffect(() => {
    if (viewing && !dialog.current?.open) dialog.current?.showModal()
    if (!viewing && dialog.current?.open) dialog.current.close()
  }, [viewing])
  const open = async (id: string) => {
    const version = ++request.current
    setSelected(id); setViewing(true); setLoading(true); setError(''); setDiff(null)
    try { const value = await window.electronAPI.changes.diff(id); if (version === request.current) setDiff(value) }
    catch (cause) { if (version === request.current) setError((cause as Error).message) }
    finally { if (version === request.current) setLoading(false) }
  }
  const close = () => { request.current++; setViewing(false) }
  const undo = async (ids: string[]) => {
    setBusy(true); setError('')
    try {
      const updated = await window.electronAPI.changes.undo(ids)
      if (!updated) return
      setChanges(previous => previous.map(change => updated.find(item => item.id === change.id) ?? change))
      window.dispatchEvent(new CustomEvent('sage-files-changed', { detail: updated.map(item => item.filePath) }))
      if (selected && updated.some(change => change.id === selected)) setDiff(await window.electronAPI.changes.diff(selected))
    } catch (cause) {
      setError((cause as Error).message)
      try { setChanges(await window.electronAPI.changes.status(changes.map(change => change.id))) } catch { /* Keep the original action error. */ }
    }
    finally { setBusy(false) }
  }
  const active = changes.filter(change => !change.reverted)
  const first = changes[0]
  const shown = expanded ? changes : changes.slice(0, 3)
  const visible = new Set<number>()
  if (diff) {
    diff.lines.forEach((line, index) => { if (line.kind !== 'context') for (let i = Math.max(0, index - 3); i <= Math.min(diff.lines.length - 1, index + 3); i++) visible.add(i) })
    if (!visible.size) for (let i = 0; i < Math.min(diff.lines.length, 10); i++) visible.add(i)
  }
  if (!first) return null
  const unique = new Map<string, CodeChange>()
  for (const change of changes) {
    const key = pathKey(change.filePath)
    if (!unique.has(key) || !change.reverted) unique.set(key, change)
  }
  return <section className={onPreviewFile ? styles.artifacts : styles.card} aria-label="文件改动">
    {onPreviewFile ? [...unique.values()].map(change => (
      <ArtifactCard key={change.id} path={change.filePath} change={change} onPreview={onPreviewFile}
        thumbnail={thumbnails?.find(image => pathKey(image.path) === pathKey(change.relativePath))?.src}
        onDiff={() => void open(change.id)}
        onUndo={disabled || busy ? undefined : () => void undo([change.id])} />
    )) : <>
    <header className={styles.header}>
      <span className={styles.icon}><AppIcon name="code" size={18} /></span>
      <div className={styles.heading}>
        <span className={styles.path} title={changes.length === 1 ? first.relativePath : undefined}>
          {active.length ? '已编辑' : '已撤销'} {changes.length === 1 ? first.relativePath : `${changes.length} 个文件`}
        </span>
        {changes.length === 1 && !first.reverted && <Counts change={first} />}
      </div>
      <button type="button" className={styles.undo} disabled={disabled || busy || !active.length} onClick={() => void undo(active.map(change => change.id))}>{busy ? '处理中…' : '撤销 ↶'}</button>
      <button type="button" className={styles.view} onClick={() => void open(first.id)}>查看变更</button>
    </header>
    {changes.length > 1 && <div className={styles.files}>{shown.map(change => <div key={change.id} className={styles.fileRow}>
      <button type="button" className={styles.file} title={change.filePath} onClick={() => void open(change.id)}><span className={styles.path}>{change.relativePath}</span>{change.reverted ? <span className={styles.reverted}>已撤销</span> : <Counts change={change} />}</button>
    </div>)}</div>}
    {changes.length > 3 && <button type="button" className={styles.more} onClick={() => setExpanded(value => !value)}>{expanded ? '收起文件列表' : `再显示 ${changes.length - 3} 个文件`}<span aria-hidden="true">{expanded ? '⌃' : '⌄'}</span></button>}
    </>}
    {error && !viewing && <p className={styles.error} role="alert">{error}</p>}
    <dialog ref={dialog} className={styles.dialog} aria-label="代码改动详情" onCancel={close} onClick={event => { if (event.target === event.currentTarget) close() }}>
      <div className={styles.dialogHeader}><span>代码改动</span><button type="button" onClick={close} aria-label="关闭代码改动"><AppIcon name="close" size={18} /></button></div>
      <div className={styles.workspace}>
        <nav className={styles.fileNav} aria-label="改动文件">{changes.map(change => <button key={change.id} type="button" aria-current={selected === change.id ? 'page' : undefined} title={change.relativePath} onClick={() => void open(change.id)}><span className={styles.path}>{change.relativePath}</span><Counts change={change} /></button>)}</nav>
        <div className={styles.diffPanel}>
          <div className={styles.diffHeader}><span className={styles.path}>{changes.find(change => change.id === selected)?.relativePath}</span><button type="button" disabled={disabled || busy || !diff || diff.change.reverted} onClick={() => void undo([selected])}>{diff?.change.reverted ? '已撤销' : '撤销此文件'}</button></div>
          {error && <p className={styles.error} role="alert">{error}</p>}
          {loading ? <p className={styles.notice} role="status">加载差异中…</p> : diff && <div className={styles.diff} aria-label="逐行代码差异">
            {diff.lines.map((line, index) => visible.has(index) ? <div key={index} className={styles.diffLine} data-kind={line.kind}><span className={styles.lineNumber}>{line.oldLine ?? ''}</span><span className={styles.lineNumber}>{line.newLine ?? ''}</span><span className={styles.sign} aria-label={line.kind === 'added' ? '新增' : line.kind === 'removed' ? '删除' : undefined}>{line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}</span><code>{line.text || ' '}</code></div> : index === 0 || visible.has(index - 1) ? <div key={index} className={styles.skipped}>··· 未改动内容 ···</div> : null)}
          </div>}
          <p className={styles.notice}>增删行数来自文件快照。语法检查不代表类型检查、构建或功能测试通过。</p>
        </div>
      </div>
    </dialog>
  </section>
}
export default CodeChangesCard
