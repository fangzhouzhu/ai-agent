import React, { useEffect, useId, useRef, useState } from 'react'
import type { Project } from '../../../preload'
import AppIcon from './AppIcon'
import styles from './CreateProjectDialog.module.css'

export default function CreateProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (project: Project) => void | Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const [name, setName] = useState('')
  const [source, setSource] = useState<{ token: string; path: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    nameInput.current?.focus()
    return () => element?.close()
  }, [])

  const pickSource = async () => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const next = await window.electronAPI.projects.pickSource()
      if (next) {
        setSource(next)
        if (!name.trim()) setName(next.path.split(/[\\/]/).filter(Boolean).at(-1) ?? '')
      }
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !source || !name.trim()) return
    setBusy(true); setError('')
    try { await onCreated(await window.electronAPI.projects.create(source.token, name.trim())) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={event => void create(event)}>
      <header className={styles.header}><h2 id={titleId}>创建项目</h2><button type="button" className={styles.close} aria-label="关闭" disabled={busy} onClick={onClose}><AppIcon name="close" size={16} /></button></header>
      <label className={styles.name}><AppIcon name="folder" size={17} /><input ref={nameInput} aria-label="项目名称" placeholder="项目名称" maxLength={100} value={name} onChange={event => setName(event.target.value)} disabled={busy} required /></label>
      <h3>源文件夹</h3>
      <div className={styles.source}>
        {source ? <><div className={styles.folder}><AppIcon name="folder" size={18} /><span title={source.path}>{source.path}</span><button type="button" className={styles.close} aria-label="移除源文件夹" disabled={busy} onClick={() => setSource(null)}><AppIcon name="close" size={14} /></button></div><button type="button" className={styles.add} disabled={busy} onClick={() => void pickSource()}>更换文件夹</button></> : <><span className={styles.hint}>在此电脑上添加文件夹</span><button type="button" className={styles.add} disabled={busy} onClick={() => void pickSource()}><AppIcon name="plus" size={15} />添加</button></>}
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <footer className={styles.footer}><button type="button" className={styles.cancel} disabled={busy} onClick={onClose}>取消</button><button type="submit" className={styles.create} disabled={busy || !name.trim() || !source}>{busy ? '处理中…' : '创建项目'}</button></footer>
    </form>
  </dialog>
}
