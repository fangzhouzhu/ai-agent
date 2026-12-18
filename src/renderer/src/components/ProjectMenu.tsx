import React, { useImperativeHandle, useRef, useState } from 'react'
import AppIcon from './AppIcon'
import AppMenu, { type AppMenuItem } from './AppMenu'
import styles from './Sidebar.module.css'

export interface ProjectMenuHandle {
  /** 在指定坐标打开菜单，用于项目名称的右键菜单 */
  openAt: (top: number, left: number, returnFocusTo: HTMLElement | null) => void
}

interface Props {
  name: string
  pinned: boolean
  onPin: () => void
  onOpenFolder: () => void
  onEdit: () => void
  onRemove: () => void
}

const ProjectMenu = React.forwardRef<ProjectMenuHandle, Props>(function ProjectMenu({ name, pinned, onPin, onOpenFolder, onEdit, onRemove }, ref) {
  const [anchor, setAnchor] = useState<{ top: number; left: number; returnFocusTo: HTMLElement | null } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => ({
    openAt: (top, left, returnFocusTo) => setAnchor({ top, left, returnFocusTo: returnFocusTo ?? trigger.current }),
  }), [])
  const openFromTrigger = () => {
    const rect = trigger.current?.getBoundingClientRect()
    if (rect) setAnchor({ top: rect.bottom + 4, left: rect.left, returnFocusTo: trigger.current })
  }
  const items: AppMenuItem[] = [
    { label: pinned ? '取消置顶' : '置顶', icon: 'pin', onSelect: onPin },
    { label: '在资源管理器中打开', icon: 'folder', onSelect: onOpenFolder },
    { label: '编辑', icon: 'settings', onSelect: onEdit },
    { label: '移除项目', icon: 'close', onSelect: onRemove },
  ]
  return <>
    <button ref={trigger} type="button" className={`${styles.projectToggle} ${styles.projectRowAction} ${anchor ? styles.projectRowActionOpen : ''}`} aria-label={`项目 ${name} 的选项`} aria-haspopup="menu" aria-expanded={!!anchor}
      onClick={() => anchor ? setAnchor(null) : openFromTrigger()}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); openFromTrigger() }
      }}><AppIcon name="more" size={16} /></button>
    {anchor && <AppMenu label={`项目 ${name} 的选项`} position={{ top: anchor.top, left: anchor.left }} returnFocusTo={anchor.returnFocusTo} onClose={() => setAnchor(null)} items={items} />}
  </>
})

export default ProjectMenu
