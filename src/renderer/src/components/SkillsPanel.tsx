import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { PanelProps } from './ExtensionCenter'
import center from './ExtensionCenter.module.css'
import styles from './SkillsPanel.module.css'
import type { SkillAttachment, SkillConfig } from '../../../preload/index'
import { showModalWithFocusReturn, useAppDialog } from './AppDialogProvider'
import { FormButton, FormInput, FormTextarea } from './FormField'
import { SKILL_REQUEST_LIMIT } from '../../../shared/skillCreator'
import AppIcon from './AppIcon'

type SkillDraft = {
  id?: string
  name: string
  description: string
  keywords: string[]
  systemPrompt: string
  attachments: SkillAttachment[]
  enabled: boolean
  priority: number
  createdAt?: number
}

function createDraft(skill?: SkillConfig): SkillDraft {
  return {
    id: skill?.id,
    name: skill?.name ?? '',
    description: skill?.description ?? '',
    keywords: skill?.keywords ?? [],
    systemPrompt: skill?.systemPrompt ?? '',
    attachments: skill?.attachments ?? [],
    enabled: skill?.enabled ?? true,
    priority: skill?.priority ?? 50,
    createdAt: skill?.createdAt,
  }
}

function normalizeSkill(draft: SkillDraft): SkillConfig {
  const now = Date.now()
  return {
    id: draft.id ?? crypto.randomUUID(),
    name: draft.name.trim(),
    description: draft.description.trim(),
    keywords: Array.from(new Set(draft.keywords.map((item) => item.trim()).filter(Boolean))),
    systemPrompt: draft.systemPrompt.trim(),
    attachments: Array.from(
      new Map(
        draft.attachments
          .filter((item) => item.path?.trim())
          .map((item) => [item.path, { ...item, name: item.name.trim() || item.path }]),
      ).values(),
    ),
    enabled: draft.enabled,
    preferredScene: 'auto',
    priority: Math.max(0, Math.min(100, Number(draft.priority) || 0)),
    createdAt: draft.createdAt ?? now,
    updatedAt: now,
  }
}

function SkillInstructions({ skill }: { skill: SkillConfig }) {
  const [source, setSource] = useState(false)
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(''), 2000)
    return () => clearTimeout(timer)
  }, [feedback])

  const command = '#' + skill.name
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setFeedback('已复制')
    } catch {
      setFeedback('复制失败，请手动复制')
    }
  }

  return <>
    <div className={center.command}>
      <b aria-hidden="true">#</b>
      <span>{skill.enabled ? '在对话中输入' : '启用后，在对话中输入'} <strong>{command}</strong> 即可调用</span>
      <span role="status">{feedback}</span>
      <button type="button" aria-label="复制技能调用命令" onClick={() => void copy()}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="8" y="8" width="13" height="13" rx="2" />
          <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
        </svg>
      </button>
    </div>
    <div className={styles.promptHead}>
      <h3>技能指令</h3>
      <div role="group" aria-label="指令显示方式" className={center.tabs}>
        <button type="button" aria-pressed={!source} onClick={() => setSource(false)}>预览</button>
        <button type="button" aria-pressed={source} onClick={() => setSource(true)}>源码</button>
      </div>
    </div>
    {source ? <pre className={styles.source}>{skill.systemPrompt}</pre> : (
      <div className={styles.markdown}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
          a: ({ children }) => <span>{children}</span>,
          img: ({ alt }) => <span>{alt}</span>,
        }}>{skill.systemPrompt}</ReactMarkdown>
      </div>
    )}
  </>
}

