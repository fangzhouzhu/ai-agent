import { FormButton, FormInput, FormTextarea } from './FormField'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import styles from './KnowledgeBase.module.css'
import AppIcon from './AppIcon'
import CustomSelect from './CustomSelect'
import AppMenu from './AppMenu'
import { showModalWithFocusReturn, useAppDialog } from './AppDialogProvider'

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
  if (/^(XLS|XLSX|CSV)$/.test(ext)) return 'sheet'
  if (/^(MD|DOC|DOCX)$/.test(ext)) return 'document'
  return 'text'
}

function FileIcon({ ext }: { ext: string }) {
  return (
    <svg className={styles.fileIcon} data-kind={fileKind(ext)} viewBox="0 0 28 32" aria-hidden="true">
      <path d="M3 1h15l9 9v19q0 2-2 2H3q-2 0-2-2V3q0-2 2-2ZM18 1v7q0 2 2 2h7" fill="none" stroke="currentColor" />
      <text x="14" y="22" textAnchor="middle" fill="currentColor" fontSize={ext.length > 3 ? 7 : 8} fontWeight="650">{ext}</text>
    </svg>
  )
}

function Search({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className={styles.search}>
      <AppIcon name="search" size={16} />
      <FormInput type="search" aria-label={label} placeholder={label} value={value} onChange={e => onChange(e.target.value)} />
    </label>
  )
}

