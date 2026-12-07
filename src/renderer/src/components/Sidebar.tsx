import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Conversation } from '../types/conversation'
import type { Project } from '../../../preload'
import styles from './Sidebar.module.css'
import AppIcon from './AppIcon'
import { useAppDialog } from './AppDialogProvider'

type AgentSummary = {
  id: string
  name: string
  avatar?: string
}

interface Props {
  collapsed: boolean
  projects: Project[]
  activeProjectId: string | null
  onOpenProject: () => void
  onSelectProject: (id: string) => void
  projectError: string
  conversations: Conversation[]
  agents: AgentSummary[]
  activeId: string | null
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  onRename: (id: string, title: string) => void | Promise<void>
  onOpenSettings: () => void
  onSearch: () => void
  currentView: 'chat' | 'task' | 'agents' | 'kb' | 'skills' | 'wechat'
  onViewChange: (view: 'chat' | 'task' | 'agents' | 'kb' | 'skills' | 'wechat') => void
  runningTaskCount: number
  activeKbId?: string | null
  onSelectKb: (id: string | null) => void
}

function getAgentTextLogo(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return 'AI'

  const alphaNumeric = trimmed.match(/[A-Za-z0-9]+/g)
  if (alphaNumeric && alphaNumeric.length > 0) {
    return alphaNumeric
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase()
  }

  return trimmed.slice(0, 2).toUpperCase()
}

