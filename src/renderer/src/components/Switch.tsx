import React from 'react'
import styles from './Switch.module.css'

type SwitchProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'role' | 'className'> & { compact?: boolean }

// The surrounding label can include visible text in the click target.
export function Switch({ compact, ...props }: SwitchProps) {
  return (
    <span className={styles.control} data-compact={compact || undefined}>
      <input {...props} type="checkbox" role="switch" />
      <span className={styles.track} aria-hidden="true"><span /></span>
    </span>
  )
}

export function SwitchButton({ checked, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { checked: boolean }) {
  return (
    <button {...props} type="button" role="switch" aria-checked={checked} className={styles.track}>
      <span aria-hidden="true" />
    </button>
  )
}
