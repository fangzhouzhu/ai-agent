import { FormButton, FormInput } from './FormField'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import styles from './KnowledgeBase.module.css'
import AppIcon from './AppIcon'
import { useAppDialog } from './AppDialogProvider'

type KnowledgeBase = {
  id: string
  name: string
  description: string
  embeddingModel: string
  chunkSize: number
  chunkOverlap: number
  docCount: number
  chunkCount: number
  createdAt: number
  updatedAt: number
}

type KbDocument = {
  id: string
  knowledgeBaseId: string
  fileName: string
  originalPath: string
  storedPath: string
  hash: string
  size: number
  status: 'pending' | 'parsing' | 'chunking' | 'embedding' | 'ready' | 'failed'
  chunkCount: number
  errorMessage?: string
  indexKey?: string
  activeIndexId?: string
  createdAt: number
  updatedAt: number
}

type KbIndexingProgress = {
  docId: string
  kbId: string
  status: string
  message: string
  progress?: number
}

interface Props {
  activeKbId?: string | null
  onActiveKbIdChange?: (id: string | null) => void
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function fileExt(fileName: string): string {
  const index = fileName.lastIndexOf('.')
  return index > 0 ? fileName.slice(index + 1).slice(0, 4).toUpperCase() : 'FILE'
}

function fileKind(ext: string): string {
  if (ext === 'PDF') return 'pdf'
  if (/^(DOC|DOCX|XLS|XLSX|PPT|PPTX)$/.test(ext)) return 'office'
  if (/^(MD|TXT|CSV|JSON)$/.test(ext)) return 'text'
  return 'code'
}

const statusLabel: Record<string, string> = {
  pending: '等待中',
  parsing: '解析中',
  chunking: '切片中',
  embedding: '建立索引',
  ready: '已就绪',
  failed: '失败',
}

const processingStatuses = ['pending', 'parsing', 'chunking', 'embedding']

const DEFAULT_HINT = '添加文档后，Sage 会自动为它建立检索索引。'

const KnowledgeBasePanel: React.FC<Props> = ({
  activeKbId: controlledActiveKbId,
  onActiveKbIdChange,
}) => {
  const { confirm } = useAppDialog()
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([])
  const [internalActiveKbId, setInternalActiveKbId] = useState<string | null>(null)
  const [documentResult, setDocumentResult] = useState<{ kbId: string; docs: KbDocument[]; error?: string } | null>(null)
  const [documentRevision, setDocumentRevision] = useState(0)
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [progressMap, setProgressMap] = useState<Record<string, KbIndexingProgress>>({})
  const [isAddingKb, setIsAddingKb] = useState(false)
  const [newKbName, setNewKbName] = useState('')
  const [newKbDesc, setNewKbDesc] = useState('')
  const [createError, setCreateError] = useState('')
  const [isAddingFiles, setIsAddingFiles] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const [operationError, setOperationError] = useState('')
  const [editingKbId, setEditingKbId] = useState<string | null>(null)
  const [editingKbName, setEditingKbName] = useState('')
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const activeKbId = controlledActiveKbId ?? internalActiveKbId
  const setActiveKbId = useCallback((id: string | null) => {
    setInternalActiveKbId(id)
    onActiveKbIdChange?.(id)
  }, [onActiveKbIdChange])

  const refreshKbs = useCallback(async () => {
    try {
      setKnowledgeBases(await window.electronAPI.kb.list())
      setListState('ready')
    } catch {
      setListState('error')
    }
  }, [])
  const refreshDocs = useCallback(() => setDocumentRevision(value => value + 1), [])

  useEffect(() => {
    void refreshKbs()
  }, [refreshKbs])

  useEffect(() => {
    if (!activeKbId) return
    let live = true
    void window.electronAPI.kb.listDocs(activeKbId)
      .then(docs => { if (live) setDocumentResult({ kbId: activeKbId, docs }) })
      .catch(error => {
        if (!live) return
        setDocumentResult(previous => ({
          kbId: activeKbId,
          docs: previous?.kbId === activeKbId ? previous.docs : [],
          error: error instanceof Error ? error.message : '读取文档失败。',
        }))
      })
    return () => { live = false }
  }, [activeKbId, documentRevision])

  useEffect(() => {
    const unsub = window.electronAPI.kb.onIndexingProgress((data) => {
      setProgressMap((prev) => ({ ...prev, [data.docId]: data }))
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = setTimeout(() => {
        refreshDocs()
        void refreshKbs()
      }, 600)
    })

    return () => {
      unsub()
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
    }
  }, [refreshDocs, refreshKbs])

  const handleCreateKb = useCallback(async () => {
    if (!newKbName.trim() || isCreating) return
    setIsCreating(true)
    setCreateError('')
    try {
      const created = await window.electronAPI.kb.create({
        name: newKbName.trim(),
        description: newKbDesc.trim(),
      })
      setNewKbName('')
      setNewKbDesc('')
      setIsAddingKb(false)
      await refreshKbs()
      setActiveKbId(created.id)
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : '创建知识库失败。')
    } finally {
      setIsCreating(false)
    }
  }, [isCreating, newKbDesc, newKbName, refreshKbs, setActiveKbId])

