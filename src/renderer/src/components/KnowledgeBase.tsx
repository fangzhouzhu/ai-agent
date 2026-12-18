import { FormInput } from './FormField'
import React, { useCallback, useEffect, useRef, useState } from 'react'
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

const statusLabel: Record<string, string> = {
  pending: '等待中',
  parsing: '解析中',
  chunking: '切片中',
  embedding: '建立索引',
  ready: '已就绪',
  failed: '失败',
}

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
    setOperationError('')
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
      setOperationError(error instanceof Error ? error.message : '创建知识库失败。')
    } finally {
      setIsCreating(false)
    }
  }, [isCreating, newKbDesc, newKbName, refreshKbs, setActiveKbId])

  const handleDeleteKb = useCallback(async (kbId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!await confirm({ message: '确定要删除该知识库及其所有文档和索引吗？', tone: 'danger' })) {
      return
    }
    setOperationError('')
    try {
      await window.electronAPI.kb.delete(kbId)
      if (activeKbId === kbId) setActiveKbId(null)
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
    setEditingKbId(null)
    setEditingKbName('')
    setOperationError('')
    try {
      await window.electronAPI.kb.update(editingKbId, { name: editingKbName.trim() })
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

  const handleRemoveDoc = useCallback(async (docId: string) => {
    if (!await confirm({ message: '确定要从知识库中移除该文档吗？', tone: 'danger' })) {
      return
    }
    setOperationError('')
    try {
      await window.electronAPI.kb.removeDoc(docId)
      refreshDocs()
      await refreshKbs()
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : '移除文档失败。')
    }
  }, [confirm, refreshDocs, refreshKbs])

  const handleRebuildDoc = useCallback(async (docId: string) => {
    setOperationError('')
    try { await window.electronAPI.kb.rebuildDoc(docId) }
    catch (error) { setOperationError(error instanceof Error ? error.message : '重建失败，旧索引已保留。') }
    refreshDocs()
  }, [refreshDocs])

  const activeKb = knowledgeBases.find((item) => item.id === activeKbId) ?? null
  const currentDocuments = documentResult?.kbId === activeKbId ? documentResult : null
  const documents = currentDocuments?.docs ?? []

  return (
    <div className={styles.container}>
      <div className={styles.leftPanel}>
        <div className={styles.leftHeader}>
          <span className={styles.leftTitle}>知识库</span>
          <button
            type="button"
            className={styles.addKbBtn}
            onClick={() => setIsAddingKb(true)}
            title="新建知识库"
            aria-label="新建知识库"
          >
            <AppIcon name="plus" size={18} />
          </button>
        </div>

        {isAddingKb && (
          <form className={styles.newKbForm} onSubmit={event => { event.preventDefault(); void handleCreateKb() }}>
            <FormInput
              aria-label="知识库名称"
              placeholder="知识库名称"
              value={newKbName}
              disabled={isCreating}
              onChange={(e) => setNewKbName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !e.nativeEvent.isComposing && !isCreating) setIsAddingKb(false)
              }}
              autoFocus
            />
            <FormInput
              aria-label="知识库描述"
              placeholder="描述（可选）"
              value={newKbDesc}
              disabled={isCreating}
              onChange={(e) => setNewKbDesc(e.target.value)}
            />
            <div className={styles.newKbActions}>
              <button type="submit" className={styles.confirmBtn} disabled={isCreating || !newKbName.trim()}>
                {isCreating ? '创建中…' : '创建'}
              </button>
              <button type="button" className={styles.cancelBtn} disabled={isCreating} onClick={() => setIsAddingKb(false)}>
                取消
              </button>
            </div>
          </form>
        )}

        <div className={styles.kbList}>
          {listState === 'loading' && <p className={styles.emptyHint} role="status">正在读取知识库…</p>}
          {listState === 'error' && <div className={styles.emptyHint}><p role="alert">读取知识库失败。</p><button type="button" className="ui-btn" onClick={() => void refreshKbs()}>重试</button></div>}
          {listState === 'ready' && knowledgeBases.length === 0 && <p className={styles.emptyHint}>暂无知识库，点击 + 创建</p>}
          {knowledgeBases.map((kb) => (
            <div
              key={kb.id}
              className={`${styles.kbItem} ${activeKbId === kb.id ? styles.kbItemActive : ''}`}
            >
              <div className={styles.kbItemTop}>
                {editingKbId === kb.id ? (
                  <FormInput
                    className={styles.kbNameInput}
                    aria-label="重命名知识库"
                    value={editingKbName}
                    autoFocus
                    onChange={(e) => setEditingKbName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      if (e.key === 'Enter') void handleSaveEditKb()
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        handleCancelEditKb()
                      }
                    }}
                    onBlur={() => void handleSaveEditKb()}
                  />
                ) : (
                  <button type="button" className={styles.kbName} title={kb.name} aria-pressed={activeKbId === kb.id} onClick={() => setActiveKbId(kb.id)}>
                    {kb.name}
                  </button>
                )}
                <div className={styles.kbItemActions}>
                  <button
                    className={styles.editKbBtn}
                    onClick={(e) => handleStartEditKb(kb, e)}
                    title="重命名"
                    aria-label={`重命名 ${kb.name}`}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                    </svg>
                  </button>
                  <button
                    className={styles.deleteKbBtn}
                    onClick={(e) => void handleDeleteKb(kb.id, e)}
                    title="删除知识库"
                    aria-label={`删除 ${kb.name}`}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 6h18" />
                      <path d="M8 6V4h8v2" />
                      <path d="M19 6l-1 14H6L5 6" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className={styles.kbStats}>
                {kb.docCount} 个文档 · {kb.chunkCount} 个片段
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className={styles.rightPanel}>
        <div className={styles.kbPageToolbar}>
          <div>
            <h1 className={styles.kbPageTitle}>文档管理</h1>
            <div className={styles.kbPageHint}>
              添加文档后，Sage 会自动为它建立检索索引。
            </div>
          </div>
        </div>

        {operationError && <div className={styles.operationError}><p role="alert">{operationError}</p><button type="button" className="ui-btn" onClick={() => setOperationError('')}>关闭</button></div>}
        {!activeKb ? (
          <div className={styles.noKbSelected}>
            <AppIcon name="knowledge" size={30} className={styles.noKbIcon} />
            <p className={styles.noKbText}>{knowledgeBases.length ? '选择知识库查看文档' : '创建知识库后即可添加文档'}</p>
          </div>
        ) : (
          <>
            <div className={styles.rightHeader}>
              <div className={styles.rightTitle}>
                <span>{activeKb.name}</span>
                {activeKb.description && (
                  <span className={styles.rightDesc}>{activeKb.description}</span>
                )}
              </div>
              <button
                className={styles.addFileBtn}
                onClick={() => void handleAddFiles()}
                disabled={isAddingFiles}
                title="添加文档到知识库"
              >
                {isAddingFiles ? '添加中...' : '+ 添加文档'}
              </button>
            </div>

            {currentDocuments?.error && <div className={styles.operationError}><p role="alert">{currentDocuments.error}</p><button type="button" className="ui-btn" onClick={refreshDocs}>重试</button></div>}
            {!currentDocuments ? (
              <div role="status" className={styles.loading}>正在读取文档…</div>
            ) : documents.length === 0 && !currentDocuments.error ? (
              <div className={styles.emptyDocs}>
                <div>暂无文档</div>
                <div className={styles.emptyDocsHint}>点击“添加文档”上传 PDF、Word、TXT 等文件</div>
              </div>
            ) : documents.length > 0 && (
              <div className={styles.docTable}>
                <div className={styles.docTableHeader}>
                  <span className={styles.colName}>文件名</span>
                  <span className={styles.colSize}>大小</span>
                  <span className={styles.colChunks}>片段</span>
                  <span className={styles.colStatus}>状态</span>
                  <span className={styles.colDate}>时间</span>
                  <span className={styles.colActions}></span>
                </div>
                {documents.map((doc) => {
                  const progress = progressMap[doc.id]
                  const displayStatus = progress?.status ?? doc.status

                  return (
                    <div key={doc.id} className={styles.docRow}>
                      <span className={styles.colName} title={doc.fileName}>
                        {doc.fileName}
                      </span>
                      <span className={styles.colSize}>{formatSize(doc.size)}</span>
                      <span className={styles.colChunks}>{doc.chunkCount} 片段</span>
                      <span className={styles.colStatus}>
                        <span
                          className={styles.statusBadge}
                          data-status={displayStatus}
                        >
                          {displayStatus === 'ready' && doc.indexKey === 'keyword'
                            ? '关键词索引'
                            : statusLabel[displayStatus] ?? displayStatus}
                        </span>
                        {(doc.activeIndexId || doc.chunkCount > 0) && displayStatus !== 'ready' && <small>旧索引可查询</small>}
                        {doc.errorMessage && <small title={doc.errorMessage}>{doc.errorMessage}</small>}
                        {progress && displayStatus !== 'ready' && displayStatus !== 'failed' && (
                          <div className={styles.progressBar}>
                            <div
                              className={styles.progressFill}
                              style={{ width: `${progress.progress ?? 0}%` }}
                            />
                          </div>
                        )}
                      </span>
                      <span className={styles.colDate}>{formatDate(doc.createdAt)}</span>
                      <span className={styles.colActions}>
                        {['ready', 'failed'].includes(doc.status) && (
                          <button
                            className={styles.rebuildBtn}
                            onClick={() => void handleRebuildDoc(doc.id)}
                            title="重新索引"
                            aria-label={`重新索引 ${doc.fileName}`}
                          >
                            ↻
                          </button>
                        )}
                        <button
                          className={styles.removeDocBtn}
                          onClick={() => void handleRemoveDoc(doc.id)}
                          title="移除文档"
                          aria-label={`移除 ${doc.fileName}`}
                        >
                          ×
                        </button>
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export default KnowledgeBasePanel
