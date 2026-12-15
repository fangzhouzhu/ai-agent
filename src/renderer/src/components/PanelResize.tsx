import React, { useState } from 'react'
import styles from './Workbench.module.css'

export default function PanelResize({ side, label, min, max, initial }: {
  side: 'left' | 'right'; label: string; min: number; max: number; initial: number
}) {
  const key = 'centibot-panel-' + side
  const clamp = (width: number) => Math.max(min, Math.min(max, Math.round(width)))
  const [width, setWidth] = useState(() => {
    try { return clamp(Number(localStorage.getItem(key)) || initial) }
    catch { return initial }
  })
  const direction = side === 'left' ? 1 : -1
  function resize(value: number) {
    setWidth(clamp(value))
    try { localStorage.setItem(key, String(clamp(value))) } catch { /* Retain this session's width. */ }
  }
  return <div role="separator" tabIndex={0} aria-label={label} title={label + ' · 拖动调整，双击重置'}
    aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
    className={styles.resize} data-side={side}
    ref={node => node?.parentElement?.style.setProperty('--panel-width', width + 'px')}
    onPointerDown={e => { if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId) }}
    onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      const rect = e.currentTarget.parentElement!.getBoundingClientRect()
      resize(side === 'left' ? e.clientX - rect.left : rect.right - e.clientX)
    }}
    onDoubleClick={() => resize(initial)}
    onKeyDown={e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        resize(width + (e.key === 'ArrowLeft' ? -16 : 16) * direction)
      }
    }} />
}
