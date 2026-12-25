import React from 'react'
import AppIcon, { type IconName } from './AppIcon'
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
