import React, { useEffect, useRef, useState } from 'react'
import type { ApprovalMode } from '../../../shared/approvalMode'
import AppIcon, { type IconName } from './AppIcon'
import styles from './ApprovalModeSelect.module.css'

const modes: { value: ApprovalMode; label: string; description: string; icon: IconName }[] = [
  { value: 'ask', label: '请求批准', description: '编辑文件、访问网络和执行脚本前请求批准', icon: 'user' },
  { value: 'auto', label: '帮我批准', description: '信任项目自动执行，其他风险操作请求批准', icon: 'shield' },
  { value: 'full', label: '完全访问权限', description: '自动执行已授权的工具操作，不再请求批准', icon: 'shield' },
]

export default function ApprovalModeSelect({ disabled }: { disabled: boolean }) {
  const [mode, setMode] = useState<ApprovalMode>('auto')
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const active = modes.find(item => item.value === mode)!

  useEffect(() => {
    let mounted = true
    window.electronAPI.approvalMode.get().then(value => {
      if (mounted) { setMode(value); setReady(true) }
    }).catch(() => { if (mounted) setError('批准模式加载失败，请重新打开应用。') })
    return () => { mounted = false }
  }, [])

  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
    const outside = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false)
    }
    const resize = () => setOpen(false)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('resize', resize)
    }
  }, [open])

  const select = async (value: ApprovalMode) => {
    setSaving(true)
    setError('')
    try {
      setMode(await window.electronAPI.approvalMode.set(value))
      setOpen(false)
      requestAnimationFrame(() => triggerRef.current?.focus())
    } catch { setError('批准模式保存失败，请重试。') }
    finally { setSaving(false) }
  }

  return <div className={styles.root} ref={rootRef}>
    <button ref={triggerRef} type="button" className={`${styles.trigger} ${mode === 'full' ? styles.full : ''}`}
      disabled={disabled || saving || !ready} title={`${active.label}：${active.description}`}
      aria-label={`批准模式：${active.label}`} aria-haspopup="menu" aria-expanded={open}
      aria-controls={open ? 'approval-mode-menu' : undefined}
      onClick={() => setOpen(value => !value)}
      onKeyDown={event => {
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setOpen(true) }
      }}>
      <AppIcon name="shield" size={14} /><span>{active.label}</span>
    </button>
    {open && <div ref={menuRef} id="approval-mode-menu" role="menu" aria-label="如何批准操作" className={styles.menu}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); setOpen(false); triggerRef.current?.focus() }
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault()
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
          items[next]?.focus()
        }
      }}>
      <div className={styles.heading}>如何批准操作？</div>
      {modes.map(item => <button key={item.value} type="button" role="menuitemradio" aria-checked={mode === item.value}
        disabled={saving} title={`${item.label}：${item.description}`} className={`${styles.item} ${item.value === 'full' ? styles.full : ''}`}
        onClick={() => void select(item.value)}>
        <AppIcon name={item.icon} size={16} />
        <span className={styles.copy}><span>{item.label}</span><small>{item.description}</small></span>
        {mode === item.value && <span className={styles.check} aria-hidden="true">✓</span>}
      </button>)}
      <div className={styles.note}>文件访问仍遵循目录授权和工具权限。</div>
    </div>}
    {error && <div role="alert" className={styles.error}>{error}</div>}
  </div>
}
