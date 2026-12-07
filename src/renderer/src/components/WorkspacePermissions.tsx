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
      <div><h2>工作区与文件权限</h2><p>管理 AI 可访问的目录，以及文件修改前的恢复备份。</p></div>
      <span className={styles.count}>{grants.length} 个目录</span>
    </header>

    <section className={styles.section} aria-labelledby="workspace-heading">
      <div className={styles.sectionHeader}>
        <h3 id="workspace-heading"><AppIcon name="folder" size={17} />工作区授权</h3>
        <button type="button" className={styles.addButton} disabled={busy} onClick={() => void run(async () => setGrants(await window.electronAPI.workspaces.pick()))}><AppIcon name="plus" size={15} />添加工作目录</button>
      </div>
      <p className={styles.description}>AI 只能访问已授权目录。新目录默认只读，写入和删除还需智能体自身权限允许。</p>
      {busy && grants.length === 0 && <div className={styles.empty} role="status">正在加载工作区…</div>}
      <div className={styles.cards}>
        {grants.map(grant => <article key={grant.id} className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.folderIcon}><AppIcon name={grant.builtin ? 'shield' : 'folder'} size={18} /></span>
            <div className={styles.cardIdentity}><h4>{grant.builtin ? '默认成果目录' : grant.root.split(/[\\/]/).filter(Boolean).pop() || grant.root}</h4><span className={styles.path}>{grant.root}</span></div>
            {grant.builtin ? <span className={styles.builtinBadge}>内置</span> : <button type="button" className={styles.revokeButton} disabled={busy} aria-label={`撤销授权 ${grant.root}`} onClick={() => void run(async () => setGrants(await window.electronAPI.workspaces.update(grant.id, null)))}>撤销授权</button>}
          </div>
          <p className={styles.cardHint}>{grant.builtin ? '用于保存 AI 生成的文件；应用配置和恢复备份不对 AI 开放。' : '包含此目录及子目录；禁止通过符号链接或目录联接扩大访问范围。'}</p>
          <div className={styles.permissions}>
            {(['allowWrite', 'allowDelete'] as const).map(key => <label key={key} className={styles.permission}>
              <span className={styles.permissionCopy}><span>{key === 'allowWrite' ? '允许创建和修改' : '允许移入回收站'}</span><small>{key === 'allowWrite' ? '在目录内新建或编辑文件' : '将文件移入系统回收站'}</small></span>
              <span className={styles.switchControl}>
                <input type="checkbox" role="switch" aria-label={`${grant.root}：${key === 'allowWrite' ? '允许创建和修改' : '允许移入回收站'}`} checked={grant[key]} disabled={busy || grant.builtin}
                  onChange={event => { const value = event.target.checked; void run(async () => setGrants(await window.electronAPI.workspaces.update(grant.id, { allowWrite: grant.allowWrite, allowDelete: grant.allowDelete, [key]: value }))) }} />
                <span className={styles.switchTrack} aria-hidden="true" />
              </span>
            </label>)}
          </div>
        </article>)}
      </div>
      <div className={styles.note}><AppIcon name="shield" size={17} /><p>覆盖、移动或删除现有文件前会展示路径并要求确认。撤销授权后，待执行操作会重新检查权限。已有目录不支持覆盖；单次最多 2000 个条目、50 MiB。</p></div>
    </section>

    <section className={styles.section} aria-labelledby="recovery-heading">
      <div className={styles.sectionHeader}>
        <h3 id="recovery-heading"><AppIcon name="history" size={17} />文件恢复</h3>
        <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(refresh)}><AppIcon name="refresh" size={14} />刷新备份</button>
      </div>
      <p className={styles.description}>显示最近 100 条修改前备份。恢复时会再次确认，并先备份当前文件内容。</p>
      {!revisions.length && <div className={styles.empty}><AppIcon name="history" size={23} /><strong>暂无文件备份</strong><span>AI 修改文件后，恢复记录会显示在这里。</span></div>}
      <div className={styles.cards}>
        {revisions.map(revision => <article key={revision.id} className={styles.revision}>
          <AppIcon name="document" size={18} />
          <div className={styles.cardIdentity}><span className={styles.path}>{revision.originalPath}</span><small>{new Date(revision.createdAt).toLocaleString()} · {revision.size} 字节 · {revision.toolName}</small></div>
          <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void run(async () => { await window.electronAPI.workspaces.restoreFile(revision.id); await refresh() })}>恢复备份</button>
        </article>)}
      </div>
      <p className={styles.description}>目录移动可移回原位置，删除文件也可从系统回收站恢复。</p>
    </section>
    {error && <div className={styles.error} role="alert">{error}</div>}
  </section>
}
