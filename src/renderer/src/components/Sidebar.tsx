import { createPortal } from 'react-dom'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Conversation } from '../types/conversation'
import type { Project } from '../../../preload'
import styles from './Sidebar.module.css'
import AppIcon from './AppIcon'
import PanelResize from './PanelResize'
import ProjectMenu from './ProjectMenu'
import { useAppDialog } from './AppDialogProvider'

export type MainView = 'chat' | 'task' | 'kb' | 'skills' | 'wechat' | 'settings' | 'automation' | 'outputs'

interface Props {
  collapsed: boolean
  projects: Project[]
  activeProjectId: string | null
  onOpenProject: () => void
  onSelectProject: (id: string) => void
  onEditProject: (project: Project) => void
  onUpdateProject: (id: string, name: string | null) => Promise<void>
  projectError: string
  conversations: Conversation[]
  activeId: string | null
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  onRename: (id: string, title: string) => void | Promise<void>
  onOpenSettings: () => void
  onSearch: () => void
  currentView: MainView
  onViewChange: (view: MainView) => void
  runningTaskCount: number
  streamingConversationIds: string[]
  unreadConversationIds: string[]
}

const Sidebar: React.FC<Props> = ({
  collapsed,
  projects, activeProjectId, onOpenProject, onSelectProject, onEditProject, onUpdateProject, projectError,
  conversations,
  activeId,
  onSelect,
  onNew,
  onDelete,
  onRename,
  onOpenSettings,
  onSearch,
  currentView,
  onViewChange,
  runningTaskCount,
  streamingConversationIds,
  unreadConversationIds,
}) => {
  const { confirm, prompt } = useAppDialog()
  const [pinnedProjects, setPinnedProjects] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('centibot-pinned-projects') ?? '[]')
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
    } catch { return [] }
  })
  const [projectActionError, setProjectActionError] = useState('')
  const togglePin = (id: string) => setPinnedProjects(previous => {
    const next = previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]
    try { localStorage.setItem('centibot-pinned-projects', JSON.stringify(next)) } catch { /* Keep usable in memory. */ }
    return next
  })
  const openProjectFolder = async (project: Project) => {
    setProjectActionError('')
    try {
      const error = await window.electronAPI.openPath(project.root)
      if (error) setProjectActionError(`无法打开项目“${project.name}”：${error}`)
    } catch (error) {
      setProjectActionError(`无法打开项目“${project.name}”：${String(error)}`)
    }
  }
  const removeProject = async (project: Project) => {
    if (!await confirm({ title: `移除项目“${project.name}”？`, message: '仅从列表移除，磁盘文件、聊天记录和目录授权仍会保留。', confirmText: '移除', tone: 'danger' })) return
    try { await onUpdateProject(project.id, null); setProjectActionError('') }
    catch (error) { setProjectActionError(String(error)) }
  }
  const [projectsExpanded, setProjectsExpanded] = useState(() => {
    try { return localStorage.getItem('centibot-projects-expanded') !== 'false' }
    catch { return true }
  })
  const [projectExpanded, setProjectExpanded] = useState<Record<string, boolean>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('centibot-project-expanded') ?? '{}')
      return saved && typeof saved === 'object' && !Array.isArray(saved)
        ? Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'boolean')) as Record<string, boolean>
        : {}
    } catch { return {} }
  })
  useEffect(() => {
    try {
      localStorage.setItem('centibot-projects-expanded', String(projectsExpanded))
      localStorage.setItem('centibot-project-expanded', JSON.stringify(projectExpanded))
    } catch { /* Folding remains usable without preference storage. */ }
  }, [projectsExpanded, projectExpanded])
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const [moreOpen, setMoreOpen] = useState(false)
  const [morePosition, setMorePosition] = useState({ top: 0, left: 0 })
  const moreTriggerRef = useRef<HTMLButtonElement>(null)
  const moreMenuRef = useRef<HTMLDivElement>(null)
  const moreCloseTimer = useRef<ReturnType<typeof setTimeout>>()
  const keepMoreOpen = () => clearTimeout(moreCloseTimer.current)
  const closeMoreSoon = () => {
    keepMoreOpen()
    moreCloseTimer.current = setTimeout(() => {
      if (!moreMenuRef.current?.contains(document.activeElement)) setMoreOpen(false)
    }, 160)
  }
  const openMore = () => {
    keepMoreOpen()
    const rect = moreTriggerRef.current?.getBoundingClientRect()
    if (!rect) return
    setMorePosition({ top: Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - 166)), left: Math.max(8, Math.min(collapsed ? rect.left + 3 : rect.left, window.innerWidth - 220)) })
    setMoreOpen(true)
  }
  const focusMoreItem = (last = false) => requestAnimationFrame(() => {
    const items = moreMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    items?.[last ? items.length - 1 : 0]?.focus()
  })
  const handleMoreBlur = (event: React.FocusEvent) => {
    if (!moreMenuRef.current?.contains(event.relatedTarget as Node) && !moreTriggerRef.current?.contains(event.relatedTarget as Node)) setMoreOpen(false)
  }
  useEffect(() => {
    setMoreOpen(false)
    return () => clearTimeout(moreCloseTimer.current)
  }, [collapsed])
  useEffect(() => {
    if (!moreOpen) return
    const outside = (event: PointerEvent) => {
      if (!moreTriggerRef.current?.contains(event.target as Node) && !moreMenuRef.current?.contains(event.target as Node)) setMoreOpen(false)
    }
    const close = () => setMoreOpen(false)
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', close)
    document.getElementById('sidebar-navigation')?.addEventListener('scroll', close)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', close)
      document.getElementById('sidebar-navigation')?.removeEventListener('scroll', close)
    }
  }, [moreOpen])

  const handleNewChat = useCallback(() => {
    onNew()
  }, [onNew])

  const isNew = currentView === 'chat' && !activeId && !activeProjectId
  const sortedConversations = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)
  const streamingSet = new Set(streamingConversationIds)
  const unreadSet = new Set(unreadConversationIds)
  const renderConvStatus = (id: string) => {
    if (streamingSet.has(id)) {
      return <span className={styles.convStatus} data-state="streaming" title="生成中"><AppIcon name="refresh" size={13} /></span>
    }
    if (unreadSet.has(id)) {
      return <span className={styles.convStatus} data-state="done" title="有新回复未读" />
    }
    return null
  }

  useEffect(() => {
    if (!menuOpenId) return

    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpenId(null)
      }
    }

    const popup = menuRef.current?.querySelector<HTMLElement>('[data-chat-actions]')
    popup?.scrollIntoView({ block: 'nearest' })
    popup?.querySelector('button')?.focus({ preventScroll: true })
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [menuOpenId])

  return (
    <aside id="app-sidebar" aria-label="主导航" className={`${styles.sidebar} ${collapsed ? styles.collapsed : ''}`}>
      <div className={styles.header}>
        <button className={styles.brandBtn} aria-label="返回对话" onClick={() => onViewChange('chat')}>
          <span className={styles.logoMark}><AppIcon name="brand" size={34} /></span>
          <span className={styles.logo}>Sage</span>
          {runningTaskCount > 0 && <span className={styles.countBadge}>{runningTaskCount}</span>}
        </button>
        <button type="button" className={styles.searchButton} onClick={onSearch} aria-label="搜索聊天记录" title="搜索聊天记录（Ctrl+K）"><AppIcon name="search" /></button>
      </div>

      <nav className={styles.primaryNav} aria-label="功能">
        <button className={`${styles.navItem} ${isNew ? styles.navItemActive : ''}`} aria-current={isNew ? 'page' : undefined} onClick={handleNewChat} aria-label="新对话" title="新对话">
          <span className={styles.navIcon}>
            <AppIcon name="newChat" />
          </span>
          <span>新对话</span>
        </button>
        <button
          aria-label="任务中心" title="任务中心"
          aria-current={currentView === 'task' ? 'page' : undefined}
          className={`${styles.navItem} ${currentView === 'task' ? styles.navItemActive : ''}`}
          onClick={() => onViewChange('task')}
        >
          <span className={styles.navIcon}><AppIcon name="tasks" /></span>
          <span>任务中心</span>
          {runningTaskCount > 0 && <span className={styles.countBadge}>{runningTaskCount}</span>}
        </button>
        <button type="button" aria-label="定时任务" title="定时任务"
          aria-current={currentView === 'automation' ? 'page' : undefined}
          className={`${styles.navItem} ${currentView === 'automation' ? styles.navItemActive : ''}`}
          onClick={() => onViewChange('automation')}>
          <span className={styles.navIcon}><AppIcon name="clock" /></span><span>定时任务</span>
        </button>
        <button
          ref={moreTriggerRef} type="button" aria-label="更多" aria-haspopup="menu" aria-expanded={moreOpen} aria-controls={moreOpen ? 'sidebar-more-menu' : undefined}
          className={`${styles.navItem} ${currentView === 'kb' || currentView === 'skills' || currentView === 'wechat' || currentView === 'outputs' ? styles.navItemActive : ''}`}
          onMouseEnter={openMore} onMouseLeave={closeMoreSoon} onBlur={handleMoreBlur}
          onClick={event => { openMore(); if (event.detail === 0) focusMoreItem() }}
          onKeyDown={event => {
            if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
              event.preventDefault()
              openMore()
              focusMoreItem(event.key === 'ArrowUp')
            }
            if (event.key === 'Escape') { keepMoreOpen(); setMoreOpen(false) }
          }}
        >
          <span className={styles.navIcon}><AppIcon name="apps" /></span><span>更多</span>
        </button>
        {moreOpen && createPortal(
          <div ref={moreMenuRef} id="sidebar-more-menu" role="menu" aria-label="更多功能" className={styles.moreMenu} style={morePosition}
            onMouseEnter={keepMoreOpen} onMouseLeave={closeMoreSoon} onBlur={handleMoreBlur}
            onKeyDown={event => {
              if (event.key === 'Escape') { event.preventDefault(); keepMoreOpen(); setMoreOpen(false); moreTriggerRef.current?.focus() }
              if (event.key === 'Tab') { keepMoreOpen(); setMoreOpen(false); moreTriggerRef.current?.focus() }
              const items = Array.from(moreMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])
              const index = items.indexOf(document.activeElement as HTMLButtonElement)
              if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault()
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
                items[next]?.focus()
              }
            }}>
            {([{ view: 'outputs', icon: 'document', label: '成果中心' }, { view: 'kb', icon: 'knowledge', label: '知识库' }, { view: 'skills', icon: 'extensions', label: '插件中心' }, { view: 'wechat', icon: 'wechat', label: '微信 ClawBot' }] as const).map(item => (
              <button key={item.view} type="button" role="menuitem" tabIndex={-1} aria-current={currentView === item.view ? 'page' : undefined} className={`${styles.moreMenuItem} ${currentView === item.view ? styles.moreMenuItemActive : ''}`} onClick={() => { keepMoreOpen(); setMoreOpen(false); onViewChange(item.view); moreTriggerRef.current?.focus() }}>
                <span className={styles.navIcon}><AppIcon name={item.icon} /></span><span className={styles.moreMenuItemLabel}>{item.label}</span>{currentView === item.view && <span className={styles.moreMenuCheck} aria-hidden="true"><AppIcon name="check" size={16} /></span>}
              </button>
            ))}
          </div>, document.body
        )}
      </nav>

      <div id="sidebar-navigation" className={styles.scrollArea}>
        <section className={styles.section}>
          <div className={styles.sectionTitle}>
            {!collapsed && <button type="button" className={styles.groupToggle} aria-label={projectsExpanded ? '收起项目列表' : '展开项目列表'} aria-expanded={projectsExpanded} aria-controls="project-list" onClick={() => setProjectsExpanded(value => !value)}>
              <span className={styles.chevron} data-expanded={projectsExpanded}><AppIcon name="chevronRight" size={14} /></span><span>项目</span>
            </button>}
            <button type="button" className={styles.projectAdd} onClick={onOpenProject} title="打开本地项目（允许读写）" aria-label="打开本地项目"><AppIcon name="plus" size={16} /></button>
          </div>
          {projectError && <div className={styles.emptyText} role="alert">{projectError}</div>}
          {projectActionError && <div className={styles.emptyText} role="alert">{projectActionError}</div>}
          {(collapsed || projectsExpanded) && <div id="project-list" className={styles.sectionBody}>
            {projects.length === 0 && !collapsed && <button className={styles.navItem} onClick={onOpenProject}><span className={styles.navIcon}><AppIcon name="folder" /></span>打开本地项目</button>}
            {[...projects].sort((a, b) => Number(pinnedProjects.includes(b.id)) - Number(pinnedProjects.includes(a.id))).map(project => {
              const expanded = projectExpanded[project.id] ?? false
              const chats = sortedConversations.filter(conv => conv.projectId === project.id)
              const projectChatActive = chats.some(conv => conv.id === activeId)
              return <div key={project.id}>
                <div className={`${styles.projectRow} ${currentView === 'chat' && activeProjectId === project.id && !projectChatActive ? styles.projectRowActive : ''}`}>
                  {!collapsed && <button type="button" className={styles.projectToggle}
                    aria-label={`${expanded ? '收起' : '展开'}项目对话 ${project.name}`}
                    aria-expanded={expanded} aria-controls={expanded ? `project-chats-${project.id}` : undefined}
                    onClick={() => setProjectExpanded(previous => ({ ...previous, [project.id]: !expanded }))}>
                    <AppIcon name="folder" size={19} />
                    <span className={styles.chevron} data-expanded={expanded}><AppIcon name="chevronRight" size={15} /></span>
                  </button>}
                  <button className={`${styles.navItem} ${currentView === 'chat' && activeProjectId === project.id && !projectChatActive ? styles.navItemActive : ''}`}
                    aria-label={`打开项目 ${project.name}`} title={project.name} onClick={() => {
                      if (!collapsed) setProjectExpanded(previous => ({ ...previous, [project.id]: true }))
                      onSelectProject(project.id)
                    }}>
                    {collapsed && <span className={styles.navIcon}><AppIcon name="folder" /></span>}
                    <span className={styles.itemTitle}>{project.name}</span>{pinnedProjects.includes(project.id) && !collapsed && <AppIcon name="pin" size={13} />}
                  </button>
                  {!collapsed && <ProjectMenu
                    name={project.name}
                    pinned={pinnedProjects.includes(project.id)}
                    onPin={() => togglePin(project.id)}
                    onOpenFolder={() => void openProjectFolder(project)}
                    onEdit={() => onEditProject(project)}
                    onRemove={() => void removeProject(project)}
                  />}
                </div>
                {!collapsed && expanded && <div id={`project-chats-${project.id}`} className={styles.projectChats}>
                  {chats.length === 0 ? <div className={styles.projectEmpty}>暂无项目对话</div> : chats.map(conv => <button key={conv.id} className={`${styles.navItem} ${styles.projectChat} ${currentView === 'chat' && activeId === conv.id ? styles.navItemActive : ''}`} onClick={() => onSelect(conv.id)} title={conv.title}><span className={styles.itemTitle}>{conv.title}</span>{renderConvStatus(conv.id)}</button>)}
                </div>}
              </div>
            })}
          </div>}
        </section>

        <section className={`${styles.section} ${styles.recentSection}`}>
          <div className={styles.sectionTitle}>最近</div>
          <div className={styles.sectionBody}>
            <div className={styles.sectionContent}>
              {sortedConversations.length === 0 ? (
                <div className={styles.emptyText}>暂无对话记录</div>
              ) : (
                <div className={styles.list}>
                  {sortedConversations.map((conv) => {
                    return (
                      <div
                        key={conv.id}
                        className={`${styles.listItem} ${
                          currentView === 'chat' && conv.id === activeId ? styles.active : ''
                        }`}
                      >
                        <button type="button" className={styles.openChat} onClick={() => onSelect(conv.id)}
                          aria-current={currentView === 'chat' && conv.id === activeId ? 'page' : undefined} title={conv.title}>
                          <span className={styles.navIcon}><AppIcon name="chat" size={17} /></span>
                          <span className={styles.itemTitle}>{conv.title}</span>
                          {renderConvStatus(conv.id)}
                        </button>
                        <div className={styles.itemMenuWrap} ref={menuOpenId === conv.id ? menuRef : null}
                          onKeyDown={event => {
                            if (event.key === 'Escape' && menuOpenId === conv.id) {
                              setMenuOpenId(null)
                              event.currentTarget.querySelector('button')?.focus()
                            }
                          }}
                          onBlur={event => {
                            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && menuOpenId === conv.id) setMenuOpenId(null)
                          }}>
                          <button
                            type="button"
                            className={`${styles.itemMenuBtn} ${menuOpenId === conv.id ? styles.itemMenuBtnVisible : ''}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setMenuOpenId((prev) => (prev === conv.id ? null : conv.id))
                            }}
                            title="更多操作"
                            aria-expanded={menuOpenId === conv.id}
                            aria-label={`更多操作，${conv.title}`}
                          >
                            <AppIcon name="more" size={16} />
                          </button>
                          {menuOpenId === conv.id && (
                            <div data-chat-actions className={styles.itemMenuDropdown} onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                className={styles.itemMenuAction}
                                onClick={async () => {
                                  menuRef.current?.querySelector('button')?.focus()
                                  setMenuOpenId(null)
                                  const nextTitle = await prompt({
                                    title: '编辑对话名称',
                                    initialValue: conv.title,
                                    placeholder: '请输入新的对话名称',
                                  })
                                  if (nextTitle && nextTitle.trim()) {
                                    await onRename(conv.id, nextTitle)
                                  }
                                }}
                              >
                                重命名
                              </button>
                              <button
                                type="button"
                                className={`${styles.itemMenuAction} ${styles.itemMenuActionDanger}`}
                                onClick={async () => {
                                  menuRef.current?.querySelector('button')?.focus()
                                  setMenuOpenId(null)
                                  if (
                                    await confirm({
                                      title: '确认删除对话？',
                                      message: `删除后，“${conv.title}”聊天记录将不可恢复。`,
                                      confirmText: '删除',
                                      tone: 'danger',
                                    })
                                  ) {
                                    onDelete(conv.id)
                                  }
                                }}
                              >
                                删除
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      <div className={styles.footer}>
        <button
          className={styles.navItem}
          type="button"
          onClick={onOpenSettings}
          title="打开设置"
          aria-label="打开设置"
        >
          <span className={styles.navIcon}><AppIcon name="settings" /></span>
          <span>设置</span>
        </button>
      </div>
      {!collapsed && <PanelResize side="left" label="调整侧栏宽度" min={208} max={380} initial={248} />}
    </aside>
  )
}

export default Sidebar
