import React, { useEffect, useState } from 'react'
import type { ApprovalMode, ApprovalScope, ApprovalSettings as Settings } from '../../../shared/approvalMode'
import AppIcon from './AppIcon'
import { useAppDialog } from './AppDialogProvider'
import CustomSelect from './CustomSelect'
import styles from './ApprovalSettings.module.css'
import type { WorkspaceGrant } from '../../../preload'

const options: { value: ApprovalMode; label: string }[] = [
  { value: 'ask', label: '手动审批' },
  { value: 'auto', label: '自动审批' },
  { value: 'full', label: '完全访问' },
]
const descriptions: Record<ApprovalMode, string> = {
  ask: '读取可直接执行，修改文件、联网和运行脚本前询问。',
  auto: '文件读取直接执行，项目命令和写入按风险询问。',
  full: '在当前访问范围内自动执行，不再逐次询问。',
}

const accessOptions = [
  { value: 'read', label: '只读' },
  { value: 'edit', label: '读取和编辑' },
  { value: 'files', label: '编辑和删除' },
  { value: 'isolated', label: '编辑和隔离运行' },
  { value: 'host', label: '宿主终端' },
  { value: 'revoke', label: '撤销授权' },
]

function FolderAccess() {
  const { confirm } = useAppDialog()
  const [folders, setFolders] = useState<WorkspaceGrant[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const api = window.electronAPI.workspaces
  const run = async (action: () => Promise<WorkspaceGrant[]>) => {
    setBusy(true)
    setError('')
    try { setFolders((await action()).filter(folder => !folder.builtin)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  useEffect(() => { void run(() => api.list()) }, [])
  const change = async (folder: WorkspaceGrant, value: string) => {
    if (busy) return
    if (value === 'revoke') {
      if (await confirm({ title: '撤销文件夹授权？', message: folder.root, tone: 'danger',
        description: '项目和磁盘文件会保留。需要再次访问时，请重新授权此文件夹。', confirmText: '撤销授权' })) {
        await run(() => api.update(folder.id, null))
      }
      return
    }
    if (value === 'host' && !await confirm({
      title: '允许使用宿主终端？', tone: 'danger', confirmText: '允许宿主终端',
      message: folder.root,
      description: '允许写入、删除，并以当前系统用户身份执行命令。可访问其他文件夹、网络和系统配置。完全访问模式不会逐次询问。',
    })) return
    await run(() => api.update(folder.id, {
      allowWrite: value !== 'read', allowDelete: value === 'host' || value === 'files',
      execution: value === 'host' || value === 'isolated' ? value : undefined,
    }))
  }
  return <section className={styles.folders} aria-label="文件夹权限" aria-busy={busy}>
    <h2>文件夹权限</h2>
    <p className={styles.subtitle}>新文件夹默认只读。隔离运行仅支持 Windows 上的单文件 Node.js 脚本，禁用项目文件访问、联网和子进程。宿主终端可访问项目外的资源。</p>
    {error && <div role="alert" className={styles.error}>{error}<button type="button" onClick={() => void run(() => api.list())}>重新加载</button></div>}
    {busy && <p role="status">正在更新文件夹权限…</p>}
    {!busy && !error && folders?.length === 0 && <p className={styles.subtitle}>打开项目后可在这里设置权限。</p>}
    <div className={styles.rows}>{folders?.map(folder => {
      const current = folder.execution ?? (folder.allowDelete ? 'files' : folder.allowWrite ? 'edit' : 'read')
      return <div key={folder.id} className={styles.row}>
        <div className={styles.copy}><h3>{folder.root}</h3></div>
        <CustomSelect ariaLabel={folder.root + ' 文件夹权限'} rootClassName={styles.select}
          value={current} options={accessOptions} disabled={busy} onChange={value => void change(folder, value)} />
      </div>
    })}</div>
    <button type="button" disabled={busy} className={styles.authorize} onClick={() => void run(() => api.pick())}>授权文件夹</button>
  </section>
}

export default function ApprovalSettings({ compactScope, disabled }: { compactScope?: ApprovalScope; disabled?: boolean }) {
  const { confirm } = useAppDialog()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const load = async () => {
    setError('')
    try { setSettings(await window.electronAPI.approvalMode.getSettings()) }
    catch { setError('审批模式加载失败，请重试。') }
  }
  useEffect(() => { void load() }, [])
  const update = async (scope: ApprovalScope, value: string) => {
    if (!settings || saving || disabled || settings[scope] === value) return
    if (value === 'full' && !await confirm({
      title: '要开启完全访问吗？',
      message: scope === 'regular'
        ? '常规对话中的工具将在当前访问范围内执行操作，无需逐次确认。'
        : '任务中心和定时任务中的工具将在当前访问范围内执行操作，无需逐次确认。',
      details: <ul className={styles.accessDetails}>
        <li><AppIcon name="folder" size={20} /><div><strong>文件和文件夹</strong><div>读取、创建、修改或删除可访问的文件。</div></div></li>
        <li><AppIcon name="code" size={20} /><div><strong>终端命令</strong><div>运行命令和脚本，可能更改文件或系统配置。</div></div></li>
        <li><AppIcon name="globe" size={20} /><div><strong>网络和已连接的服务</strong><div>访问网站，并通过可用工具向外部服务发送数据。</div></div></li>
      </ul>,
      description: '这些操作可能导致数据泄露、丢失或意外修改。你可以随时切回手动审批或自动审批。',
      tone: 'danger',
      confirmText: '确认开启',
    })) return
    setSaving(true)
    setError('')
    try {
      const mode = await window.electronAPI.approvalMode.set(value as ApprovalMode, scope)
      setSettings(current => current && { ...current, [scope]: mode })
    } catch { setError('审批模式保存失败，请重试。') }
    finally { setSaving(false) }
  }
  const select = (scope: ApprovalScope) => (
    <CustomSelect ariaLabel={`${scope === 'regular' ? '常规' : '任务'}审批模式`}
      size={compactScope ? 'compact' : 'default'} rootClassName={compactScope ? styles.compact : styles.select}
      menuClassName={compactScope ? styles.compactMenu : styles.menu} optionClassName={styles.option}
      triggerClassName={settings?.[scope] === 'full' ? styles.full : undefined}
      value={settings?.[scope] ?? 'auto'} options={options} disabled={!settings || saving || disabled}
      renderValue={option => <span className={styles.value}><AppIcon name={option.value === 'ask' ? 'user' : 'shield'} size={14} /><span>{option.label}</span></span>}
      renderOption={option => <>
        <span className={`${styles.optionIcon} ${option.value === 'full' ? styles.full : ''}`}><AppIcon name={option.value === 'ask' ? 'user' : 'shield'} size={16} /></span>
        <span className={`${styles.optionCopy} ${option.value === 'full' ? styles.full : ''}`}><span>{option.label}</span><small>{descriptions[option.value as ApprovalMode]}</small></span>
      </>}
      onChange={value => update(scope, value)} />
  )
  const retry = error && <div role="alert" className={styles.error}>{error}<button type="button" onClick={() => void load()} disabled={saving}>重试</button></div>
  if (compactScope) return <>{select(compactScope)}{retry}</>
  return <section className={styles.page} aria-label="权限审批">
    <h2>权限审批</h2>
    <p className={styles.subtitle}>分别设置常规操作和任务的审批方式，更改立即生效。</p>
    <div className={styles.rows}>
      {(['regular', 'task'] as const).map(scope => <div className={styles.row} key={scope}>
        <span className={styles.icon}><AppIcon name={scope === 'regular' ? 'chat' : 'tasks'} size={18} /></span>
        <div className={styles.copy}>
          <h3>{scope === 'regular' ? '常规' : '任务'}</h3>
          <p>{scope === 'regular' ? '从对话发起的操作，包括自动转入后台的任务。' : '从任务中心创建的任务和定时任务。'}</p>
        </div>
        {select(scope)}
      </div>)}
    </div>
    {!settings && !error && <p role="status" className={styles.subtitle}>正在加载…</p>}
    {retry}
    {saving && <p role="status" className={styles.subtitle}>正在保存…</p>}
    <FolderAccess />
  </section>
}
