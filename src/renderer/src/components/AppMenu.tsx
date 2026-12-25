import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import AppIcon, { type IconName } from './AppIcon'
import styles from './Sidebar.module.css'

export interface AppMenuItem {
  label: string
  id?: string
  status?: string
  icon?: IconName
  iconLabel?: string
  danger?: boolean
  onSelect: () => void
}

interface Props {
  label: string
  /** 触发点坐标；为 null 时不渲染 */
  position: { top: number; left: number } | null
  /** 关闭菜单后焦点返回的元素 */
  returnFocusTo: HTMLElement | null
  onClose: () => void
  items: AppMenuItem[]
  focusOnOpen?: boolean
  width?: number
}

/** 门户菜单：由按钮或右键打开，方向键与 Enter 可操作，Escape 关闭并还原焦点 */
export default function AppMenu({ label, position, returnFocusTo, onClose, items, focusOnOpen = true, width = 208 }: Props) {
  const [placed, setPlaced] = useState(position)
  const menu = useRef<HTMLDivElement>(null)
  const returnEl = useRef(returnFocusTo)
  returnEl.current = returnFocusTo
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    if (!position || !menu.current) return
    const { width: menuWidth, height } = menu.current.getBoundingClientRect()
    const top = Math.max(8, Math.min(position.top, window.innerHeight - height - 8))
    const left = Math.max(8, Math.min(position.left, window.innerWidth - menuWidth - 8))
    if (top !== position.top || left !== position.left) setPlaced({ top, left })
  }, [position])

  useEffect(() => {
    if (!position) return
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node) && !returnEl.current?.contains(event.target as Node)) onCloseRef.current()
    }
    const scroll = document.getElementById('sidebar-navigation')
    // Focusing an offscreen trigger can queue a scroll event before the menu opens.
    const initialTop = scroll?.scrollTop
    const onScroll = () => {
      if (scroll?.scrollTop !== initialTop) onCloseRef.current()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', onCloseRef.current)
    scroll?.addEventListener('scroll', onScroll)
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !menu.current?.contains(event.target as Node)) onCloseRef.current()
    }
    if (!focusOnOpen) document.addEventListener('keydown', escape)
    const frame = focusOnOpen ? requestAnimationFrame(() => menu.current?.querySelector('button')?.focus()) : 0
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', onCloseRef.current)
      scroll?.removeEventListener('scroll', onScroll)
      document.removeEventListener('keydown', escape)
      cancelAnimationFrame(frame)
    }
  }, [position, focusOnOpen])

  if (!position) return null
  const close = (restoreFocus: boolean) => {
    if (restoreFocus) returnEl.current?.focus()
    onCloseRef.current()
  }
  const staysOpen = (target: Node | null) => Boolean(target && (menu.current?.contains(target) || returnEl.current?.contains(target)))

  return createPortal(
    <div ref={menu} role="menu" aria-label={label} className={styles.moreMenu} style={{ ...placed, width }}
      onBlur={event => { if (!staysOpen(event.relatedTarget as Node | null)) close(false) }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault()
          close(true)
          return
        }
        const buttons = Array.from(menu.current?.querySelectorAll('button') ?? [])
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault()
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
          buttons[next]?.focus()
        }
      }}>
      {items.map(item => (
        <button key={item.id ?? item.label} type="button" role="menuitem"
          className={`${styles.moreMenuItem} ${item.danger ? styles.moreMenuItemDanger : ''}`}
          onClick={() => { close(true); item.onSelect() }}>
          {item.icon && (item.iconLabel
            ? <span className={styles.taskType} data-icon={item.icon} role="img" aria-label={item.iconLabel} title={item.iconLabel}>
                <AppIcon name={item.icon} size={16} />
              </span>
            : <AppIcon name={item.icon} size={16} />)}
          <span className={item.status ? styles.taskTitle : undefined} data-tooltip-overflow={item.status ? '' : undefined}>{item.label}</span>
          {item.status && <span className={styles.taskStatus}>{item.status}</span>}
        </button>
      ))}
    </div>, document.body
  )
}
