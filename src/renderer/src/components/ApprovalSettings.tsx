import React, { useEffect, useState } from 'react'
import type { ApprovalMode, ApprovalScope, ApprovalSettings as Settings } from '../../../shared/approvalMode'
import AppIcon from './AppIcon'
import { useAppDialog } from './AppDialogProvider'
import CustomSelect from './CustomSelect'
import styles from './ApprovalSettings.module.css'
import type { WorkspaceGrant } from '../../../preload'

const options: { value: ApprovalMode; label: string }[] = [
  { value: 'ask', label: '请求批准' },
  { value: 'auto', label: '帮我批准' },
  { value: 'full', label: '完全访问权限' },
]
const descriptions: Record<ApprovalMode, string> = {
  ask: '读取可直接执行，修改文件、联网和运行脚本前询问。',
  auto: '自动编辑和隔离验证，删除和宿主命令需批准。',
  full: '在授权范围内执行操作，无需逐次批准。',
}

const changed = 'sage-permissions-changed'
const foldersChanged = 'sage-folder-access-changed'

function ModeSelect({ label, mode, compact, disabled, onChange, project }: {
  label: string; project?: boolean; mode?: ApprovalMode; compact?: boolean; disabled?: boolean
  onChange: (mode: ApprovalMode) => void
}) {
  return <CustomSelect ariaLabel={label} size={compact ? 'compact' : 'default'}
    rootClassName={compact ? styles.compact : styles.select}
    menuClassName={compact ? styles.compactMenu : styles.menu} optionClassName={styles.option}
    menuHeading="如何批准 Sage 的操作？"
    triggerClassName={mode === 'full' ? styles.full : undefined}
    value={mode ?? ''} options={options} disabled={disabled} title={mode ? undefined : '选择审批方式'}
    renderValue={option => <span className={styles.value}><AppIcon name={mode === 'ask' ? 'user' : 'shield'} size={14} /><span>{mode ? option.label : '选择权限'}</span></span>}
    renderOption={option => <span className={`${styles.optionCopy} ${option.value === 'full' ? styles.full : ''}`}>
      <span>{option.label}</span><small>{!project && option.value === 'auto'
        ? '仅在检测到风险操作时请求批准。'
        : descriptions[option.value as ApprovalMode]}</small>
    </span>}
    onChange={value => onChange(value as ApprovalMode)} />
}

