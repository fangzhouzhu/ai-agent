import React from 'react'
import AppIcon, { type IconName } from './AppIcon'
import AppMenu, { type AppMenuItem } from './AppMenu'
import styles from './TaskAction.module.css'

type Props = Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'id' | 'disabled' | 'onClick'> & {
  icon: IconName
  label: string
  hint?: string
}

export function TaskAction({ icon, label, hint, ...props }: Props) {
  return <button type="button" className={styles.action} data-icon={icon}
    aria-label={label} title={hint ? label + ' · ' + hint : label} {...props}>
    <AppIcon name={icon} size={icon === 'plus' ? 22 : 18} />
  </button>
}

export function DisclosureChevron() {
  return <AppIcon name="chevronRight" size={15} className={styles.chevron} />
}

export function ActionMenu({ label, icon, items, className, children, disabled }: {
  label: string
  icon: IconName
  items: AppMenuItem[]
  className?: string
  children?: React.ReactNode
  disabled?: boolean
}) {
  const trigger = React.useRef<HTMLButtonElement>(null)
  const [position, setPosition] = React.useState<{ top: number; left: number } | null>(null)
  const close = React.useCallback(() => setPosition(null), [])
  function open() {
    const rect = trigger.current!.getBoundingClientRect()
    setPosition({ top: rect.bottom + 4, left: rect.right - 168 })
  }
  return <>
    <button type="button" ref={trigger} className={className || styles.action} disabled={disabled}
      aria-haspopup="menu" aria-expanded={!!position} aria-label={label} title={label}
      onClick={position ? close : open}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); open() }
      }}>
      <AppIcon name={icon} size={18} />{children}
    </button>
    {position && <AppMenu label={label} width={168} position={position} returnFocusTo={trigger.current}
      items={items} onClose={close} />}
  </>
}
