import { PrimaryButton, FormButton, FormInput } from './FormField'
import React, { useEffect, useId, useRef, useState } from 'react'
import type { Project } from '../../../preload'
import AppIcon from './AppIcon'
import { showModalWithFocusReturn } from './AppDialogProvider'
import styles from './CreateProjectDialog.module.css'

export default function CreateProjectDialog({ project, onClose, onCreated, onRemoved }: { project?: Project; onClose: () => void; onCreated: (project: Project) => void | Promise<void>; onRemoved?: (id: string) => void | Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const [name, setName] = useState(project?.name ?? '')
  const [source, setSource] = useState<{ token?: string; path: string; mode?: string } | null>(project ? { path: project.root } : null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const close = showModalWithFocusReturn(element)
    nameInput.current?.focus({ preventScroll: true })
    return close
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
    try { await onCreated(project ? await window.electronAPI.projects.edit(project.id, name.trim(), source.token) : await window.electronAPI.projects.create(source.token!, name.trim())) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  const remove = async () => {
    if (!project || busy) return
    setBusy(true); setError('')
    try { await window.electronAPI.projects.update(project.id, null); await onRemoved?.(project.id) }
    catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={event => void create(event)}>
      <header className={styles.header}><h2 id={titleId}>{project ? '编辑项目' : '创建项目'}</h2><button type="button" className={styles.close} aria-label="关闭" disabled={busy} onClick={onClose}><AppIcon name="close" size={16} /></button></header>
      <label className={styles.name}><AppIcon name="folder" size={17} /><FormInput ref={nameInput} aria-label="项目名称" placeholder="项目名称" maxLength={100} value={name} onChange={event => setName(event.target.value)} disabled={busy} required /></label>
      <h3>源文件夹</h3>
      <div className={project ? styles.editSource : styles.source}>
        {source ? <><div className={styles.folder}><AppIcon name="folder" size={18} /><span title={source.path}>{project ? source.path.split(/[\\/]/).filter(Boolean).at(-1) : source.path}</span><button type="button" className={styles.close} aria-label="移除源文件夹" disabled={busy} onClick={() => setSource(null)}><AppIcon name="close" size={14} /></button></div><button type="button" className={styles.add} disabled={busy} onClick={() => void pickSource()}>更换文件夹</button></> : <>{!project && <span className={styles.hint}>在此电脑上添加文件夹</span>}<button type="button" className={styles.add} disabled={busy} onClick={() => void pickSource()}><AppIcon name="plus" size={15} />{project ? '添加文件夹' : '添加'}</button></>}
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {source?.token && <p className={styles.hint}>请仅信任熟悉的文件夹。{source.mode === 'ask' ? 'Sage 可读取文件，编辑前会询问。' : 'Sage 可读取、新建和编辑文件。'}删除和运行宿主命令前会询问。已授权的文件夹沿用原设置。</p>}
      <footer className={styles.footer}>{project && <button type="button" className={styles.remove} disabled={busy} title="仅移除项目记录，保留磁盘文件和聊天记录" onClick={() => void remove()}>移除本地项目</button>}<FormButton variant="cancel" disabled={busy} onClick={onClose}>取消</FormButton><PrimaryButton type="submit" icon={source?.token ? 'shield' : project ? 'check' : 'plus'} disabled={busy || !name.trim() || !source}>{busy ? '处理中…' : source?.token ? (project ? '信任并保存' : '信任并创建') : project ? '保存' : '创建项目'}</PrimaryButton></footer>
    </form>
  </dialog>
}