const SkillsPanel = ({ renderPanel, onSkillsSaved }: PanelProps) => {
  const [selectedId, setSelectedId] = useState('')
  const { confirm } = useAppDialog()
  const [skills, setSkills] = useState<SkillConfig[]>([])
  const [draft, setDraft] = useState<SkillDraft | null>(null)
  const [creating, setCreating] = useState(false)
  const [request, setRequest] = useState('')
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draftError, setDraftError] = useState('')
  const [keywordInput, setKeywordInput] = useState('')
  const [showKeywordInput, setShowKeywordInput] = useState(false)
  const [editingKeywordIndex, setEditingKeywordIndex] = useState<number | null>(null)
  const [editingKeywordValue, setEditingKeywordValue] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [listError, setListError] = useState('')
  const [loading, setLoading] = useState(true)

  const dialog = useRef<HTMLDialogElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const focusMenuOnOpen = useRef<'first' | 'last' | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const requestInput = useRef<HTMLTextAreaElement>(null)
  const generationId = useRef(0)
  const titleId = useId()
  const describing = creating && !draft
  const editing = creating || draft !== null
  useLayoutEffect(() => {
    const element = dialog.current
    if (!editing || !element) return
    return showModalWithFocusReturn(element)
  }, [editing])
  useLayoutEffect(() => {
    if (editing) (describing ? requestInput.current : nameInput.current)?.focus({ preventScroll: true })
  }, [describing, editing])

  const closeDraft = () => {
    if (saving) return
    generationId.current++
    setGenerating(false)
    setCreating(false)
    setDraft(null)
    setDraftError('')
  }

  const openDraft = (next: SkillDraft) => {
    setDraftError('')
    setDraft(next)
    setKeywordInput('')
    setShowKeywordInput(false)
    setEditingKeywordIndex(null)
    setEditingKeywordValue('')
  }

  const generateDraft = async () => {
    if (generating || !request.trim()) return
    const id = ++generationId.current
    setGenerating(true)
    setDraftError('')
    try {
      const generated = await window.electronAPI.generateSkillDraft(request.trim())
      if (id === generationId.current) openDraft({ ...createDraft(), ...generated })
    } catch (error) {
      if (id === generationId.current) setDraftError(error instanceof Error ? error.message : String(error))
    } finally {
      if (id === generationId.current) setGenerating(false)
    }
  }

  const importSkill = async () => {
    setImporting(true)
    setImportError('')
    try {
      const imported = await window.electronAPI.importAgentSkill()
      if (imported) openDraft({ ...createDraft(), ...imported })
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error))
    } finally {
      setImporting(false)
    }
  }

  const sortedSkills = useMemo(
    () => [...skills].sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt),
    [skills],
  )

  const reload = useCallback(async () => {
    setLoading(true)
    setListError('')
    try {
      setSkills(await window.electronAPI.listSkills())
    } catch (error) {
      setListError(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const filteredSkills = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return sortedSkills
    return sortedSkills.filter((skill) =>
      [skill.name, skill.description, ...skill.keywords].some((text) => text.toLowerCase().includes(keyword)),
    )
  }, [query, sortedSkills])

  useEffect(() => {
    if (!menuOpenId) return

    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element) || !target.closest('[data-skill-menu-root]')) {
        setMenuOpenId(null)
      }
    }

    document.addEventListener('mousedown', closeOnOutsideClick)
    return () => document.removeEventListener('mousedown', closeOnOutsideClick)
  }, [menuOpenId])

  useLayoutEffect(() => {
    const menu = menuRef.current
    const trigger = menu?.parentElement?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')
    if (!menuOpenId || !menu || !trigger) return
    menu.popover = 'manual'
    menu.showPopover()
    const position = () => {
      const rect = trigger.getBoundingClientRect()
      const below = rect.bottom + 4
      const top = below + menu.offsetHeight <= window.innerHeight - 8 ? below : rect.top - menu.offsetHeight - 4
      menu.style.top = `${Math.max(8, top)}px`
      menu.style.left = `${Math.max(8, rect.right - menu.offsetWidth)}px`
    }
    position()
    const items = menu.querySelectorAll<HTMLButtonElement>('button')
    const target = focusMenuOnOpen.current === 'last' ? items[items.length - 1] : items[0]
    focusMenuOnOpen.current = null
    target?.focus()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      menu.hidePopover()
    }
  }, [menuOpenId])

  const onMenuKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(true); return }
    if (event.key === 'Tab') { closeMenu(true); return }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }

  const persist = useCallback(async (nextSkills: SkillConfig[]) => {
    const saved = await window.electronAPI.saveSkills(
      [...nextSkills].sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt),
    )
    setSkills(saved)
    onSkillsSaved?.(saved)
  }, [onSkillsSaved])

  const handleSaveDraft = useCallback(async () => {
    if (!draft || saving) return
    const nextSkill = normalizeSkill(draft)

    if (!nextSkill.name) {
      setDraftError('请填写技能名称。')
      nameInput.current?.focus()
      return
    }
    if (!nextSkill.systemPrompt) {
      setDraftError('请填写技能指令。')
      return
    }
    const duplicate = skills.find(
      (skill) => skill.id !== nextSkill.id && skill.name.trim() === nextSkill.name,
    )
    if (duplicate) {
      setDraftError('技能名称已存在，请换一个名称。')
      nameInput.current?.focus()
      return
    }

    const nextSkills = skills.some((skill) => skill.id === nextSkill.id)
      ? skills.map((skill) => (skill.id === nextSkill.id ? nextSkill : skill))
      : [nextSkill, ...skills]
    setDraftError('')
    setSaving(true)
    try {
      await persist(nextSkills)
      setSelectedId(nextSkill.id)
      setQuery('')
      setDraft(null)
      setCreating(false)
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }, [draft, persist, saving, skills])

  const handleDelete = useCallback(
    async (skillId: string) => {
      const target = skills.find((skill) => skill.id === skillId)
      if (!target) return
      if (!await confirm({ message: `确定删除技能“${target.name}”吗？`, tone: 'danger' })) return
      setListError('')
      try {
        await persist(skills.filter((skill) => skill.id !== skillId))
        setMenuOpenId(null)
      } catch (error) {
        setListError(error instanceof Error ? error.message : String(error))
      }
    },
    [confirm, persist, skills],
  )

  const handleToggle = useCallback(
    async (skillId: string, enabled: boolean) => {
      if (pendingId) return
      setSelectedId(skillId)
      setPendingId(skillId)
      setListError('')
      try {
        await persist(
          skills.map((skill) =>
            skill.id === skillId ? { ...skill, enabled, updatedAt: Date.now() } : skill,
          ),
        )
      } catch (error) {
        setListError(error instanceof Error ? error.message : String(error))
      } finally {
        setPendingId(null)
      }
    },
    [pendingId, persist, skills],
  )

  const closeMenu = useCallback((restoreFocus: boolean) => {
    const root = document.activeElement?.closest('[data-skill-menu-root]')
    setMenuOpenId(null)
    if (restoreFocus) root?.querySelector('button')?.focus()
  }, [])

  const handlePickAttachments = useCallback(async () => {
    const picked = await window.electronAPI.pickSkillFiles()
    if (picked.length === 0) return

    setDraft((prev) => {
      if (!prev) return prev
      const merged = new Map(prev.attachments.map((item) => [item.path, item]))
      picked.forEach((item) => merged.set(item.path, item))
      return { ...prev, attachments: [...merged.values()] }
    })
  }, [])

  const handleRemoveAttachment = useCallback((attachmentId: string) => {
    setDraft((prev) =>
      prev ? { ...prev, attachments: prev.attachments.filter((item) => item.id !== attachmentId) } : prev,
    )
  }, [])

  const formatFileSize = useCallback((size: number) => {
    if (!size || size <= 0) return '未知大小'
    if (size < 1024) return `${size} B`
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
    return `${(size / (1024 * 1024)).toFixed(1)} MB`
  }, [])

  const addKeyword = useCallback(() => {
    const value = keywordInput.trim()
    if (!value) return
    setDraft((prev) => {
      if (!prev || prev.keywords.includes(value)) return prev
      return { ...prev, keywords: [...prev.keywords, value] }
    })
    setKeywordInput('')
    setShowKeywordInput(false)
  }, [keywordInput])

  const removeKeyword = useCallback((index: number) => {
    setDraft((prev) =>
      prev ? { ...prev, keywords: prev.keywords.filter((_, itemIndex) => itemIndex !== index) } : prev,
    )
  }, [])

  const startEditKeyword = useCallback((index: number, value: string) => {
    setEditingKeywordIndex(index)
    setEditingKeywordValue(value)
  }, [])

  const commitKeywordEdit = useCallback(() => {
    if (editingKeywordIndex === null) return
    const value = editingKeywordValue.trim()
    setDraft((prev) => {
      if (!prev) return prev
      const next = prev.keywords.filter((_, index) => index !== editingKeywordIndex)
      if (value && !next.includes(value)) next.splice(editingKeywordIndex, 0, value)
      return { ...prev, keywords: next }
    })
    setEditingKeywordIndex(null)
    setEditingKeywordValue('')
  }, [editingKeywordIndex, editingKeywordValue])

  const skill = filteredSkills.find(item => item.id === selectedId) ?? filteredSkills[0]
  const unavailable = importing || loading || !!pendingId || (!!listError && !skills.length)
  const menuOpen = !!skill && menuOpenId === skill.id
  return (
    <>
      {renderPanel({
        action: (
          <FormButton variant="primary" disabled={unavailable} onClick={() => { setRequest(''); setCreating(true) }}>
            <AppIcon name="plus" size={16} />创建技能
          </FormButton>
        ),
        footer: (
          <FormButton variant="outline" disabled={unavailable} onClick={() => void importSkill()}>
            <AppIcon name="download" size={17} />
            {importing ? '正在导入…' : '导入 SKILL.md'}
          </FormButton>
        ),
        list: <>
          {!!sortedSkills.length && (
            <div className={styles.search}>
              <AppIcon name="search" size={15} />
              <FormInput
                search
                aria-label="搜索技能"
                placeholder="搜索技能或关键词"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Escape' && query) { e.preventDefault(); setQuery('') }
                }}
              />
            </div>
          )}
          {!!sortedSkills.length && (
            <span className={styles.count} role="status">
              {query.trim() ? `匹配 ${filteredSkills.length} / ${sortedSkills.length} 个技能` : `${sortedSkills.length} 个技能 · ${sortedSkills.filter(skill => skill.enabled).length} 个已启用`}
            </span>
          )}
          {importError && <p role="alert" className={styles.importError}>{importError}</p>}
          {listError && <div className={styles.importError}>
            <span role="alert">{listError}</span>
            <FormButton onClick={() => void reload()}>刷新技能</FormButton>
          </div>}
          {loading && <p className={styles.count} role="status">正在读取技能…</p>}

          {filteredSkills.map(item => (
            <div key={item.id} className={center.row} data-selected={item === skill}>
              <button type="button" aria-current={item === skill} onClick={() => setSelectedId(item.id)}>
                <AppIcon name={item.keywords.length ? 'tasks' : 'document'} size={24} />
                <span>
                  <strong title={item.name}>{item.name}</strong>
                  <small>{pendingId === item.id ? '保存中…' : `优先级 ${item.priority}`}</small>
                </span>
              </button>
              <label className={styles.switch} title={item.enabled ? '已启用，点击停用' : '已停用，点击启用'}>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`启用技能 ${item.name}`}
                  checked={item.enabled}
                  disabled={!!pendingId}
                  onChange={(e) => void handleToggle(item.id, e.target.checked)}
                />
                <span className={styles.enableSwitchTrack} aria-hidden="true" />
              </label>
            </div>
          ))}
        </>,
        detailKey: skill?.id,
        detail: !sortedSkills.length && (loading || listError) ? null : !skill ? (
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}><AppIcon name={skills.length ? 'search' : 'skills'} size={22} /></div>
            <div className={styles.emptyTitle}>{skills.length ? '没有匹配的技能' : '还没有技能'}</div>
            <div className={styles.emptyDesc}>{skills.length ? '换个关键词试试，或清除搜索查看全部技能。' : '描述一个要反复完成的任务，生成后保存为技能。'}</div>
            {!!skills.length && <FormButton onClick={() => setQuery('')}>清除搜索</FormButton>}
          </div>
        ) : (
          <article>
            <div className={styles.titleRow}>
              <h2 className={center.detailTitle}>{skill.name}</h2>
              <FormButton variant="outline" disabled={!!pendingId} onClick={() => openDraft(createDraft(skill))}>
                <AppIcon name="edit" size={16} />编辑
              </FormButton>
              <div className={styles.moreWrap} data-skill-menu-root>
                <button
                  type="button"
                  className={styles.moreBtn}
                  disabled={!!pendingId}
                  aria-label="更多操作"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? `${titleId}-menu` : undefined}
                  title="更多"
                  onClick={() => setMenuOpenId(menuOpen ? null : skill.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && menuOpen) { e.preventDefault(); closeMenu(true) }
                    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !menuOpen) {
                      e.preventDefault()
                      focusMenuOnOpen.current = e.key === 'ArrowUp' ? 'last' : 'first'
                      setMenuOpenId(skill.id)
                    }
                  }}
                >
                  <AppIcon name="more" size={20} />
                </button>
                {menuOpen && (
                  <div
                    id={`${titleId}-menu`}
                    ref={menuRef}
                    className={styles.menu}
                    role="menu"
                    aria-label={`${skill.name} 的操作`}
                    onKeyDown={onMenuKey}
                  >
                    <button type="button" role="menuitem" onClick={() => { closeMenu(true); openDraft(createDraft(skill)) }}>
                      编辑
                    </button>
                    <button type="button" role="menuitem" className={styles.menuDanger} onClick={() => { closeMenu(true); void handleDelete(skill.id) }}>
                      删除
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className={styles.meta}>
              <span data-enabled={skill.enabled}>{skill.enabled ? '已启用' : '已停用'}</span>
              <span>优先级 {skill.priority}</span>
              {!!skill.attachments?.length && <span>资料 {skill.attachments.length} 份</span>}
            </div>
            {skill.description && <p className={styles.description}>{skill.description}</p>}
            {!!skill.keywords.length && <>
              <h3>触发关键词</h3>
              <div className={center.tags}>{skill.keywords.map(keyword => <span key={keyword}>{keyword}</span>)}</div>
            </>}
            <SkillInstructions key={skill.name} skill={skill} />
          </article>
        ),
      })}

      {editing && (
        <dialog
          ref={dialog}
          className={styles.dialog}
          aria-labelledby={titleId}
          onCancel={e => { e.preventDefault(); closeDraft() }}
          onMouseDown={e => { if (e.target === e.currentTarget) closeDraft() }}
        >
          <form
            className={styles.modal}
            onSubmit={(e) => {
              e.preventDefault()
              if (describing) void generateDraft()
              else void handleSaveDraft()
            }}
          >
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleBlock}>
                <h3 id={titleId}>{describing ? '创建技能' : creating ? '确认技能草稿' : draft?.id ? '编辑技能' : '手动创建技能'}</h3>
                {describing && <p>用一句话说明想让助手反复完成什么任务。</p>}
              </div>
              <div className={styles.modalHeaderActions}>
                {draft && <label className={styles.enableSwitch}>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={draft.enabled}
                    onChange={(e) => setDraft((prev) => (prev ? { ...prev, enabled: e.target.checked } : prev))}
                  />
                  <span className={styles.enableSwitchTrack} />
                  <span className={styles.enableSwitchText}>启用</span>
                </label>}
                <button type="button" className={styles.closeBtn} aria-label="关闭技能弹框" disabled={saving} onClick={closeDraft}>
                  ×
                </button>
              </div>
            </div>

            <div className={creating && draft ? `${styles.modalBody} ${styles.reviewBody}` : styles.modalBody}>
              {describing && (
                <section className={styles.formSection}>
                  <label className={styles.field}>
                    <span>技能需求</span>
                    <FormTextarea
                      ref={requestInput}
                      aria-label="技能需求"
                      aria-describedby={`${titleId}-model`}
                      value={request}
                      onChange={e => setRequest(e.target.value)}
                      maxLength={SKILL_REQUEST_LIMIT}
                      readOnly={generating}
                      placeholder="例如：帮我整理会议记录，输出决议、负责人和截止日期。"
                    />
                  </label>
                  <p id={`${titleId}-model`} className={styles.creatorHint}>使用当前聊天模型生成草稿。</p>
                  {generating && <p role="status" className={styles.creatorHint}>正在生成技能草稿…</p>}
                </section>
              )}
              {draft && <>
                <section className={styles.formSection}>
                  <label className={styles.field}>
                    <span>技能名称</span>
                    <FormInput
                      value={draft.name}
                      onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
                      aria-label="技能名称"
                      placeholder="例如：前端代码审查"
                      ref={nameInput}
                    />
                  </label>
                </section>
                <section className={styles.formSection}>
                  <label className={styles.field}>
                    <span>技能说明</span>
                    <FormInput
                      value={draft.description}
                      onChange={(e) => setDraft((prev) => (prev ? { ...prev, description: e.target.value } : prev))}
                      placeholder="简要说明这个技能适合解决什么任务"
                    />
                  </label>
                </section>

                <section className={styles.formSection}>
                  <label className={styles.field}>
                    <span>自定义提示词</span>
                    <FormTextarea
                      aria-label="自定义提示词"
                      value={draft.systemPrompt}
                      onChange={(e) => setDraft((prev) => (prev ? { ...prev, systemPrompt: e.target.value } : prev))}
                      placeholder="例如：你是一名资深前端架构师，回答时先给结论，再给可执行步骤与代码示例。"
                    />
                  </label>
                </section>
                <details key={creating ? 'generated' : 'editor'} className={styles.advancedSettings} open={!creating}>
                  <summary>高级设置{draft.keywords.length ? `（${draft.keywords.length} 个触发关键词）` : ''}</summary>
                  <section className={styles.formSection}>
                    <div className={styles.formGrid}>
                      <label className={styles.field}>
                        <span>优先级</span>
                        <FormInput
                          type="number"
                          min={0}
                          max={100}
                          value={draft.priority}
                          onChange={(e) =>
                            setDraft((prev) => (prev ? { ...prev, priority: Number(e.target.value) || 0 } : prev))
                          }
                        />
                      </label>
                    </div>
                  </section>
                  <section className={styles.formSection}>
                    <div className={styles.sectionHeader}>
                      <span className={styles.sectionTitle}>触发关键词</span>
                      <button
                        type="button"
                        className={styles.keywordAddBtn}
                        onClick={() => setShowKeywordInput((value) => !value)}
                        aria-label="添加关键词"
                        title="添加关键词"
                      >
                        +
                      </button>
                    </div>

                    <div className={styles.keywordEditor}>
                      {showKeywordInput && (
                        <div className={styles.keywordInputRow}>
                          <FormInput
                            value={keywordInput}
                            onChange={(e) => setKeywordInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                addKeyword()
                              }
                              if (e.key === 'Escape') {
                                e.preventDefault()
                                setShowKeywordInput(false)
                                setKeywordInput('')
                              }
                            }}
                            placeholder="输入关键词后按 Enter"
                            autoFocus
                          />
                          <button type="button" onClick={addKeyword} className={styles.keywordConfirmBtn}>
                            添加
                          </button>
                        </div>
                      )}

                      <div className={styles.keywordTags}>
                        {draft.keywords.map((keyword, index) => (
                          <span key={`${keyword}-${index}`} className={styles.keywordTag}>
                            {editingKeywordIndex === index ? (
                              <FormInput
                                value={editingKeywordValue}
                                onChange={(e) => setEditingKeywordValue(e.target.value)}
                                onBlur={commitKeywordEdit}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault()
                                    commitKeywordEdit()
                                  }
                                  if (e.key === 'Escape') {
                                    e.preventDefault()
                                    setEditingKeywordIndex(null)
                                    setEditingKeywordValue('')
                                  }
                                }}
                                autoFocus
                              />
                            ) : (
                              <button type="button" onClick={() => startEditKeyword(index, keyword)}>
                                {keyword}
                              </button>
                            )}
                            <button type="button" className={styles.keywordRemove} onClick={() => removeKeyword(index)}>
                              ×
                            </button>
                          </span>
                        ))}
                        {draft.keywords.length === 0 && !showKeywordInput && (
                          <span className={styles.keywordEmpty}>还没有关键词，点击右上角 + 添加</span>
                        )}
                      </div>
                    </div>
                  </section>

                  <section className={styles.formSection}>
                    <div className={styles.sectionHeader}>
                      <span className={styles.sectionTitle}>上传资料</span>
                      <button type="button" className={styles.assetUploadBtn} onClick={() => void handlePickAttachments()}>
                        上传文件
                      </button>
                    </div>
                    <p className={styles.sectionHint}>给 Skill 绑定专属文档、模板或参考材料，命中后自动参与回答。</p>

                    <div className={styles.assetList}>
                      {draft.attachments.length === 0 ? (
                        <div className={styles.assetEmpty}>支持 txt、md、pdf、docx、csv、json、ts、js</div>
                      ) : (
                        draft.attachments.map((attachment) => (
                          <div key={attachment.id} className={styles.assetItem}>
                            <div className={styles.assetInfo}>
                              <strong>{attachment.name}</strong>
                              <span>{formatFileSize(attachment.size)}</span>
                              <span title={attachment.path}>{attachment.path}</span>
                            </div>
                            <button
                              type="button"
                              className={styles.assetRemoveBtn}
                              onClick={() => handleRemoveAttachment(attachment.id)}
                            >
                              移除
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </section>

                </details>
              </>}
              {draftError && <p role="alert" className={styles.importError}>{draftError}</p>}
            </div>

            <div className={styles.modalActions}>
              {describing && <button type="button" className={styles.manualBtn} disabled={generating} onClick={() => { setCreating(false); openDraft(createDraft()) }}>手动填写</button>}
              {creating && draft && <button type="button" className={styles.manualBtn} disabled={saving} onClick={() => { setDraftError(''); setDraft(null) }}>修改需求</button>}
              <button type="button" className={styles.secondaryBtn} disabled={saving} onClick={closeDraft}>取消</button>
              <button type="submit" className={styles.primaryBtn} disabled={describing ? generating || !request.trim() : saving}>
                {describing ? '生成草稿' : saving ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  )
}

export default SkillsPanel
