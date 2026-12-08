import React, { useEffect, useRef, useState } from 'react'
import type { ApprovalMode } from '../../../shared/approvalMode'
import AppIcon, { type IconName } from './AppIcon'
import styles from './ApprovalModeSelect.module.css'
import { useAppDialog } from './AppDialogProvider'

const modes: { value: ApprovalMode; label: string; description: string; icon: IconName }[] = [
  { value: 'ask', label: '请求批准', description: '编辑文件、访问网络和执行脚本前请求批准', icon: 'user' },
  { value: 'auto', label: '帮我批准', description: '信任项目自动执行，其他风险操作请求批准', icon: 'shield' },
  { value: 'full', label: '完全访问权限', description: '自动执行已授权的工具操作，不再请求批准', icon: 'shield' },
]

export default function ApprovalModeSelect({ disabled }: { disabled: boolean }) {
  const { confirm } = useAppDialog()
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
    if (saving) return
    setSaving(true)
    setOpen(false)
    setError('')
    try {
      if (value === 'full' && mode !== 'full') {
        const approved = await confirm({
          title: '要开启完全访问权限吗？',
          message: 'Centibot 将自动执行已授权的操作，不再逐次请求批准。',
          description: '开启后，Centibot 将自动执行已授权的工具操作，不再逐次请求你的批准，包括：\n\n'
            + '文件和文件夹\n在已授权的目录中读取、创建、修改文件，并在具有删除权限时删除文件。\n\n'
            + '项目脚本\n自动运行模型生成的项目 Node.js 脚本，读取和修改项目文件。\n\n'
            + '互联网\n使用已启用的联网工具访问网站、查询信息或向外部服务发送数据。\n\n'
            + '这可能造成文件误改、数据丢失或敏感信息泄露，也可能受到不可信内容中的指令影响。请仅在信任当前任务和资料时开启。\n\n'
            + '目录授权和工具权限仍然生效。你可以随时在批准模式菜单中切回“请求批准”或“帮我批准”。',
          confirmText: '确认开启',
          cancelText: '取消',
          tone: 'danger',
        })
        if (!approved) return
      }
      setMode(await window.electronAPI.approvalMode.set(value))
    } catch { setError('批准模式保存失败，请重试。') }
    finally {
      setSaving(false)
      requestAnimationFrame(() => triggerRef.current?.focus())
    }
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