  const closeCreateForm = useCallback(() => {
    setIsAddingKb(false)
    setCreateError('')
  }, [])

  const handleDeleteKb = useCallback(async (kb: KnowledgeBase, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!await confirm({
      title: `删除知识库「${kb.name}」？`,
      message: '其中的文档和索引会一并删除，对话将无法再引用这些内容。此操作无法撤销。',
      tone: 'danger',
      confirmText: '删除',
    })) {
      return
    }
    setOperationError('')
    try {
      await window.electronAPI.kb.delete(kb.id)
      if (activeKbId === kb.id) setActiveKbId(null)
      await refreshKbs()
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : '删除知识库失败。')
    }
  }, [activeKbId, confirm, refreshKbs, setActiveKbId])

  const handleStartEditKb = useCallback((kb: KnowledgeBase, e: React.MouseEvent) => {
    e.stopPropagation()
    setEditingKbId(kb.id)
    setEditingKbName(kb.name)
  }, [])

  const handleSaveEditKb = useCallback(async () => {
    if (!editingKbId || !editingKbName.trim()) return
    const kbId = editingKbId
    setEditingKbId(null)
    setEditingKbName('')
    setOperationError('')
    try {
      await window.electronAPI.kb.update(kbId, { name: editingKbName.trim() })
      await refreshKbs()
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : '重命名知识库失败。')
    }
  }, [editingKbId, editingKbName, refreshKbs])

  const handleCancelEditKb = useCallback(() => {
    setEditingKbId(null)
    setEditingKbName('')
  }, [])

  const handleAddFiles = useCallback(async () => {
    if (!activeKbId) return
    setIsAddingFiles(true)
    setOperationError('')
    try {
      await window.electronAPI.kb.addFiles(activeKbId)
      refreshDocs()
      await refreshKbs()
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : '添加文档失败，请重试。')
    } finally {
      setIsAddingFiles(false)
    }
  }, [activeKbId, refreshDocs, refreshKbs])

  const handleRemoveDoc = useCallback(async (doc: KbDocument) => {
    const kbName = knowledgeBases.find(item => item.id === activeKbId)?.name
    const ok = await confirm({
      title: `移除文档「${doc.fileName}」？`,
      message: kbName ? `它会从「${kbName}」及其索引中移除，原始文件不受影响。` : '它会从知识库及其索引中移除，原始文件不受影响。',
      tone: 'danger',
      confirmText: '移除',
    })
    if (!ok) return
    setOperationError('')
    try {
      await window.electronAPI.kb.removeDoc(doc.id)
      refreshDocs()
      await refreshKbs()
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : '移除文档失败。')
    }
  }, [activeKbId, confirm, knowledgeBases, refreshDocs, refreshKbs])

  const handleRebuildDoc = useCallback(async (docId: string) => {
    setOperationError('')
    try { await window.electronAPI.kb.rebuildDoc(docId) }
    catch (error) { setOperationError(error instanceof Error ? error.message : '重建失败，旧索引已保留。') }
    refreshDocs()
  }, [refreshDocs])

  const activeKb = knowledgeBases.find((item) => item.id === activeKbId) ?? null
  const currentDocuments = documentResult?.kbId === activeKbId ? documentResult : null
  const documents = currentDocuments?.docs ?? []

  // 正在建立索引的知识库，用于在列表里给出即时反馈。
  const indexingKbIds = useMemo(() => {
    const ids = new Set<string>()
    for (const progress of Object.values(progressMap)) {
      if (processingStatuses.includes(progress.status)) ids.add(progress.kbId)
    }
    return ids
  }, [progressMap])

  const indexState = useMemo(() => {
    if (!documents.length) return null
    const failed = documents.filter(doc => (progressMap[doc.id]?.status ?? doc.status) === 'failed').length
    const processing = documents.filter(doc => processingStatuses.includes(progressMap[doc.id]?.status ?? doc.status)).length
    if (processing) return { tone: 'processing', text: `正在建立索引 · ${processing} 个处理中` }
    if (failed) return { tone: 'failed', text: `${failed} 个文档索引失败` }
    return { tone: 'ready', text: '索引已就绪' }
  }, [documents, progressMap])

  return (
    <div className={styles.container}>
      <aside className={styles.leftPanel} aria-label="知识库列表">
        <div className={styles.leftHeader}>
          <span className={styles.leftTitle}>知识库</span>
          {listState === 'ready' && knowledgeBases.length > 0 && (
            <span className={styles.leftCount} title="知识库数量">{knowledgeBases.length}</span>
          )}
          <button
            type="button"
            className={styles.addKbBtn}
            onClick={() => { setIsAddingKb(true); setCreateError('') }}
            title="新建知识库"
            aria-label="新建知识库"
          >
            <AppIcon name="plus" size={16} />
          </button>
        </div>

        {isAddingKb && (
          <form
            className={styles.newKbForm}
            aria-label="新建知识库"
            onSubmit={event => { event.preventDefault(); void handleCreateKb() }}
          >
            <label className={styles.field}>
              <span className={styles.fieldLabel}>名称</span>
              <FormInput
                placeholder="例如：产品资料"
                value={newKbName}
                disabled={isCreating}
                onChange={(e) => setNewKbName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && !e.nativeEvent.isComposing && !isCreating) closeCreateForm()
                }}
                autoFocus
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>描述 <span className={styles.fieldOptional}>可选</span></span>
              <FormInput
                placeholder="这个知识库用来做什么"
                value={newKbDesc}
                disabled={isCreating}
                onChange={(e) => setNewKbDesc(e.target.value)}
              />
            </label>
            {createError && <p className={styles.formError} role="alert">{createError}</p>}
            <div className={styles.newKbActions}>
              <FormButton type="submit" variant="primary" disabled={isCreating || !newKbName.trim()}>
                {isCreating ? '创建中…' : '创建'}
              </FormButton>
              <FormButton disabled={isCreating} onClick={closeCreateForm}>取消</FormButton>
            </div>
          </form>
        )}

        <div className={styles.kbList}>
          {listState === 'loading' && (
            <div className={styles.skeleton} role="status" aria-label="正在读取知识库">
              {[0, 1, 2].map(item => <div key={item} className={styles.skeletonItem} />)}
            </div>
          )}
          {listState === 'error' && (
            <div className={styles.stateBox}>
              <p role="alert">读取知识库失败</p>
              <FormButton variant="outline" onClick={() => void refreshKbs()}>重试</FormButton>
            </div>
          )}
          {listState === 'ready' && knowledgeBases.length === 0 && (
            <div className={styles.stateBox}>
              <div className={styles.stateIcon}>
                <AppIcon name="knowledge" size={22} />
              </div>
              <p className={styles.stateTitle}>还没有知识库</p>
              <p className={styles.stateHint}>创建一个知识库，添加文档后对话即可引用其中的内容。</p>
              <FormButton variant="outline" onClick={() => setIsAddingKb(true)}>
                <AppIcon name="plus" size={14} />
                新建知识库
              </FormButton>
            </div>
          )}
          {knowledgeBases.map((kb) => {
            const isActive = activeKbId === kb.id
            const isEditing = editingKbId === kb.id
            return (
              <div
                key={kb.id}
                className={`${styles.kbItem} ${isActive ? styles.kbItemActive : ''}`}
                onClick={() => setActiveKbId(kb.id)}
              >
                <span className={styles.kbAvatar} aria-hidden="true">
                  {kb.name.trim().charAt(0).toUpperCase() || '库'}
                </span>
                <div className={styles.kbItemBody}>
                  {isEditing ? (
                    <FormInput
                      className={styles.kbNameInput}
                      aria-label="重命名知识库"
                      value={editingKbName}
                      autoFocus
                      onClick={e => e.stopPropagation()}
                      onChange={(e) => setEditingKbName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return
                        if (e.key === 'Enter') { e.preventDefault(); void handleSaveEditKb() }
                        if (e.key === 'Escape') {
                          e.stopPropagation()
                          handleCancelEditKb()
                        }
                      }}
                      onBlur={() => void handleSaveEditKb()}
                    />
                  ) : (
                    <button
                      type="button"
                      className={styles.kbName}
                      title={kb.description ? `${kb.name} · ${kb.description}` : kb.name}
                      aria-current={isActive ? 'true' : undefined}
                      onClick={() => setActiveKbId(kb.id)}
                    >
                      {kb.name}
                    </button>
                  )}
                  <div className={styles.kbItemFoot}>
                    <span className={styles.kbStats}>
                      <span>{kb.docCount} 个文档</span>
                      {indexingKbIds.has(kb.id) ? (
                        <span className={styles.kbIndexing}><i aria-hidden="true" />建立索引中</span>
                      ) : (
                        <span>{kb.chunkCount} 个片段</span>
                      )}
                    </span>
                    <div className={styles.kbItemActions}>
                      {!isEditing && (
                        <button
                          type="button"
                          className={styles.editKbBtn}
                          onClick={(e) => handleStartEditKb(kb, e)}
                          title="重命名"
                          aria-label={`重命名 ${kb.name}`}
                        >
                          <AppIcon name="edit" size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.deleteKbBtn}
                        onClick={(e) => void handleDeleteKb(kb, e)}
                        title="删除知识库"
                        aria-label={`删除 ${kb.name}`}
                      >
                        <AppIcon name="trash" size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </aside>

      <section className={styles.rightPanel} aria-label="文档管理">
        <header className={styles.rightHeader}>
          <div className={styles.rightHeading}>
            <h1 className={styles.rightTitle}>{activeKb ? activeKb.name : '文档管理'}</h1>
            <p className={styles.rightDesc}>
              {activeKb
                ? (activeKb.description || DEFAULT_HINT)
                : knowledgeBases.length
                  ? '在左侧选择一个知识库，查看和管理它的文档。'
                  : '创建知识库后即可添加文档。'}
            </p>
          </div>
          {activeKb && (
            <FormButton
              variant="primary"
              className={styles.addFileBtn}
              onClick={() => void handleAddFiles()}
              disabled={isAddingFiles}
              title="添加文档到知识库"
            >
              <AppIcon name="plus" size={16} />
              {isAddingFiles ? '添加中…' : '添加文档'}
            </FormButton>
          )}
        </header>

        {activeKb && (
          <div className={styles.summary}>
            <span className={styles.stat}><strong>{activeKb.docCount}</strong> 个文档</span>
            <span className={styles.stat}><strong>{activeKb.chunkCount}</strong> 个片段</span>
            {currentDocuments && !currentDocuments.error && documents.length > 0 && (
              <span className={styles.stat}>
                <strong>{formatSize(documents.reduce((total, doc) => total + doc.size, 0))}</strong>
              </span>
            )}
            {indexState && (
              <span className={styles.indexState} data-tone={indexState.tone}>
                {indexState.tone === 'processing' && <i className={styles.spinner} aria-hidden="true" />}
                {indexState.text}
              </span>
            )}
            <span className={styles.summarySpacer} />
            <span className={styles.summaryHint}>对话中可直接引用已建立索引的文档</span>
          </div>
        )}

        {operationError && (
          <div className={styles.alert} role="alert">
            <span className={styles.alertText}>{operationError}</span>
            <FormButton onClick={() => setOperationError('')}>关闭</FormButton>
          </div>
        )}
        {!activeKb ? (
          <div className={styles.stateBox} data-center="true">
            <div className={styles.stateIcon}>
              <AppIcon name="knowledge" size={26} />
            </div>
            <p className={styles.stateTitle}>{knowledgeBases.length ? '选择一个知识库' : '从创建知识库开始'}</p>
            <p className={styles.stateHint}>
              {knowledgeBases.length
                ? '左侧列出了你的知识库，选择后可以添加文档、查看索引状态。'
                : '创建知识库并添加文档后，对话可以引用其中的内容来回答问题。'}
            </p>
          </div>
        ) : (
          <>
            {currentDocuments?.error && (
              <div className={styles.alert} role="alert">
                <span className={styles.alertText}>{currentDocuments.error}</span>
                <FormButton variant="outline" onClick={refreshDocs}>重试</FormButton>
              </div>
            )}
            {!currentDocuments ? (
              <div className={styles.docTable} role="status" aria-label="正在读取文档">
                {[0, 1, 2].map(item => <div key={item} className={`${styles.docRow} ${styles.docRowSkeleton}`}>&nbsp;</div>)}
              </div>
            ) : documents.length === 0 && !currentDocuments.error ? (
              <div className={styles.emptyDocs}>
                <div className={styles.stateIcon} data-large="true">
                  <AppIcon name="document" size={26} />
                </div>
                <p className={styles.stateTitle}>还没有文档</p>
                <p className={styles.stateHint}>
                  添加 PDF、Word、TXT、Markdown 等文件，Sage 会自动建立检索索引，供对话引用。
                </p>
                <FormButton variant="outline" onClick={() => void handleAddFiles()} disabled={isAddingFiles}>
                  <AppIcon name="plus" size={14} />
                  {isAddingFiles ? '添加中…' : '添加文档'}
                </FormButton>
              </div>
            ) : documents.length > 0 && (
              <div className={styles.docTable}>
                <div className={styles.docTableHeader} aria-hidden="true">
                  <span className={styles.colName}>文件名</span>
                  <span className={styles.colSize}>大小</span>
                  <span className={styles.colChunks}>片段</span>
                  <span className={styles.colStatus}>状态</span>
                  <span className={styles.colDate}>添加时间</span>
                  <span className={styles.colActions}></span>
                </div>
                {documents.map((doc) => {
                  const progress = progressMap[doc.id]
                  const displayStatus = progress?.status ?? doc.status
                  const isProcessing = processingStatuses.includes(displayStatus)
                  const ext = fileExt(doc.fileName)

                  return (
                    <div key={doc.id} className={styles.docRow}>
                      <span className={styles.colName}>
                        <span className={styles.fileIcon} data-kind={fileKind(ext)} aria-hidden="true">{ext}</span>
                        <span className={styles.fileName} title={doc.fileName}>{doc.fileName}</span>
                      </span>
                      <span className={styles.colSize}>{formatSize(doc.size)}</span>
                      <span className={styles.colChunks}>{doc.chunkCount} 片段</span>
                      <span className={styles.colStatus}>
                        <span className={styles.statusBadge} data-status={displayStatus}>
                          {isProcessing && <i className={styles.spinner} aria-hidden="true" />}
                          {displayStatus === 'ready' && doc.indexKey === 'keyword'
                            ? '关键词索引'
                            : statusLabel[displayStatus] ?? displayStatus}
                        </span>
                        {(doc.activeIndexId || doc.chunkCount > 0) && displayStatus !== 'ready' && <small>旧索引仍可查询</small>}
                        {doc.errorMessage && <small className={styles.docError} title={doc.errorMessage}>{doc.errorMessage}</small>}
                        {progress && isProcessing && (
                          <div className={styles.progressBar} aria-hidden="true">
                            <div className={styles.progressFill} style={{ width: `${progress.progress ?? 0}%` }} />
                          </div>
                        )}
                      </span>
                      <span className={styles.colDate}>{formatDate(doc.createdAt)}</span>
                      <span className={styles.colActions}>
                        {['ready', 'failed'].includes(doc.status) && (
                          <button
                            type="button"
                            className={styles.rebuildBtn}
                            onClick={() => void handleRebuildDoc(doc.id)}
                            title="重新索引"
                            aria-label={`重新索引 ${doc.fileName}`}
                          >
                            <AppIcon name="refresh" size={14} />
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.removeDocBtn}
                          onClick={() => void handleRemoveDoc(doc)}
                          title="移除文档"
                          aria-label={`移除 ${doc.fileName}`}
                        >
                          <AppIcon name="close" size={14} />
                        </button>
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}

export default KnowledgeBasePanel
