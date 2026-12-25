import React, { useState } from 'react'
import AppMenu, { type AppMenuItem } from './AppMenu'

interface Props extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  name: string
  pinned: boolean
  onPin: () => void
  onOpenFolder: () => void
  onEdit: () => void
  onRemove: () => void
}

export default function ProjectFolderButton({ name, pinned, onPin, onOpenFolder, onEdit, onRemove, ...button }: Props) {
  const [anchor, setAnchor] = useState<{ top: number; left: number; returnFocusTo: HTMLButtonElement } | null>(null)
  function openMenu(target: HTMLButtonElement, x = 0, y = 0) {
    const rect = target.getBoundingClientRect()
    const position = x || y ? { top: y, left: x } : { top: rect.top, left: rect.right }
    setAnchor({ ...position, returnFocusTo: target })
  }
  const items: AppMenuItem[] = [
    { label: pinned ? '取消置顶' : '置顶', icon: 'pin', onSelect: onPin },
    { label: '在资源管理器中打开', icon: 'folder', onSelect: onOpenFolder },
    { label: '编辑', icon: 'edit', onSelect: onEdit },
    { label: '移除项目', icon: 'close', onSelect: onRemove },
  ]
  return <>
    <button {...button} type="button" title={name} aria-haspopup="menu" aria-keyshortcuts="Shift+F10"
      onContextMenu={event => {
        event.preventDefault()
        openMenu(event.currentTarget, event.clientX, event.clientY)
      }}
      onKeyDown={event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
        event.preventDefault()
        openMenu(event.currentTarget)
      }} />
    {anchor && <AppMenu label={`项目 ${name} 的选项`} position={{ top: anchor.top, left: anchor.left }} returnFocusTo={anchor.returnFocusTo} onClose={() => setAnchor(null)} items={items} />}
  </>
}
