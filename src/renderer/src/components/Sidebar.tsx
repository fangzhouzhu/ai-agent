import { createPortal } from 'react-dom'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Conversation } from '../types/conversation'
import type { Project, Task } from '../../../preload'
import styles from './Sidebar.module.css'
import AppIcon from './AppIcon'
import PanelResize from './PanelResize'
import ProjectMenu, { type ProjectMenuHandle } from './ProjectMenu'
import AppMenu, { type AppMenuItem } from './AppMenu'
import { useAppDialog } from './AppDialogProvider'

export type MainView = 'chat' | 'task' | 'kb' | 'skills' | 'wechat' | 'settings' | 'outputs'

const CONV_MENU_WIDTH = 168

function ConversationTitle({ title }: { title: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const box = ref.current!
    const text = box.firstElementChild!
    const update = () => box.toggleAttribute('data-overflow', text.getBoundingClientRect().width > box.getBoundingClientRect().width)
    const observer = new ResizeObserver(update)
    observer.observe(box)
    observer.observe(text)
    return () => observer.disconnect()
  }, [])

  return <span ref={ref} className={styles.conversationTitle}><span>{title}</span></span>
}

export type ActiveTask = Pick<Task, 'id' | 'title' | 'status' | 'scheduleId'>

interface Props {
  collapsed: boolean
  projects: Project[]
  activeProjectId: string | null
  onOpenProject: () => void
  onSelectProject: (id: string) => void
  onEditProject: (project: Project) => void
  onUpdateProject: (id: string, name: string | null) => Promise<void>
  projectError: string
  approvalIds?: string[]
  conversations: Conversation[]
  activeId: string | null
  onSelect: (id: string) => void
  onNew: () => void
  onNewInProject: (projectId: string) => void
  onDelete: (id: string) => void
  onRename: (id: string, title: string) => void | Promise<void>
  onOpenSettings: () => void
  onSearch: () => void
  currentView: MainView
  onViewChange: (view: MainView) => void
  activeTasks: ActiveTask[]
  onOpenTask: (id: string) => void
  streamingConversationIds: string[]
  unreadConversationIds: string[]
}

function TaskBadge({ tasks, onOpen }: { tasks: Props['activeTasks']; onOpen: Props['onOpenTask'] }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const [names, setNames] = useState(new Map<string, string>())
  const showNames = !!position && tasks.some(task => task.scheduleId)
  useEffect(() => {
    if (!showNames) return
    let disposed = false
    void window.electronAPI.automation.list().then(plans => {
      if (!disposed) setNames(new Map(plans.map(plan => [plan.id, plan.name])))
    }).catch(() => { if (!disposed) setNames(new Map()) })
    return () => { disposed = true }
  }, [showNames])
  const [keyboard, setKeyboard] = useState(false)
  const timer = useRef<number>()
  const cancelClose = useCallback(() => window.clearTimeout(timer.current), [])
  useEffect(() => cancelClose, [cancelClose])
  const close = useCallback(() => {
    cancelClose()
    setPosition(null)
    setKeyboard(false)
  }, [cancelClose])
  function show(focus: boolean) {
    cancelClose()
    const rect = trigger.current!.getBoundingClientRect()
    setPosition({ top: rect.bottom + 4, left: rect.left })
    setKeyboard(focus)
  }
  function open(id: string) {
    close()
    onOpen(id)
  }
  return <div className={styles.taskBadge}
    onMouseEnter={cancelClose}
    onMouseLeave={() => {
      if (!keyboard) timer.current = window.setTimeout(close, 240)
    }}>
    <button type="button" ref={trigger} className={styles.countBadge}
      aria-label={`查看活动任务，共 ${tasks.length} 项`} aria-haspopup="menu" aria-expanded={!!position}
      onMouseEnter={() => { if (!position) show(false) }}
      onClick={() => tasks.length === 1 ? open(tasks[0].id) : keyboard ? close() : show(true)}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); show(true) }
      }}>{tasks.length}</button>
    {position && <AppMenu label="活动任务" position={position} width={320} focusOnOpen={keyboard}
      returnFocusTo={trigger.current} onClose={close}
      items={tasks.map(task => ({
        id: task.id, label: (task.scheduleId && names.get(task.scheduleId)) || task.title.replace(/^>\s*/, '') || '未命名任务',
        icon: task.scheduleId ? 'clock' : 'document',
        iconLabel: task.scheduleId ? '定时任务' : '普通任务',
        status: task.status === 'pending' ? '排队中' : task.status === 'waiting_for_approval' ? '待审批' : '进行中',
        onSelect: () => open(task.id),
      }))}/>}
  </div>
}