export function useFolderAccess(root?: string, manage = false) {
  const { confirm } = useAppDialog()
  const [folders, setFolders] = useState<WorkspaceGrant[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const api = window.electronAPI.workspaces
  const run = async (action: () => Promise<WorkspaceGrant[]>, notify = false) => {
    setBusy(true)
    setError('')
    try {
      const next = (await action()).filter(folder => !folder.builtin)
      setFolders(next)
      if (notify) window.dispatchEvent(new CustomEvent(foldersChanged, { detail: next }))
      return next
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  const reload = () => { void run(() => api.list()) }
  useEffect(() => {
    if (!root && !manage) return
    reload()
    const sync = (event: Event) => setFolders((event as CustomEvent<WorkspaceGrant[]>).detail)
    window.addEventListener(foldersChanged, sync)
    return () => window.removeEventListener(foldersChanged, sync)
  }, [root, manage])
  const change = async (folder: WorkspaceGrant, value: ApprovalMode | null) => {
    if (busy || folder.approvalMode === value) return false
    if (!value) {
      if (!await confirm({ title: '撤销文件夹授权？', message: folder.root, tone: 'danger',
        description: '项目和磁盘文件会保留。需要再次访问时，请重新授权此文件夹。', confirmText: '撤销授权' })) return false
    } else if (value === 'full') {
      if (!await confirm({ title: '开启完全访问权限？', message: folder.root, tone: 'danger',
        description: 'Sage 可读写和删除文件，无需逐次批准即可运行宿主终端命令。命令可以访问项目外的文件、网络和系统配置。', confirmText: '确认开启' })) return false
    } else if (!folder.approvalMode && !await confirm({
      title: '信任此文件夹？', message: folder.root, confirmText: '信任并继续',
      description: (value === 'ask' ? 'Sage 可读取文件，编辑前会请求批准。' : 'Sage 可读取、新建和编辑项目文件。') +
        '删除文件和运行宿主命令前会请求批准。此选择将保存在该文件夹。',
    })) return false
    return Boolean(await run(() => api.update(folder.id, value), true))
  }
  const current = folders?.find(folder => folder.root === root)
  const ensure = async () => {
    if (!current) {
      setError('请在设置的权限审批中重新授权该文件夹。')
      return false
    }
    const settings = await window.electronAPI.approvalMode.getSettings().catch(() => null)
    if (!settings) { setError('审批模式加载失败，请重试。'); return false }
    return change(current, settings.regular === 'ask' ? 'ask' : 'auto')
  }
  return { folders, current, busy, error, reload, change, ensure, pick: () => run(() => api.pick(), true) }
}

function FolderAccess() {
  const { folders, busy, error, reload, change, pick } = useFolderAccess(undefined, true)
  return <section className={styles.folders} aria-label="文件夹权限" aria-busy={busy}>
    <h2>文件夹权限</h2>
    <p className={styles.subtitle}>打开项目后，可在这里或聊天框中更改该文件夹的审批方式。完全访问权限需单独开启。</p>
    {error && <div role="alert" className={styles.error}>{error}<button type="button" onClick={reload}>重新加载</button></div>}
    {busy && <p role="status">正在更新文件夹权限…</p>}
    {!busy && !error && folders?.length === 0 && <p className={styles.subtitle}>尚未授权文件夹。</p>}
    <div className={styles.rows}>{folders?.map(folder =>
      <div key={folder.id} className={styles.row}>
        <div className={styles.copy}><h3>{folder.root}</h3></div>
        <ModeSelect project label={folder.root + ' 文件夹权限'} mode={folder.approvalMode} disabled={busy} onChange={value => void change(folder, value)} />
        <button className={styles.revoke} type="button" disabled={busy} aria-label={'撤销授权 ' + folder.root} onClick={() => void change(folder, null)}>撤销授权</button>
      </div>)}</div>
    <button type="button" disabled={busy} className={styles.authorize} onClick={() => void pick()}>授权文件夹</button>
  </section>
}

export function FolderApproval({ access, disabled }: { access: ReturnType<typeof useFolderAccess>; disabled: boolean }) {
  const { current, busy, change } = access
  return <ModeSelect project compact label="项目审批模式" mode={current?.approvalMode} disabled={disabled || busy || !current}
      onChange={mode => current && void change(current, mode)} />
}

export function FolderNotice({ access }: { access: ReturnType<typeof useFolderAccess> }) {
  const { current, busy, error, reload, folders } = access
  if (busy) return <span role="status" className={styles.subtitle}>正在更新文件夹权限…</span>
  return <>
    {(error || (folders && !current)) && <div role="alert" className={styles.error}>{error || '请在设置中重新授权文件夹'}<button type="button" onClick={reload}>重试</button></div>}
  </>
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
  useEffect(() => {
    void load()
    window.addEventListener(changed, load)
    return () => window.removeEventListener(changed, load)
  }, [])
  const update = async (scope: ApprovalScope, value: ApprovalMode) => {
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
      description: '这些操作可能导致数据泄露、丢失或意外修改。你可以随时切回请求批准或帮我批准。',
      tone: 'danger',
      confirmText: '确认开启',
    })) return
    setSaving(true)
    setError('')
    try {
      const mode = await window.electronAPI.approvalMode.set(value, scope)
      window.dispatchEvent(new Event(changed))
      setSettings(current => current && { ...current, [scope]: mode })
    } catch { setError('审批模式保存失败，请重试。') }
    finally { setSaving(false) }
  }
  const select = (scope: ApprovalScope) => (
    <ModeSelect label={scope === 'regular' ? '常规审批模式' : '任务审批模式'} mode={settings?.[scope]}
      compact={Boolean(compactScope)} disabled={!settings || saving || disabled} onChange={value => void update(scope, value)} />
  )
  const retry = error && <div role="alert" className={styles.error}>{error}<button type="button" onClick={() => void load()} disabled={saving}>重试</button></div>
  if (compactScope) return <>{select(compactScope)}{retry}</>
  return <section className={styles.page} aria-label="权限审批">
    <h2>权限审批</h2>
    <p className={styles.subtitle}>新文件夹沿用常规审批方式。完全访问权限需为每个文件夹单独开启。</p>
    <div className={styles.rows}>
      {(['regular', 'task'] as const).map(scope => <div className={styles.row} key={scope}>
        <span className={styles.icon}><AppIcon name={scope === 'regular' ? 'chat' : 'tasks'} size={18} /></span>
        <div className={styles.copy}>
          <h3>{scope === 'regular' ? '常规' : '任务'}</h3>
          <p>{scope === 'regular' ? '普通对话及其转入后台的任务。项目对话使用下方的文件夹设置。' : '从任务中心创建的任务和定时任务。'}</p>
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
