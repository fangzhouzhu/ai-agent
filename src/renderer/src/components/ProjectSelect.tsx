import React, { useEffect, useRef, useState } from 'react'
import AppIcon from './AppIcon'
import styles from './ProjectSelect.module.css'

interface Props {
  projects: Array<{ id: string; name: string }>
  value: string | null
  onChange: (id: string | null) => void
  onCreate?: () => void
  disabled?: boolean
}

export default function ProjectSelect({ projects, value, onChange, onCreate, disabled }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const selected = projects.find(project => project.id === value)
  const matches = projects.filter(project => project.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  useEffect(() => {
    if (!open) return
    search.current?.focus()
    const outside = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  const close = () => { setOpen(false); trigger.current?.focus() }
  const choose = (id: string | null) => { close(); onChange(id) }
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
    if (!open && !disabled && ['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setQuery(''); setOpen(true); return }
    if (!open || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
    const items = Array.from(root.current?.querySelectorAll<HTMLElement>('input, [data-project-option]') ?? [])
    const index = items.indexOf(document.activeElement as HTMLElement)
    event.preventDefault()
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }

  return <div className={styles.root} ref={root} onKeyDown={onKeyDown}>
    <button type="button" className={styles.trigger} ref={trigger} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-label={`选择项目：${selected?.name ?? '不在项目中工作'}`} onClick={() => { setQuery(''); setOpen(current => !current) }}>
      <AppIcon name="folder" size={15} /><span>{selected?.name ?? '选择项目'}</span>
      <svg width="10" height="6" viewBox="0 0 10 6" aria-hidden="true"><path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
    </button>
    {open && <div className={styles.menu} role="dialog" aria-label="选择工作项目">
      <label className={styles.search}><AppIcon name="search" size={14} /><input ref={search} aria-label="搜索项目" placeholder="搜索项目" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className={styles.list}>
        {matches.map(project => <button type="button" data-project-option key={project.id} className={`${styles.option} ${project.id === value ? styles.selected : ''}`} aria-pressed={project.id === value} onClick={() => choose(project.id)}><AppIcon name="folder" size={15} /><span>{project.name}</span>{project.id === value && <span className={styles.check}><AppIcon name="check" size={16} /></span>}</button>)}
        {!matches.length && <p className={styles.empty}>{projects.length ? '未找到匹配的项目' : '暂无项目'}</p>}
      </div>
      <div className={styles.footer}>
        {onCreate && <button type="button" data-project-option className={styles.option} onClick={() => { close(); onCreate() }}><AppIcon name="plus" size={15} /><span>新建项目</span></button>}
        <button type="button" data-project-option className={styles.option} aria-pressed={!value} onClick={() => choose(null)}><AppIcon name="close" size={15} /><span>不在项目中工作</span>{!value && <span className={styles.check}><AppIcon name="check" size={16} /></span>}</button>
      </div>
    </div>}
  </div>
}