const Sidebar: React.FC<Props> = ({
  collapsed,
  projects, activeProjectId, onOpenProject, onSelectProject, onEditProject, onUpdateProject, projectError,
  approvalIds = [],
  conversations,
  activeId,
  onSelect,
  onNew,
  onNewInProject,
  onDelete,
  onRename,
  onOpenSettings,
  onSearch,
  currentView,
  onViewChange,
  activeTasks = [], onOpenTask,
  streamingConversationIds,
  unreadConversationIds,
}) => {
  const { confirm, prompt } = useAppDialog()
  const [pinnedProjects, setPinnedProjects] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('sage-pinned-projects') ?? '[]')
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
    } catch { return [] }
  })
  // 会话置顶仅影响侧栏排序，不改动会话本身
  const [pinnedConversations, setPinnedConversations] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('sage-pinned-conversations') ?? '[]')
      return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
    } catch { return [] }
  })
  const togglePinConversation = (id: string) => setPinnedConversations(previous => {
    const next = previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]
    try { localStorage.setItem('sage-pinned-conversations', JSON.stringify(next)) } catch { /* Keep usable in memory. */ }
    return next
  })
  const [projectActionError, setProjectActionError] = useState('')
  const togglePin = (id: string) => setPinnedProjects(previous => {
    const next = previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]
    try { localStorage.setItem('sage-pinned-projects', JSON.stringify(next)) } catch { /* Keep usable in memory. */ }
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
    try { return localStorage.getItem('sage-projects-expanded') !== 'false' }
    catch { return true }
  })
  const [recentExpanded, setRecentExpanded] = useState(() => {
    try { return localStorage.getItem('sage-recent-expanded') !== 'false' }
    catch { return true }
  })
  const [projectExpanded, setProjectExpanded] = useState<Record<string, boolean>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('sage-project-expanded') ?? '{}')
      return saved && typeof saved === 'object' && !Array.isArray(saved)
        ? Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'boolean')) as Record<string, boolean>
        : {}
    } catch { return {} }
  })
  useEffect(() => {
    try {
      localStorage.setItem('sage-projects-expanded', String(projectsExpanded))
      localStorage.setItem('sage-recent-expanded', String(recentExpanded))
      localStorage.setItem('sage-project-expanded', JSON.stringify(projectExpanded))
    } catch { /* Folding remains usable without preference storage. */ }
  }, [projectsExpanded, recentExpanded, projectExpanded])
  // 会话菜单：列表行的“更多”按钮与右键共用
  const [convMenu, setConvMenu] = useState<{ id: string; top: number; left: number; returnFocusTo: HTMLElement } | null>(null)
  const closeConvMenu = useCallback(() => setConvMenu(null), [])
  const projectMenus = useRef(new Map<string, ProjectMenuHandle>())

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
    // 菜单向右飞出到侧边栏右侧，纵向与触发项顶对齐并限制在视口内
    setMorePosition({ top: Math.max(8, Math.min(rect.top, window.innerHeight - 166)), left: Math.min(rect.right + 8, window.innerWidth - 220) })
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
  const isPinnedConversation = (id: string) => pinnedConversations.includes(id)
  const sortedConversations = [...conversations].sort((a, b) =>
    Number(isPinnedConversation(b.id)) - Number(isPinnedConversation(a.id)) || b.updatedAt - a.updatedAt
  )
  const streamingSet = new Set(streamingConversationIds)
  const unreadSet = new Set(unreadConversationIds)
  const convMenuTarget = convMenu ? conversations.find(conv => conv.id === convMenu.id) ?? null : null
  const convMenuItems = (conv: Conversation): AppMenuItem[] => [
    { label: isPinnedConversation(conv.id) ? '取消置顶' : '置顶', icon: 'pin', onSelect: () => togglePinConversation(conv.id) },
    {
      label: '重命名', icon: 'edit', onSelect: async () => {
        const nextTitle = await prompt({ title: '编辑对话名称', initialValue: conv.title, placeholder: '请输入新的对话名称' })
        if (nextTitle && nextTitle.trim()) await onRename(conv.id, nextTitle)
      },
    },
    {
      label: '删除', icon: 'trash', danger: true, onSelect: async () => {
        if (await confirm({ title: '确认删除对话？', message: `删除后，“${conv.title}”聊天记录将不可恢复。`, confirmText: '删除', tone: 'danger' })) onDelete(conv.id)
      },
    },
  ]
  const renderConvStatus = (id: string) => {
    if (streamingSet.has(id)) {
      return (
        <span className={styles.convStatus} data-state="streaming" role="img" aria-label="正在回复" title="正在回复">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="7" cy="7" r="5.5" opacity=".18" />
            <circle cx="7" cy="7" r="5.5" strokeDasharray="23 12" strokeLinecap="round">
              <animateTransform attributeName="transform" type="rotate" from="0 7 7" to="360 7 7" dur="0.8s" repeatCount="indefinite" />
            </circle>
          </svg>
        </span>
      )
    }
    if (unreadSet.has(id)) {
      return <span className={styles.convStatus} data-state="done" title="有新回复未读" />
    }
    return null
  }

  const renderConversation = (conv: Conversation, inProject: boolean) => {
    const menuOpen = convMenu?.id === conv.id
    const openMenu = (top: number, left: number, returnFocusTo: HTMLElement) => setConvMenu({ id: conv.id, top, left, returnFocusTo })
    return (
      <div
        key={conv.id}
        className={`${styles.listItem} ${currentView === 'chat' && conv.id === activeId ? styles.active : ''}`}
        onContextMenu={event => {
          event.preventDefault()
          // 键盘触发的右键菜单没有坐标，此时贴着行右缘展开
          const anchor = event.clientX || event.clientY
            ? { top: event.clientY, left: event.clientX }
            : (() => { const rect = event.currentTarget.getBoundingClientRect(); return { top: rect.top, left: rect.right } })()
          openMenu(anchor.top, anchor.left, event.currentTarget.querySelector('button') as HTMLElement)
        }}
      >
        <button type="button" className={`${styles.openChat} ${inProject ? styles.projectChat : ''}`} onClick={() => { closeConvMenu(); onSelect(conv.id) }}
          aria-current={currentView === 'chat' && conv.id === activeId ? 'page' : undefined} title={conv.title}>
          <ConversationTitle title={conv.title} />
          {isPinnedConversation(conv.id) && <span className={styles.pinMark} title="已置顶"><AppIcon name="pin" size={12} /></span>}
          {approvalIds.includes(conv.id) ? <span className={styles.countBadge}>待审批 {approvalIds.filter(id => id === conv.id).length}</span> : renderConvStatus(conv.id)}
        </button>
        <button
          type="button"
          className={`${styles.itemMenuBtn} ${menuOpen ? styles.itemMenuBtnVisible : ''}`}
          aria-haspopup="menu" aria-expanded={menuOpen}
          onClick={event => {
            if (menuOpen) { setConvMenu(null); return }
            const rect = event.currentTarget.getBoundingClientRect()
            openMenu(rect.bottom + 4, rect.right - CONV_MENU_WIDTH, event.currentTarget)
          }}
          title="更多操作"
          aria-label={`更多操作，${conv.title}`}
        >
          <AppIcon name="more" size={16} />
        </button>
      </div>
    )
  }

  return (
    <aside id="app-sidebar" aria-label="主导航" className={`${styles.sidebar} ${collapsed ? styles.collapsed : ''}`}>
      <div className={styles.header}>
        <button className={styles.brandBtn} aria-label="返回对话" title="返回对话" onClick={() => onViewChange('chat')}>
          <span className={styles.logoMark}><AppIcon name="brand" size={34} /></span>
          <span className={styles.logo}>Sage</span>
        </button>
        <button type="button" className={styles.searchButton} onClick={onSearch} aria-label="搜索聊天记录" title="搜索聊天记录（Ctrl+K）"><AppIcon name="search" size={18} /></button>
      </div>

      <nav className={styles.primaryNav} aria-label="功能">
        <button className={`${styles.navItem} ${isNew ? styles.navItemActive : ''}`} aria-current={isNew ? 'page' : undefined} onClick={handleNewChat} aria-label="新对话" title="新对话">
          <span className={styles.navIcon}>
            <AppIcon name="edit" size={18} />
          </span>
          <span>新对话</span>
        </button>
        <div className={styles.taskNav}>
          <button
            aria-label="任务中心" title="任务中心"
            aria-current={currentView === 'task' ? 'page' : undefined}
            className={`${styles.navItem} ${currentView === 'task' ? styles.navItemActive : ''}`}
            onClick={() => onViewChange('task')}
          >
            <span className={styles.navIcon}><AppIcon name="checklist" size={18} /></span>
            <span>任务中心</span>
          </button>
          {!collapsed && activeTasks.length > 0 && <TaskBadge tasks={activeTasks} onOpen={onOpenTask}/>}
        </div>
        <button type="button" aria-label="资料空间" title="资料空间"
          aria-current={currentView === 'outputs' ? 'page' : undefined}
          className={`${styles.navItem} ${currentView === 'outputs' ? styles.navItemActive : ''}`}
          onClick={() => onViewChange('outputs')}>
          <span className={styles.navIcon}><AppIcon name="library" size={18} /></span>
          <span>资料空间</span>
        </button>
        <button
          ref={moreTriggerRef} type="button" aria-label="更多" aria-haspopup="menu" aria-expanded={moreOpen} aria-controls={moreOpen ? 'sidebar-more-menu' : undefined}
          className={`${styles.navItem} ${currentView === 'kb' || currentView === 'skills' || currentView === 'wechat' ? styles.navItemActive : ''}`}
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
          <span className={styles.navIcon}><AppIcon name="apps" size={18} /></span><span>更多</span>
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
            {([{ view: 'kb', icon: 'knowledge', label: '知识库' }, { view: 'skills', icon: 'extensions', label: '插件中心' }, { view: 'wechat', icon: 'wechat', label: '微信 ClawBot' }] as const).map(item => (
              <button key={item.view} type="button" role="menuitem" tabIndex={-1} aria-current={currentView === item.view ? 'page' : undefined} className={`${styles.moreMenuItem} ${currentView === item.view ? styles.moreMenuItemActive : ''}`} onClick={() => { keepMoreOpen(); setMoreOpen(false); onViewChange(item.view); moreTriggerRef.current?.focus() }}>
                <span className={styles.navIcon}><AppIcon name={item.icon} size={18} /></span><span className={styles.moreMenuItemLabel}>{item.label}</span>{currentView === item.view && <span className={styles.moreMenuCheck} aria-hidden="true"><AppIcon name="check" size={16} /></span>}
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
            <button type="button" className={styles.projectAdd} onClick={onOpenProject} title="打开本地项目" aria-label="打开本地项目"><AppIcon name="plus" size={16} /></button>
          </div>
          {projectError && <div className={styles.emptyText} role="alert">{projectError}</div>}
          {projectActionError && <div className={styles.emptyText} role="alert">{projectActionError}</div>}
          {(collapsed || projectsExpanded) && <div id="project-list" className={styles.sectionBody}>
            {projects.length === 0 && !collapsed && <button className={styles.navItem} onClick={onOpenProject}><span className={styles.navIcon}><AppIcon name="folder" size={18} /></span>打开本地项目</button>}
            {[...projects].sort((a, b) => Number(pinnedProjects.includes(b.id)) - Number(pinnedProjects.includes(a.id))).map(project => {
              const expanded = projectExpanded[project.id] ?? false
              const chats = sortedConversations.filter(conv => conv.projectId === project.id)
              const projectChatActive = chats.some(conv => conv.id === activeId)
              return <div key={project.id}>
                <div className={`${styles.projectRow} ${currentView === 'chat' && activeProjectId === project.id && !projectChatActive ? styles.projectRowActive : ''}`}>
                  <button type="button" className={`${styles.navItem} ${currentView === 'chat' && activeProjectId === project.id && !projectChatActive ? styles.navItemActive : ''}`}
                    title={project.name}
                    aria-label={collapsed ? `打开项目 ${project.name}` : `${expanded ? '收起' : '展开'}项目对话 ${project.name}`}
                    aria-expanded={collapsed ? undefined : expanded}
                    aria-controls={!collapsed && expanded ? `project-chats-${project.id}` : undefined}
                    onClick={() => {
                      if (collapsed) onSelectProject(project.id)
                      else setProjectExpanded(previous => ({ ...previous, [project.id]: !previous[project.id] }))
                    }}
                    onContextMenu={event => {
                      event.preventDefault()
                      projectMenus.current.get(project.id)?.openAt(event.clientY, event.clientX, event.currentTarget)
                    }}>
                    <span className={collapsed ? styles.navIcon : styles.projectFolder}><AppIcon name="folder" size={18} /></span>
                    <span className={styles.itemTitle}>{project.name}</span>{pinnedProjects.includes(project.id) && !collapsed && <AppIcon name="pin" size={13} />}
                  </button>
                  {!collapsed && <>
                    <button type="button" className={`${styles.projectToggle} ${styles.projectRowAction}`} title="新建对话" aria-label={`在 ${project.name} 中新建对话`}
                      onClick={() => onNewInProject(project.id)}>
                      <AppIcon name="edit" size={14} />
                    </button>
                    <ProjectMenu
                      ref={element => { if (element) projectMenus.current.set(project.id, element); else projectMenus.current.delete(project.id) }}
                      name={project.name}
                      pinned={pinnedProjects.includes(project.id)}
                      onPin={() => togglePin(project.id)}
                      onOpenFolder={() => void openProjectFolder(project)}
                      onEdit={() => onEditProject(project)}
                      onRemove={() => void removeProject(project)}
                    />
                  </>}
                </div>
                {!collapsed && expanded && <div id={`project-chats-${project.id}`} className={styles.projectChats}>
                  {chats.length === 0 ? <div className={styles.projectEmpty}>暂无项目对话</div> : chats.map(conv => renderConversation(conv, true))}
                </div>}
              </div>
            })}
          </div>}
        </section>

        <section className={`${styles.section} ${styles.recentSection}`}>
          <div className={styles.sectionTitle}>
            <button type="button" className={styles.groupToggle} aria-label={recentExpanded ? '收起最近会话' : '展开最近会话'} aria-expanded={recentExpanded} aria-controls="recent-list" onClick={() => setRecentExpanded(value => !value)}>
              <span className={styles.chevron} data-expanded={recentExpanded}><AppIcon name="chevronRight" size={14} /></span><span>最近</span>
            </button>
          </div>
          <div id="recent-list" className={styles.sectionBody} hidden={!recentExpanded}>
            <div className={styles.sectionContent}>
              {sortedConversations.length === 0 ? (
                <div className={styles.emptyText}>暂无对话记录</div>
              ) : (
                <div className={styles.list}>
                  {sortedConversations.map(conv => renderConversation(conv, false))}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {convMenu && convMenuTarget && <AppMenu label="对话操作" position={{ top: convMenu.top, left: convMenu.left }} returnFocusTo={convMenu.returnFocusTo}
        onClose={closeConvMenu} items={convMenuItems(convMenuTarget)} width={CONV_MENU_WIDTH} />}

      <div className={styles.footer}>
        <button
          className={styles.navItem}
          type="button"
          onClick={onOpenSettings}
          title="打开设置"
          aria-label="打开设置"
        >
          <span className={styles.navIcon}><AppIcon name="settings" size={18} /></span>
          <span>设置</span>
        </button>
      </div>
      {!collapsed && <PanelResize side="left" label="调整侧栏宽度" min={208} max={380} initial={248} />}
    </aside>
  )
}

export default Sidebar
