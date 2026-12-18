import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import styles from './SkillsPanel.module.css'
import type { SkillAttachment, SkillConfig } from '../../../preload/index'
import { useAppDialog } from './AppDialogProvider'
import { FormButton, FormInput, FormTextarea } from './FormField'
import { SKILL_REQUEST_LIMIT } from '../../../shared/skillCreator'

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

const SkillsPanel: React.FC = () => {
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

  const dialog = useRef<HTMLDialogElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const requestInput = useRef<HTMLTextAreaElement>(null)
  const generationId = useRef(0)
  const titleId = useId()
  const describing = creating && !draft
  const editing = creating || draft !== null
  useLayoutEffect(() => {
    const element = dialog.current
    if (!editing || !element) return
    element.showModal()
    return () => element.close()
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
    const saved = await window.electronAPI.listSkills()
    setSkills([...saved].sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt))
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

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

  const persist = useCallback(async (nextSkills: SkillConfig[]) => {
    const saved = await window.electronAPI.saveSkills(
      [...nextSkills].sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt),
    )
    setSkills(saved)
  }, [])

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
      await persist(skills.filter((skill) => skill.id !== skillId))
      setMenuOpenId(null)
    },
    [confirm, persist, skills],
  )

  const handleToggle = useCallback(
    async (skillId: string, enabled: boolean) => {
      await persist(
        skills.map((skill) =>
          skill.id === skillId ? { ...skill, enabled, updatedAt: Date.now() } : skill,
        ),
      )
    },
    [persist, skills],
  )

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

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h2>Skills</h2>
          <p>创建可复用的本地提示词技能，支持关键词或 #技能名 触发。</p>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.secondaryBtn} disabled={importing} onClick={() => void importSkill()}>
            导入 SKILL.md
          </button>
          <FormButton variant="primary" disabled={importing} onClick={() => { setRequest(''); setCreating(true) }}>
            创建技能
          </FormButton>
        </div>
      </div>
      {importError && <p role="alert" className={styles.importError}>{importError}</p>}

      {sortedSkills.length === 0 ? (
        <div className={styles.emptyState}>
          <div className={styles.emptyTitle}>还没有 Skill</div>
          <div className={styles.emptyDesc}>新建一个技能后，它会以卡片形式显示在这里。</div>
        </div>
      ) : (
        <div className={styles.grid}>
          {sortedSkills.map((skill) => (
            <article key={skill.id} className={styles.card}>
              <div className={styles.cardTop}>
                <div className={styles.cardTitleGroup}>
                  <h3>{skill.name}</h3>
                  <span>优先级 {skill.priority}</span>
                </div>
                <div className={styles.cardActions}>
                  <label className={styles.switch} title={skill.enabled ? '已启用' : '已停用'}>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={skill.name}
                      checked={skill.enabled}
                      onChange={(e) => void handleToggle(skill.id, e.target.checked)}
                    />
                    <span className={styles.enableSwitchTrack} aria-hidden="true" />
                  </label>
                  <div className={styles.moreWrap} data-skill-menu-root>
                    <button
                      className={styles.moreBtn}
                      onClick={() => setMenuOpenId((current) => (current === skill.id ? null : skill.id))}
                      aria-label="更多操作"
                      title="更多"
                    >
                      <span className={styles.moreIcon} aria-hidden="true" />
                    </button>
                    {menuOpenId === skill.id && (
                      <div className={styles.menu}>
                        <button
                          onClick={() => {
                            openDraft(createDraft(skill))
                            setMenuOpenId(null)
                          }}
                        >
                          编辑
                        </button>
                        <button className={styles.menuDanger} onClick={() => void handleDelete(skill.id)}>
                          删除
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <p className={styles.description}>{skill.description || '未填写技能说明'}</p>
              {skill.attachments && skill.attachments.length > 0 && (
                <div className={styles.assetMeta}>资料 {skill.attachments.length} 份</div>
              )}
              {skill.keywords.length > 0 && (
                <div className={styles.tags}>
                  {skill.keywords.slice(0, 6).map((keyword) => (
                    <span key={`${skill.id}-${keyword}`}>{keyword}</span>
                  ))}
                </div>
              )}
              <div className={styles.promptPreview}>{skill.systemPrompt}</div>
            </article>
          ))}
        </div>
      )}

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
                <h3 id={titleId}>{describing ? '创建技能' : creating ? '确认技能草稿' : draft?.id ? '编辑 Skill' : '新增 Skill'}</h3>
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
                      variant="quiet"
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
                      variant="quiet"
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
                      variant="quiet"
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
                      variant="quiet"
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
                          variant="quiet"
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
                            variant="quiet"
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
                                variant="quiet"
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
    </div>
  )
}

export default SkillsPanel