function LibraryDialog({ library, onClose, onSaved }: {
  library: KnowledgeBase | null
  onClose: () => void
  onSaved: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(library?.name ?? '')
  const [description, setDescription] = useState(library?.description ?? '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  React.useLayoutEffect(() => showModalWithFocusReturn(dialog.current!), [])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setError('')
    try {
      const data = { name: name.trim(), description: description.trim() }
      const api = window.electronAPI.kb
      const result = library ? await api.update(library.id, data) : await api.create(data)
      if (!result) throw new Error('知识库不存在，请刷新后重试。')
      onSaved(result.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试。')
      setSaving(false)
    }
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="kb-form-title"
      onCancel={e => { e.preventDefault(); if (!saving) onClose() }}>
      <form onSubmit={save}>
        <h2 id="kb-form-title"><AppIcon name="knowledge" size={23} />{library ? '编辑知识库' : '新建知识库'}</h2>
        <div className={styles.fields}>
          <label>知识库名称
            <FormInput required placeholder="例如：产品资料" value={name} readOnly={saving} onChange={e => setName(e.target.value)} />
          </label>
          <label>描述（可选）
            <FormTextarea rows={3} placeholder="说明这个知识库的内容或用途" value={description} readOnly={saving} onChange={e => setDescription(e.target.value)} />
          </label>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <FormButton disabled={saving} onClick={onClose}>取消</FormButton>
          <FormButton type="submit" className={styles.primary} variant="primary" disabled={saving || !name.trim()}>
            {saving ? '保存中…' : library ? '保存' : '创建'}
          </FormButton>
        </footer>
      </form>
    </dialog>
  )
}

const filters = [
  { value: 'all', label: '全部知识库' },
  { value: 'populated', label: '有文档' },
  { value: 'empty', label: '无文档' },
]

const statusLabel: Record<string, string> = {
  pending: '等待中',
  parsing: '解析中',
  chunking: '切片中',
  embedding: '建立索引',
  ready: '已就绪',
  failed: '失败',
}

const processingStatuses = ['pending', 'parsing', 'chunking', 'embedding']

const DEFAULT_HINT = 'Sage 会自动为添加的文档建立检索索引。'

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
  const [editor, setEditor] = useState<KnowledgeBase | 'new' | null>(null)
  const [menuButton, setMenuButton] = useState<HTMLElement | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [docQuery, setDocQuery] = useState('')
  const [isAddingFiles, setIsAddingFiles] = useState(false)
  const [operationError, setOperationError] = useState('')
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
      if (!data.docId && data.status === 'failed' && data.kbId === activeKbId) setOperationError(data.message)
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
  }, [activeKbId, refreshDocs, refreshKbs])

  const handleDeleteKb = useCallback(async (kb: KnowledgeBase) => {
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
      await refreshKbs()
      if (activeKbId === kb.id) setActiveKbId(null)
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : '删除知识库失败。')
    }
  }, [activeKbId, confirm, refreshKbs, setActiveKbId])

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
  useEffect(() => {
    if (!activeKb && listState === 'ready' && knowledgeBases.length) setActiveKbId(knowledgeBases[0].id)
  }, [activeKb, knowledgeBases, listState, setActiveKbId])

  useEffect(() => { setDocQuery(''); setOperationError('') }, [activeKbId])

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

  const visibleKbs = knowledgeBases.filter(kb =>
    (filter === 'all' || (filter === 'populated' ? kb.docCount > 0 : kb.docCount === 0)) &&
    [kb.name, kb.description].some(text => text?.toLowerCase().includes(query.trim().toLowerCase()))
  )
  const visibleDocs = documents.filter(doc => doc.fileName.toLowerCase().includes(docQuery.trim().toLowerCase()))
  const resetFilters = () => { setQuery(''); setFilter('all') }
  const menuRect = menuButton?.getBoundingClientRect()

  return (
    <div className={styles.container}>
      {editor && <LibraryDialog library={editor === 'new' ? null : editor} onClose={() => setEditor(null)}
        onSaved={async id => {
          setEditor(null)
          resetFilters()
          await refreshKbs()
          setActiveKbId(id)
        }} />}
      {menuButton && menuRect && activeKb && <AppMenu
        label="知识库操作"
        width={164} position={{ top: menuRect.bottom + 4, left: menuRect.right - 164 }}
        returnFocusTo={menuButton} onClose={() => setMenuButton(null)}
        items={[
          { label: '编辑知识库', icon: 'edit', onSelect: () => setEditor(activeKb) },
          { label: '删除知识库', icon: 'trash', danger: true, onSelect: () => void handleDeleteKb(activeKb) },
        ]}
      />}
      <aside className={styles.leftPanel} aria-label="知识库列表">
        <div className={styles.leftHeader}>
          <h2>知识库</h2>
          {listState === 'ready' && <span className={styles.leftCount}>{knowledgeBases.length}</span>}
          <FormButton className={styles.primary} variant="primary" aria-label="新建知识库" aria-haspopup="dialog" onClick={() => setEditor('new')}>
            <AppIcon name="plus" size={17} />新建
          </FormButton>
        </div>
        <div className={styles.toolbar}>
          <Search label="搜索知识库" value={query} onChange={setQuery} />
          <CustomSelect
            size="compact"
            ariaLabel={'筛选知识库，当前为' + filters.find(item => item.value === filter)?.label}
            rootClassName={styles.filter}
            menuClassName={styles.filterOptions}
            options={filters}
            value={filter}
            onChange={setFilter}
            renderValue={() => <AppIcon name="sliders" size={18} className={filter === 'all' ? undefined : styles.filtered} />}
          />
        </div>
        <div className={styles.kbList}>
          {listState === 'loading' && <div role="status" className={styles.stateBox}>正在读取知识库…</div>}
          {listState === 'error' && (
            <div className={styles.stateBox}>
              <p role="alert">读取知识库失败</p>
              <FormButton variant="outline" onClick={() => void refreshKbs()}>重试</FormButton>
            </div>
          )}
          {listState === 'ready' && !visibleKbs.length && (
            <div className={styles.stateBox}>
              {knowledgeBases.length ? <>
                <p role="status">没有匹配的知识库</p>
                <FormButton variant="outline" onClick={resetFilters}>清除筛选</FormButton>
              </> : <p>还没有知识库</p>}
            </div>
          )}
          {visibleKbs.map(kb => (
            <button type="button" key={kb.id} className={styles.kbItem} title={kb.name}
              aria-current={activeKbId === kb.id ? 'true' : undefined} onClick={() => setActiveKbId(kb.id)}>
              <AppIcon name="knowledge" size={24} />
              <span>
                <strong>{kb.name}</strong>
                <span>{kb.docCount} 个文档 · {indexingKbIds.has(kb.id) ? '建立索引中' : kb.chunkCount + ' 个片段'}</span>
              </span>
            </button>
          ))}
        </div>
      </aside>

      <section className={styles.rightPanel} aria-label="文档管理">
        {activeKb && <>
          <header className={styles.rightHeader}>
            <h1 title={activeKb.name}>{activeKb.name}</h1>
            <FormButton variant="primary" className={styles.primary} title="重新选择同一源文件可更新已有文档" onClick={() => void handleAddFiles()} disabled={isAddingFiles}>
              <AppIcon name="plus" size={18} />{isAddingFiles ? '添加中…' : '添加或更新文档'}
            </FormButton>
            <FormButton aria-label="知识库操作" aria-haspopup="menu" aria-expanded={Boolean(menuButton)}
              onClick={e => setMenuButton(menuButton ? null : e.currentTarget)}>
              <AppIcon name="more" size={21} />
            </FormButton>
          </header>
          <p className={styles.rightDesc} title={activeKb.description}>{activeKb.description || DEFAULT_HINT}</p>
          <div className={styles.summary}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5" />
            </svg>
            <span>{activeKb.docCount} 个文档</span>
            <span>{activeKb.chunkCount} 个片段</span>
            {currentDocuments && !currentDocuments.error && documents.length > 0 && (
              <span>{formatSize(documents.reduce((total, doc) => total + doc.size, 0))}</span>
            )}
            {indexState && !currentDocuments?.error && (
              <strong role="status" data-tone={indexState.tone}>
                {indexState.tone === 'processing' ? <i className={styles.spinner} aria-hidden="true" />
                  : <AppIcon name={indexState.tone === 'ready' ? 'check' : 'alert'} size={16} />}
                {indexState.text}
              </strong>
            )}
          </div>
          <div className={styles.docHeader}>
            <h2>文档列表</h2>
            <Search label="搜索文档" value={docQuery} onChange={setDocQuery} />
          </div>
        </>}

        {operationError && (
          <div className={styles.alert} role="alert">
            <span className={styles.alertText}>{operationError}</span>
            <FormButton onClick={() => setOperationError('')}>关闭</FormButton>
          </div>
        )}
        {!activeKb ? (
          <div className={styles.emptyDocs}>
            <div className={styles.stateIcon}><AppIcon name="knowledge" size={28} /></div>
            {listState === 'error' ? <p>暂时无法显示知识库，请重试。</p>
              : listState === 'loading' || knowledgeBases.length ? <p>正在读取知识库…</p>
              : <>
                <h2>从创建知识库开始</h2>
                <p>添加文档后，就能在对话中引用其中的内容。</p>
                <FormButton variant="outline" onClick={() => setEditor('new')}>新建知识库</FormButton>
              </>}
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
            ) : documents.length > 0 && !visibleDocs.length ? (
              <div className={styles.emptyDocs}>
                <p role="status">没有匹配的文档</p>
                <FormButton variant="outline" onClick={() => setDocQuery('')}>清除搜索</FormButton>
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
                {visibleDocs.map((doc) => {
                  const progress = progressMap[doc.id]
                  const displayStatus = progress?.status ?? doc.status
                  const isProcessing = processingStatuses.includes(displayStatus)
                  const ext = fileExt(doc.fileName)

                  return (
                    <div key={doc.id} className={styles.docRow}>
                      <span className={styles.colName}>
                        <FileIcon ext={ext} />
                        <span className={styles.fileName} title={doc.originalPath || doc.fileName}>{doc.fileName}</span>
                      </span>
                      <span className={styles.colSize}>{formatSize(doc.size)}</span>
                      <span className={styles.colChunks}>{doc.chunkCount}<span> 片段</span></span>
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
                        {['ready', 'failed'].includes(displayStatus) && (
                          <button
                            type="button"
                            className={styles.rebuildBtn}
                            onClick={() => void handleRebuildDoc(doc.id)}
                            title="重新索引已保存的副本。更新源文件内容请重新添加同一文件。"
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
            <footer className={styles.hint}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                <circle cx="8" cy="8" r="6.5" /><path d="M8 7v5M8 4v1.5" />
              </svg>
              已建立索引的文档可在对话中直接引用。
            </footer>
          </>
        )}
      </section>
    </div>
  )
}

export default KnowledgeBasePanel
