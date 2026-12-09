import React, { useEffect, useState } from 'react'
import type { WorkspaceGrant, FileRevision } from '../../../preload/index'
import styles from './WorkspacePermissions.module.css'
import AppIcon from './AppIcon'

export default function WorkspacePermissions() {
  const [grants, setGrants] = useState<WorkspaceGrant[]>([])
  const [revisions, setRevisions] = useState<FileRevision[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const refresh = async () => {
    const [roots, changes] = await Promise.all([window.electronAPI.workspaces.list(), window.electronAPI.workspaces.revisions()])
    setGrants(roots); setRevisions(changes)
  }
  useEffect(() => {
    let active = true
    Promise.all([window.electronAPI.workspaces.list(), window.electronAPI.workspaces.revisions()]).then(([roots, changes]) => {
      if (active) { setGrants(roots); setRevisions(changes) }
    }).catch(err => { if (active) setError(String(err.message || err)) }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [])
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await work() } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  return <section className={styles.page} aria-label="工作区授权与文件恢复">
    <header className={styles.heading}>
      <div><h2>文件访问权限</h2><p>选择 AI 可以访问的目录，修改前自动保留恢复记录。</p></div>
      <span className={styles.count}>{grants.length} 个目录</span>
    </header>

    <section className={styles.section} aria-labelledby="workspace-heading">
      <div className={styles.sectionHeader}>
        <h3 id="workspace-heading"><AppIcon name="folder" size={17} />工作区授权</h3>
        <button type="button" className={styles.addButton} disabled={busy} onClick={() => void run(async () => setGrants(await window.electronAPI.workspaces.pick()))}><AppIcon name="plus" size={15} />添加工作目录</button>
      </div>
      <p className={styles.description}>新目录默认只读，包含子目录。权限更改立即生效。</p>
      {busy && grants.length === 0 && <div className={styles.empty} role="status">正在加载工作区…</div>}
      <div className={styles.cards}>
        {grants.map(grant => <article key={grant.id} className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.folderIcon}><AppIcon name={grant.builtin ? 'shield' : 'folder'} size={18} /></span>
            <div className={styles.cardIdentity}><h4>{grant.builtin ? '默认成果目录' : grant.root.split(/[\\/]/).filter(Boolean).pop() || grant.root}</h4><span className={styles.path}>{grant.root}</span></div>
            {grant.builtin && <span className={styles.builtinBadge}>内置</span>}
          </div>
          <div className={styles.rowControls}>
            {grant.builtin ? <span className={styles.accessBadge}>可编辑 · 可移入回收站</span> : <>
              {grant.allowDelete && <span className={styles.deleteBadge}>可移入回收站</span>}
              <select className={styles.accessSelect} aria-label={`${grant.root}：访问权限`} disabled={busy}
                value={grant.allowWrite ? 'edit' : grant.allowDelete ? 'custom' : 'read'}
                onChange={event => { const edit = event.target.value === 'edit'; void run(async () => setGrants(await window.electronAPI.workspaces.update(grant.id, { allowWrite: edit, allowDelete: edit && grant.allowDelete }))) }}>
                <option value="read">只读</option>
                <option value="edit">可编辑</option>
                {!grant.allowWrite && grant.allowDelete && <option value="custom">读取和删除</option>}
              </select>
              <button type="button" className={styles.revokeButton} disabled={busy} aria-label={`撤销授权 ${grant.root}`} onClick={() => void run(async () => setGrants(await window.electronAPI.workspaces.update(grant.id, null)))}>移除</button>
            </>}
          </div>
        </article>)}
      </div>
      <details className={styles.advanced}>
        <summary>高级权限 · 移入回收站</summary>
        <p className={styles.description}>删除权限单独控制，新目录默认关闭。选择“只读”会同时关闭编辑和删除权限。</p>
        {grants.filter(grant => !grant.builtin).map(grant => <label key={grant.id} className={styles.permission}>
          <span className={styles.cardIdentity}><span>{grant.root.split(/[\\/]/).filter(Boolean).pop() || grant.root}</span><small>{grant.root}</small></span>
          <span className={styles.switchControl}>
            <input type="checkbox" role="switch" aria-label={`${grant.root}：允许移入回收站`} checked={grant.allowDelete} disabled={busy}
              onChange={event => { const allowDelete = event.target.checked; void run(async () => setGrants(await window.electronAPI.workspaces.update(grant.id, { allowWrite: grant.allowWrite, allowDelete }))) }} />
            <span className={styles.switchTrack} aria-hidden="true" />
          </span>
        </label>)}
      </details>
      <div className={styles.note}><AppIcon name="shield" size={17} /><p>可编辑允许新建和修改文件。实际操作还受智能体权限与确认设置限制；应用配置和恢复记录始终受保护。</p></div>
    </section>

    <section className={styles.section} aria-labelledby="recovery-heading">
      <details className={styles.recovery}>
        <summary id="recovery-heading"><AppIcon name="history" size={17} />文件恢复<span className={styles.recoveryCount}>{revisions.length ? `最近 ${revisions.length} 条记录` : '自动保护已开启'}</span></summary>
      <p className={styles.description}>修改前自动保存原文件，需要时可在这里恢复。显示最近 100 条记录。</p>
      <div className={styles.recoveryToolbar}>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(refresh)}><AppIcon name="refresh" size={14} />刷新备份</button>
      </div>
      {!revisions.length && <div className={styles.empty}><AppIcon name="history" size={23} /><strong>暂无文件备份</strong><span>AI 修改文件后，恢复记录会显示在这里。</span></div>}
      <div className={styles.cards}>
        {revisions.map(revision => <article key={revision.id} className={styles.revision}>
          <AppIcon name="document" size={18} />
          <div className={styles.cardIdentity}><span className={styles.path}>{revision.originalPath}</span><small>{new Date(revision.createdAt).toLocaleString()} · {revision.size} 字节 · {revision.toolName}</small></div>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(async () => { await window.electronAPI.workspaces.restoreFile(revision.id); await refresh() })}>恢复备份</button>
        </article>)}
      </div>
      <p className={styles.description}>恢复前会确认并保存当前版本。删除的文件也可从系统回收站找回。恢复记录最多占用 512 MiB，达到容量或数量上限后会暂停需要备份的修改。</p>
      </details>
    </section>
    {error && <div className={styles.error} role="alert">{error}</div>}
  </section>
}
