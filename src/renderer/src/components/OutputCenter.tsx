import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Output, OutputPreview } from '../../../shared/automation'
import { FormInput, PrimaryButton } from './FormField'
import { Action } from './Workbench'
import AppIcon, { type IconName } from './AppIcon'
import FileTypeIcon from './FileTypeIcon'
import layout from './OutputCenter.module.css'
import styles from './Workbench.module.css'

const formats = {
  文档: ['doc', 'docx', 'pdf', 'md', 'txt', 'rtf', 'odt'],
  幻灯片: ['ppt', 'pptx', 'odp'],
  电子表格: ['xls', 'xlsx', 'csv', 'tsv', 'ods'],
  图像: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'bmp', 'avif'],
  网页: ['html', 'htm'],
}
const labels: Record<string, string> = { doc: 'Word', docx: 'Word', md: 'Markdown', xls: 'Excel', xlsx: 'Excel', pptx: 'PowerPoint' }
const categories = ['最近', '全部', '收藏', ...Object.keys(formats), '任务结果', '项目变更', '其他']
const icons: Partial<Record<string, IconName>> = { 任务结果: 'tasks', 网页: 'globe', 图像: 'image', 幻灯片: 'slides' }
const outputKey = (item: Output) => JSON.stringify([item.kind, item.taskId, item.conversationId, item.messageId, item.changeId, item.attachmentId, item.path])
const bookmarkKey = 'sage.library.bookmarks'

function describe(item: Output) {
  const ext = /\.([a-z0-9]{1,10})$/i.exec(item.title)?.[1].toLowerCase()
  const fileType = Object.entries(formats).find(([, extensions]) => extensions.includes(ext ?? ''))?.[0] ?? '其他'
  const category = item.kind === 'task' ? '任务结果' : item.kind === 'project' ? '项目变更' : item.kind === 'image' ? '图像' : fileType
  // 项目变更按来源筛选，缩略图按实际文件类型显示。
  const type = item.kind === 'project' ? fileType : category
  const icon = type === '其他' && /^(js|jsx|ts|tsx|py|java|go|rs|c|cpp|h|cs|css|vue|rb|php|sh|sql|json|ya?ml)$/i.test(ext ?? '')
    ? 'code' : icons[type]
  const format = ext && (item.kind === 'file' || item.kind === 'image') ? labels[ext] ?? ext.toUpperCase() : category
  return { item, category, format, icon, key: outputKey(item) }
}

function relativeTime(updated: number) {
  const minutes = Math.floor((Date.now() - updated) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return minutes + ' 分钟前'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前'
  if (minutes < 10080) return Math.floor(minutes / 1440) + ' 天前'
  return new Date(updated).toLocaleDateString()
}

function Thumbnail({ item, icon }: Pick<ReturnType<typeof describe>, 'item' | 'icon'>) {
  const ref = useRef<HTMLSpanElement>(null)
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (item.kind !== 'image' || !ref.current) return
    let live = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void window.electronAPI.automation.preview(item).then(value => {
        if (live && value.format === 'image') setSrc(value.content)
      }).catch(() => { /* Keep the format icon when the image is unavailable. */ })
    })
    observer.observe(ref.current)
    return () => { live = false; observer.disconnect() }
  }, [item])
  return <span ref={ref} className={layout.thumb} aria-hidden="true">
    {src ? <img src={src} alt="" />
      : icon ? <AppIcon name={icon} size={24} /> : <FileTypeIcon name={item.title} />}
  </span>
}

function Preview({ item }: { item: Output }) {
  const [preview, setPreview] = useState<OutputPreview>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  useEffect(() => {
    let live = true
    void window.electronAPI.automation.preview(item).then(value => { if (live) setPreview(value) })
      .catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [item, revision])
  if (error) return <div className={styles.row}>
    <p role="alert" className={styles.error}>{error}</p>
    <Action label="重试预览" onClick={() => { setError(''); retry(value => value + 1) }} />
  </div>
  if (!preview) return <p role="status">正在加载预览…</p>
  if (preview.format === 'image') return <img src={preview.content} alt={item.title} style={{ maxWidth:'100%', maxHeight:'55vh' }} />
  return <>
    <p className={styles.muted}>{preview.format === 'diff' ? '快照中的增删行' : '文本预览'}{preview.content.length >= 100000 ? ' · 仅显示前 10 万字符' : ''}</p>
    <pre className={styles.code}>{preview.content || '暂无内容'}</pre>
  </>
}

function readBookmarks(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(bookmarkKey) ?? '[]')
    if (Array.isArray(saved)) return new Set(saved.filter(key => typeof key === 'string'))
  } catch { /* Storage may be unavailable. */ }
  return new Set()
}