const Sidebar: React.FC<Props> = ({
  collapsed,
  projects, activeProjectId, onOpenProject, onSelectProject, projectError,
  conversations,
  agents,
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
  onSelectKb,
}) => {
  const { confirm, prompt } = useAppDialog()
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

  const handleNewChat = useCallback(() => {
    onNew()
  }, [onNew])

  const sortedConversations = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt)
  const agentMap = new Map(agents.map((agent) => [agent.id, agent]))

  useEffect(() => {
    if (!menuOpenId) return

    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpenId(null)
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [menuOpenId])

  return (
    <aside id="app-sidebar" aria-label="主导航" className={`${styles.sidebar} ${collapsed ? styles.collapsed : ''}`}>
      <div className={styles.header}>
        <button className={styles.brandBtn} onClick={() => onViewChange('chat')}>
          <span className={styles.logoMark}><AppIcon name="brand" size={34} /></span>
          <span className={styles.logo}>Centibot</span>
          {runningTaskCount > 0 && <span className={styles.countBadge}>{runningTaskCount}</span>}
        </button>
        <button type="button" className={styles.searchButton} onClick={onSearch} aria-label="搜索聊天记录" title="搜索聊天记录（Ctrl+K）"><AppIcon name="search" size={19} /></button>
      </div>

      <div id="sidebar-navigation" className={styles.scrollArea}>
        <nav className={styles.primaryNav}>
          <button className={`${styles.navItem} ${styles.newChatBtn}`} onClick={handleNewChat} aria-label="新对话" title="新对话">
            <span className={styles.navIcon}>
              <AppIcon name="compose" />
            </span>
            <span>新对话</span>
          </button>
          <button
            aria-label="任务中心" title="任务中心"
            className={`${styles.navItem} ${currentView === 'task' ? styles.navItemActive : ''}`}
            onClick={() => onViewChange('task')}
          >
            <span className={styles.navIcon}><AppIcon name="tasks" /></span>
            <span>任务中心</span>
            {runningTaskCount > 0 && <span className={styles.countBadge}>{runningTaskCount}</span>}
          </button>
          <button
            aria-label="智能体" title="智能体"
            className={`${styles.navItem} ${currentView === 'agents' ? styles.navItemActive : ''}`}
            onClick={() => onViewChange('agents')}
          >
            <span className={styles.navIcon}><AppIcon name="agent" /></span>
            <span>智能体</span>
          </button>
          <button
            aria-label="微信 ClawBot" title="微信 ClawBot"
            className={`${styles.navItem} ${currentView === 'wechat' ? styles.navItemActive : ''}`}
            onClick={() => onViewChange('wechat')}
          >
            <span className={styles.navIcon}><AppIcon name="wechat" /></span>
            <span>微信 ClawBot</span>
          </button>
          <button
            aria-label="知识库" title="知识库"
            className={`${styles.navItem} ${currentView === 'kb' ? styles.navItemActive : ''}`}
            onClick={() => {
              onSelectKb(null)
            }}
          >
            <span className={styles.navIcon}><AppIcon name="knowledge" /></span>
            <span>知识库</span>
          </button>
          <button
            aria-label="Skills" title="Skills"
            className={`${styles.navItem} ${currentView === 'skills' ? styles.navItemActive : ''}`}
            onClick={() => onViewChange('skills')}
          >
            <span className={styles.navIcon}><AppIcon name="skills" /></span>
            <span>Skills</span>
          </button>
        </nav>

        <section className={styles.section}>
          <div className={styles.sectionTitle}>
            {!collapsed && <button type="button" className={styles.groupToggle} aria-label={projectsExpanded ? '收起项目列表' : '展开项目列表'} aria-expanded={projectsExpanded} aria-controls="project-list" onClick={() => setProjectsExpanded(value => !value)}>
              <span className={styles.chevron} data-expanded={projectsExpanded}>›</span><span>项目</span>
            </button>}
            <button type="button" className={styles.projectAdd} onClick={onOpenProject} title="打开本地项目（允许读写）" aria-label="打开本地项目"><AppIcon name="plus" size={16} /></button>
          </div>
          {projectError && <div className={styles.emptyText} role="alert">{projectError}</div>}
          {(collapsed || projectsExpanded) && <div id="project-list" className={styles.sectionBody}>
            {projects.length === 0 && !collapsed && <button className={styles.navItem} onClick={onOpenProject}>打开本地项目</button>}
            {projects.map(project => {
              const expanded = projectExpanded[project.id] ?? false
              const chats = sortedConversations.filter(conv => conv.projectId === project.id)
              return <div key={project.id}>
                <div className={styles.projectRow}>
                  <button className={`${styles.navItem} ${currentView === 'chat' && activeProjectId === project.id ? styles.navItemActive : ''}`} aria-label={`打开项目 ${project.name}`} title={project.name} onClick={() => { setProjectExpanded(previous => ({ ...previous, [project.id]: true })); onSelectProject(project.id) }}>
                    <span className={styles.navIcon}><AppIcon name="folder" /></span><span className={styles.itemTitle}>{project.name}</span>
                  </button>
                  {!collapsed && <button type="button" className={styles.projectToggle} aria-label={`${expanded ? '收起' : '展开'}项目 ${project.name}`} aria-expanded={expanded} aria-controls={`project-chats-${project.id}`} onClick={() => setProjectExpanded(previous => ({ ...previous, [project.id]: !expanded }))}>
                    <span className={styles.chevron} data-expanded={expanded}>›</span>
                  </button>}
                </div>
                {!collapsed && expanded && <div id={`project-chats-${project.id}`} className={styles.projectChats}>
                  {chats.length === 0 ? <div className={styles.projectEmpty}>暂无项目对话</div> : chats.map(conv => <button key={conv.id} className={`${styles.navItem} ${styles.projectChat} ${currentView === 'chat' && activeId === conv.id ? styles.navItemActive : ''}`} onClick={() => onSelect(conv.id)} title={conv.title}><span className={styles.itemTitle}>{conv.title}</span></button>)}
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
                    const agent = conv.agentProfileId ? agentMap.get(conv.agentProfileId) : null
                    const agentLogo = agent ? (agent.avatar?.trim() || getAgentTextLogo(agent.name)) : null

                    return (
                      <div
                        key={conv.id}
                        className={`${styles.listItem} ${
                          currentView === 'chat' && conv.id === activeId ? styles.active : ''
                        }`}
                        onClick={() => onSelect(conv.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            onSelect(conv.id)
                          }
                        }}
                        role="button"
                        tabIndex={0}
                        title={agent ? `${agent.name} · ${conv.title}` : conv.title}
                      >
                        <span
                          className={`${styles.itemBadge} ${
                            agent ? styles.itemBadgeAgent : styles.itemBadgeDefault
                          }`}
                          aria-hidden="true"
                        >
                          {agent ? (
                            <span className={styles.itemBadgeText}>{agentLogo}</span>
                          ) : (
                            <AppIcon name="chat" size={17} />
                          )}
                        </span>
                        <span className={styles.itemTitle}>{conv.title}</span>
                        <div className={styles.itemMenuWrap} ref={menuOpenId === conv.id ? menuRef : null}>
                          <button
                            type="button"
                            className={`${styles.itemMenuBtn} ${menuOpenId === conv.id ? styles.itemMenuBtnVisible : ''}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setMenuOpenId((prev) => (prev === conv.id ? null : conv.id))
                            }}
                            title="更多操作"
                            aria-label="更多操作"
                          >
                            <AppIcon name="more" size={16} />
                          </button>
                          {menuOpenId === conv.id && (
                            <div className={styles.itemMenuDropdown} onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                className={styles.itemMenuAction}
                                onClick={async () => {
                                  const nextTitle = await prompt({
                                    title: '编辑对话名称',
                                    initialValue: conv.title,
                                    placeholder: '请输入新的对话名称',
                                  })
                                  if (nextTitle && nextTitle.trim()) {
                                    await onRename(conv.id, nextTitle)
                                  }
                                  setMenuOpenId(null)
                                }}
                              >
                                重命名
                              </button>
                              <button
                                type="button"
                                className={`${styles.itemMenuAction} ${styles.itemMenuActionDanger}`}
                                onClick={async () => {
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
                                  setMenuOpenId(null)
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
        <div className={styles.userAvatar}><AppIcon name="brand" size={30} /></div>
        <div className={styles.accountInfo}><strong>个人工作区</strong><span>Centibot Workspace</span></div>
        <button
          className={styles.settingsBtn}
          type="button"
          onClick={onOpenSettings}
          title="打开设置"
          aria-label="打开设置"
        >
          <AppIcon name="settings" size={19} />
        </button>
      </div>
    </aside>
  )
}

export default Sidebar
