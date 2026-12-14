import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import AppIcon from './AppIcon'
import styles from './Sidebar.module.css'

interface Props {
  name: string
  pinned: boolean
  onPin: () => void
  onOpenFolder: () => void
  onEdit: () => void
  onRemove: () => void
}

export default function ProjectMenu({ name, pinned, onPin, onOpenFolder, onEdit, onRemove }: Props) {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const keep = () => clearTimeout(timer.current)
  const close = () => { keep(); setPosition(null) }
  const leave = () => { keep(); timer.current = setTimeout(close, 160) }
  const open = () => {
    keep()
    const rect = trigger.current?.getBoundingClientRect()
    if (rect) setPosition({ top: rect.bottom + 4, left: rect.left })
  }
  useLayoutEffect(() => {
    if (!position || !menu.current) return
    const { width, height } = menu.current.getBoundingClientRect()
    const top = Math.max(8, Math.min(position.top, window.innerHeight - height - 8))
    const left = Math.max(8, Math.min(position.left, window.innerWidth - width - 8))
    if (top !== position.top || left !== position.left) setPosition({ top, left })
  }, [position])
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!position) return
    const outside = (event: PointerEvent) => {
      if (!trigger.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) close()
    }
    const scroll = document.getElementById('sidebar-navigation')
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', close)
    scroll?.addEventListener('scroll', close)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', close)
      scroll?.removeEventListener('scroll', close)
    }
  }, [position])
  const blur = (event: React.FocusEvent) => {
    if (!menu.current?.contains(event.relatedTarget as Node) && !trigger.current?.contains(event.relatedTarget as Node)) close()
  }
  return <>
    <button ref={trigger} type="button" className={`${styles.projectToggle} ${styles.projectMenuTrigger} ${position ? styles.projectMenuOpen : ''}`} aria-label={`项目 ${name} 的选项`} aria-haspopup="menu" aria-expanded={!!position}
      onMouseEnter={open} onMouseLeave={leave} onClick={open} onBlur={blur}
      onKeyDown={event => {
        if (event.key === 'Escape') close()
        if (event.key === 'ArrowDown') { event.preventDefault(); open(); requestAnimationFrame(() => menu.current?.querySelector('button')?.focus()) }
      }}><AppIcon name="more" size={16} /></button>
    {position && createPortal(<div ref={menu} role="menu" aria-label={`项目 ${name} 的选项`} className={styles.moreMenu} style={{ ...position, width: 224 }}
      onMouseEnter={keep} onMouseLeave={leave} onBlur={blur}
      onKeyDown={event => {
        if (event.key === 'Escape') { close(); trigger.current?.focus() }
        const items = Array.from(menu.current?.querySelectorAll('button') ?? [])
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault()
          items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
        }
      }}>
      {[
        { label: pinned ? '取消置顶' : '置顶', icon: 'pin' as const, action: onPin },
        { label: '在文件资源管理器中打开', icon: 'folder' as const, action: onOpenFolder },
        { label: '编辑', icon: 'settings' as const, action: onEdit },
        { label: '移除项目', icon: 'close' as const, action: onRemove },
      ].map(item => <button key={item.label} type="button" role="menuitem" className={styles.moreMenuItem} onClick={() => { close(); trigger.current?.focus(); item.action() }}><AppIcon name={item.icon} size={17} /><span>{item.label}</span></button>)}
    </div>, document.body)}
  </>
}