export default function OutputCenter({ openSource, onCreate }: { openSource: (item: Output) => void; onCreate: () => void }) {
  const [items, setItems] = useState<ReturnType<typeof describe>[]>([])
  const [selected, setSelected] = useState<Output>()
  const results = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('全部')
  const [grid, setGrid] = useState(false)
  const [bookmarks, setBookmarks] = useState(readBookmarks)
  const [count, setCount] = useState(40)
  const [error, setError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [folderError, setFolderError] = useState('')
  const [busy, setBusy] = useState(true)
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true
    setBusy(true)
    setError('')
    void window.electronAPI.automation.outputs().then(rows => {
      if (live) setItems(rows.map(describe))
    }).catch(e => { if (live) setError(e.message) }).finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [revision])
  useEffect(() => {
    if (selected) dialog.current?.showModal()
  }, [selected])

  useLayoutEffect(() => {
    results.current?.scrollTo(0, 0)
  }, [kind, query, grid])

  function toggleBookmark(key: string) {
    const next = new Set(bookmarks)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    try {
      localStorage.setItem(bookmarkKey, JSON.stringify([...next]))
      setBookmarks(next)
      setSaveError('')
    } catch { setSaveError('未能保存收藏，请重试。') }
  }

  const search = query.trim().toLowerCase()
  const since = Date.now() - 30 * 86400000
  const matches = items.filter(({ item, key, category, format }) =>
    (kind === '全部' || kind === category || (kind === '收藏' && bookmarks.has(key)) || (kind === '最近' && item.updated >= since)) &&
    (!search || [item.title, item.source, item.path, format].join(' ').toLowerCase().includes(search)))
  return <main className={layout.page}>
    <div className={layout.content}>
      <header className={layout.heading}>
        <h1>资料空间</h1>
        <div className={layout.search}>
          <AppIcon name="search" size={16} />
          <FormInput search aria-label="搜索资料" placeholder="搜索" value={query}
            onChange={e => { setCount(40); setQuery(e.target.value) }}
            onKeyDown={e => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing && query) {
                e.preventDefault()
                setCount(40)
                setQuery('')
              }
            }} />
        </div>
        <PrimaryButton icon="plus" title="在新对话中创建资料" onClick={onCreate}>创建</PrimaryButton>
      </header>
      <div className={layout.toolbar}>
        <div className={layout.filters} role="group" aria-label="资料分类">
          {categories.map(label => <button key={label} aria-pressed={kind === label}
            title={label === '最近' ? '最近 30 天' : label}
            onClick={() => { setKind(label); setCount(40) }}>{label}</button>)}
        </div>
        <div className={layout.tools}>
          <Action icon="refresh" label="刷新资料" disabled={busy} onClick={() => refresh(n => n + 1)} />
          <Action icon="apps" label="网格视图" aria-pressed={grid} onClick={() => setGrid(true)} />
          <Action icon="list" label="列表视图" aria-pressed={!grid} onClick={() => setGrid(false)} />
        </div>
      </div>
    </div>
    <div className={layout.results} ref={results}>
      {busy && <p role="status">正在读取资料…</p>}
      {error && <div className={styles.row}>
        <p role="alert" className={styles.error}>{error}</p><Action label="重试" onClick={() => refresh(n => n + 1)} />
      </div>}
      {saveError && <p role="alert" className={styles.error}>{saveError}</p>}
      {!busy && !error && !matches.length && <section className={layout.empty} role="status">
        <AppIcon name="folder" size={28} />
        <h2>{!items.length ? '暂无资料' : query ? '没有匹配的资料' : kind === '收藏' ? '暂无收藏' : kind === '最近' ? '近 30 天暂无资料' : '此分类暂无资料'}</h2>
        {!items.length ? <p>对话中生成的文件、图片、任务结果和项目变更会显示在这里。</p>
          : <Action label="清除筛选" onClick={() => { setQuery(''); setKind('全部'); setCount(40) }} />}
      </section>}
      <ul className={grid ? layout.grid : layout.list} aria-label="资料">
        {matches.slice(0, count).map(row => {
          const { item, key, format } = row
          const saved = bookmarks.has(key)
          return <li key={key} className={layout.item}>
            <button className={layout.open} title={item.path || item.title} aria-haspopup="dialog"
              onClick={() => { setFolderError(''); setSelected(item) }}>
              <Thumbnail item={item} icon={row.icon} />
              <span className={layout.info}>
                <span className={layout.title}>{item.title}</span>
                <span>{format} · <time title={new Date(item.updated).toLocaleString()}>{relativeTime(item.updated)}</time></span>
              </span>
              {item.source !== item.title && <span className={layout.source} title={item.source}>{item.source}</span>}
            </button>
            <Action className={layout.star} icon="bookmark" label={(saved ? '取消收藏 ' : '收藏 ') + item.title}
              aria-pressed={saved} onClick={() => toggleBookmark(key)} />
          </li>
        })}
      </ul>
      {matches.length > count && <Action label="加载更多" onClick={() => setCount(n => n + 40)} />}
    </div>
    <dialog ref={dialog} className={layout.dialog} aria-labelledby="preview-title" onClose={() => setSelected(undefined)}>
      {selected && <>
        <header className={layout.heading}>
          <h2 id="preview-title">{selected.title}</h2>
          <Action label="关闭预览" icon="close" onClick={() => dialog.current?.close()} />
        </header>
        <div className={layout.preview}>
          <p>{selected.source}</p>
          {selected.path && <p>{selected.path}</p>}
          <Preview item={selected} />
        </div>
        {folderError && <p role="alert" className={styles.error}>{folderError}</p>}
        <footer className={styles.row}>
          {(selected.taskId || (selected.conversationId && selected.messageId)) &&
            <Action label={selected.taskId ? '查看任务' : '定位对话'} onClick={() => { dialog.current?.close(); openSource(selected) }} />}
          {selected.path && <Action label="打开目录" icon="folder" onClick={async () => {
            try { setFolderError(await window.electronAPI.revealInFolder(selected.path!) || '') }
            catch (e) { setFolderError((e as Error).message) }
          }}>打开目录</Action>}
        </footer>
      </>}
    </dialog>
  </main>
}
