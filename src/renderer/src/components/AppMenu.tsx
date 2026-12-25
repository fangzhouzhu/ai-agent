import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import AppIcon, { type IconName } from './AppIcon'
import { PrimaryButton } from './FormField'
import styles from './AppMenu.module.css'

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
  id?: string
  focusOnOpen?: boolean
  focusLast?: boolean
  followTrigger?: boolean
  width?: number
}

/** 门户菜单：由按钮或右键打开，方向键与 Enter 可操作，Escape 关闭并还原焦点 */
export default function AppMenu({ id, followTrigger = false, focusLast = false, label, position, returnFocusTo, onClose, items, focusOnOpen = true, width = 208 }: Props) {
  const [placed, setPlaced] = useState(position)
  const isOpen = !!position
  const menu = useRef<HTMLDivElement>(null)
  const returnEl = useRef(returnFocusTo)
  returnEl.current = returnFocusTo
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    if (!position || !menu.current) return
    const place = () => {
      if (!menu.current) return
      const { width: menuWidth, height } = menu.current.getBoundingClientRect()
      const rect = followTrigger ? returnEl.current?.getBoundingClientRect() : null
      const below = rect ? rect.bottom + 4 : position.top
      const preferred = rect && below + height > window.innerHeight - 8 ? rect.top - height - 4 : below
      const top = Math.max(8, Math.min(preferred, window.innerHeight - height - 8))
      const left = Math.max(8, Math.min(rect ? rect.right - menuWidth : position.left, window.innerWidth - menuWidth - 8))
      setPlaced(previous => previous?.top === top && previous.left === left ? previous : { top, left })
    }
    place()
    if (!followTrigger) return
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [position, followTrigger, width, items.length])

  useEffect(() => {
    if (!isOpen) return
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
    const resize = () => onCloseRef.current()
    if (!followTrigger) window.addEventListener('resize', resize)
    scroll?.addEventListener('scroll', onScroll)
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !menu.current?.contains(event.target as Node)) onCloseRef.current()
    }
    if (!focusOnOpen) document.addEventListener('keydown', escape)
    const frame = focusOnOpen ? requestAnimationFrame(() => menu.current?.querySelector<HTMLButtonElement>(focusLast ? 'button:last-child' : 'button')?.focus()) : 0
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', resize)
      scroll?.removeEventListener('scroll', onScroll)
      document.removeEventListener('keydown', escape)
      cancelAnimationFrame(frame)
    }
  }, [isOpen, focusOnOpen, focusLast, followTrigger])

  if (!position) return null
  const close = (restoreFocus: boolean) => {
    if (restoreFocus) returnEl.current?.focus()
    onCloseRef.current()
  }
  const staysOpen = (target: Node | null) => Boolean(target && (menu.current?.contains(target) || returnEl.current?.contains(target)))

  return createPortal(
    <div id={id} ref={menu} role="menu" aria-label={label} className={styles.menu} style={{ ...placed, width }}
      onBlur={event => { if (!staysOpen(event.relatedTarget as Node | null)) close(false) }}
      onKeyDown={event => {
        if (event.key === 'Tab') { close(true); return }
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
          className={`${styles.item} ${item.danger ? styles.danger : ''}`}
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

/** 带触发按钮的操作菜单。右键菜单直接使用 AppMenu。 */
export function ActionMenu({ label, menuLabel = label, icon = 'more', primary, items, className, children, disabled, width = 168 }: {
  label: string
  menuLabel?: string
  icon?: IconName
  primary?: boolean
  items: AppMenuItem[]
  className?: string
  children?: React.ReactNode
  disabled?: boolean
  width?: number
}) {
  const id = React.useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<{ position: DOMRect; last: boolean } | null>(null)
  const open = (last = false) => setAnchor({ position: trigger.current!.getBoundingClientRect(), last })
  const close = () => setAnchor(null)

  const triggerProps: React.ButtonHTMLAttributes<HTMLButtonElement> = {
    disabled, 'aria-haspopup': 'menu', 'aria-expanded': !!anchor, 'aria-controls': anchor ? id : undefined,
    'aria-label': label, title: label,
    onClick: () => anchor ? close() : open(),
    onKeyDown: event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        open(event.key === 'ArrowUp')
      }
    },
  }

  return <>
    {primary
      ? <PrimaryButton ref={trigger} icon={icon} className={className} {...triggerProps}>{children ?? label}</PrimaryButton>
      : <button type="button" ref={trigger} className={className ?? styles.trigger} {...triggerProps}>
          <AppIcon name={icon} size={18} />{children}
        </button>}
    {anchor && <AppMenu followTrigger id={id} label={menuLabel} width={width} focusLast={anchor.last}
      position={{ top: anchor.position.bottom + 4, left: anchor.position.right - width }}
      returnFocusTo={trigger.current} items={items} onClose={close} />}
  </>
}
