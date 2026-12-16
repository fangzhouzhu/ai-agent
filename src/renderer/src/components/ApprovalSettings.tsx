import React, { useEffect, useState } from 'react'
import type { ApprovalMode, ApprovalScope, ApprovalSettings as Settings } from '../../../shared/approvalMode'
import AppIcon from './AppIcon'
import CustomSelect from './CustomSelect'
import styles from './ApprovalSettings.module.css'

const options: { value: ApprovalMode; label: string }[] = [
  { value: 'ask', label: '手动审批' },
  { value: 'auto', label: '自动审批' },
  { value: 'full', label: '完全访问' },
]
const descriptions: Record<ApprovalMode, string> = {
  ask: '读取可直接执行，修改文件、联网和运行脚本前询问。',
  auto: '信任项目中的文件操作自动执行，其他风险操作询问。',
  full: '在当前访问范围内自动执行，不再逐次询问。',
}

export default function ApprovalSettings({ compactScope, disabled }: { compactScope?: ApprovalScope; disabled?: boolean }) {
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
    setSaving(true); setError('')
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
      renderOption={(option, selected) => <>
        <span className={`${styles.optionIcon} ${option.value === 'full' ? styles.full : ''}`}><AppIcon name={option.value === 'ask' ? 'user' : 'shield'} size={16} /></span>
        <span className={`${styles.optionCopy} ${option.value === 'full' ? styles.full : ''}`}><span>{option.label}</span><small>{descriptions[option.value as ApprovalMode]}</small></span>
        <span className={styles.check} aria-hidden="true">{selected && <AppIcon name="check" size={14} />}</span>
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
  </section>
}
