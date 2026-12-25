import { OpenUISurface, UIMessage, type UIRequest, type Surface } from './OpenUISurface'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { FileArtifactView, FileMenu, previewDocument } from './ArtifactCard'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { fileExtension, pathKey, previewKindOf, type PreviewTarget } from '../../../shared/preview'
import OperationError from './OperationError'
import { FormInput, FormSelect } from './FormField'
import React, { useReducer, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CodeChange, FilePreview as FilePreviewData, Project, ProjectEntry } from '../../../preload'
import type { Message } from '../types/conversation'
import AppIcon, { type IconName } from './AppIcon'
import PanelResize from './PanelResize'
import CodeChangesCard from './CodeChangesCard'
import styles from './Workbench.module.css'

export function Action({ icon, label, children, className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; label: string }) {
  return <button type="button" aria-label={label} title={label} data-icon-only={icon && children == null ? true : undefined} className={styles.action + ' ' + className} {...props}>
    {icon && <AppIcon name={icon} size={16} />}{children ?? (!icon && label)}
  </button>
}

function fileUrl(filePath: string) {
  const normalized = filePath.replace(/\\/g, '/')
  if (/^[A-Za-z]:\//.test(normalized)) {
    return `file:///${normalized.split('/').map((part, index) => index === 0 ? part : encodeURIComponent(part)).join('/')}`
  }
  if (normalized.startsWith('//')) {
    return `file:${normalized.split('/').map(part => encodeURIComponent(part)).join('/')}`
  }
  return `file://${normalized.startsWith('/') ? '' : '/'}${normalized.split('/').map(part => encodeURIComponent(part)).join('/')}`
}

function displayAddress(url: string) {
  if (url === 'about:blank') return ''
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'file:') return decodeURIComponent(parsed.pathname).replace(/^\/([A-Za-z]:)/, '$1')
    return parsed.href
  } catch {
    return url
  }
}

function resolveAddress(value: string) {
  const address = value.trim()
  if (/^[A-Za-z]:[\\/]/.test(address)) return fileUrl(address)
  const includesScheme = /^[a-z][a-z\d+.-]*:/i.test(address) && !/^[a-z\d.-]+:\d+(?:\/|$)/i.test(address)
  const parsed = new URL(includesScheme ? address : `https://${address}`)
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href
  if (parsed.protocol === 'file:' && !parsed.host) return parsed.href
  throw new Error('请输入 HTTP、HTTPS 地址或本地文件路径。')
}

function PreviewBrowser({ initialUrl, name, onTitle }: {
  initialUrl: string; name: string; onTitle?: (title: string) => void
}) {
  const titleHandler = useRef(onTitle)
  titleHandler.current = onTitle
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<Electron.WebviewTag | null>(null)
  const [address, setAddress] = useState(() => displayAddress(initialUrl))
  const [navigation, setNavigation] = useState({ canGoBack: false, canGoForward: false })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = document.createElement('webview')
    view.className = styles.browserGuest
    view.setAttribute('webpreferences', 'nodeIntegration=no,contextIsolation=yes,sandbox=yes,webSecurity=yes')
    view.setAttribute('partition', 'persist:workbench-preview')
    view.setAttribute('title', name)
    const syncNavigation = () => {
      setAddress(displayAddress(view.getURL()))
      setNavigation({ canGoBack: view.canGoBack(), canGoForward: view.canGoForward() })
    }
    const onDomReady = () => {
      viewRef.current = view
      syncNavigation()
    }
    const onFailLoad = (event: Electron.DidFailLoadEvent) => {
      if (event.isMainFrame && event.errorCode !== -3) setError('网页加载失败：' + event.errorDescription)
    }
    view.addEventListener('page-title-updated', event => {
      if (event.title && event.title !== 'about:blank') titleHandler.current?.(event.title)
    })
    view.addEventListener('did-navigate', syncNavigation)
    view.addEventListener('did-navigate-in-page', syncNavigation)
    view.addEventListener('did-start-loading', () => { setLoading(true); setError('') })
    view.addEventListener('did-stop-loading', () => setLoading(false))
    view.addEventListener('dom-ready', onDomReady)
    view.addEventListener('did-fail-load', onFailLoad)
    host.appendChild(view)
    view.setAttribute('src', initialUrl)
    return () => {
      viewRef.current = null
      view.remove()
    }
  }, [initialUrl, name])

  const handleNavigate = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = address.trim()
    if (!value) return
    let target: string
    try {
      target = resolveAddress(value)
    } catch {
      setError('请输入有效的 HTTP、HTTPS 地址或本地文件路径。')
      return
    }
    const view = viewRef.current
    if (!view) {
      setError('浏览器尚未就绪，请稍后重试。')
      return
    }
    setError('')
    setLoading(true)
    void view.loadURL(target).catch(reason => {
      setLoading(false)
      setError(`网页加载失败：${reason instanceof Error ? reason.message : String(reason)}`)
    })
  }

  return (
    <section className={styles.browser} aria-label="网页浏览器">
      <div className={styles.browserControls}>
        <Action icon="arrowLeft" label="后退" disabled={!navigation.canGoBack} className={styles.browserControl} onClick={() => viewRef.current?.goBack()} />
        <Action icon="arrow" label="前进" disabled={!navigation.canGoForward} className={styles.browserControl} onClick={() => viewRef.current?.goForward()} />
        <Action icon="refresh" label="重新加载" className={styles.browserControl} onClick={() => viewRef.current?.reload()} />
        <form className={styles.browserAddressForm} onSubmit={handleNavigate}>
          <AppIcon name="globe" size={15} />
          <FormInput
            aria-label="预览地址"
            className={styles.browserAddress}
            type="text"
            autoFocus={initialUrl === 'about:blank'}
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
            placeholder="输入网址或本地文件路径"
            value={address}
            onChange={event => { setAddress(event.target.value); setError('') }}
          />
          {loading && <span className={styles.browserSpinner} aria-label="正在加载" />}
        </form>
      </div>
      <div className={styles.browserSurface}>
        <div ref={hostRef} className={styles.browserPage} />
        {error && <p role="alert" className={styles.browserError}>{error}</p>}
      </div>
    </section>
  )
}

export function DocumentBody({ content, ext }: { content: string; ext: string }) {
  if (content.length > 250000 && ext) return <><small>大文件仅展示源码</small><pre className={styles.code}>{content}</pre></>
  if (ext === '.md') return <article className={`markdown-body ${styles.markdown}`}>
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
      img: ({ alt }) => <span>{alt}</span>,
      a: ({ children }) => <span>{children}</span>,
      table: ({ children }) => <div className={styles.tableScroll}><table>{children}</table></div>,
    }}>{content}</ReactMarkdown>
  </article>
  if (ext === '.json') {
    try { return <pre className={styles.code}>{JSON.stringify(JSON.parse(content), null, 2)}</pre> }
    catch { return <><small role="status">JSON 格式无效，显示源码</small><pre className={styles.code}>{content}</pre></> }
  }
  if (ext === '.csv' && content) {
    const rows = csvRows(content)
    if (rows) return <div className={styles.sheet} tabIndex={0}><table><tbody>{rows.map((row, i) =>
      <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>
    return <><small role="status">表格格式不完整或超出预览范围，显示源码</small><pre className={styles.code}>{content}</pre></>
  }
  return <pre className={styles.code}>{content}</pre>
}

function csvRows(content: string) {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false, cells = 0
  const text = content.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && (ch === ',' || ch === '\n' || ch === undefined)) {
      if (++cells > 10000) return
      row.push(cell); cell = ''
      if (ch !== ',') { rows.push(row); row = [] }
    } else cell += ch
  }
  return quoted ? undefined : rows
}

function ProjectFiles({ project, initial }: { project: Project; initial: string }) {
  const [path, setPath] = useState(initial)
  const [folder, setFolder] = useState(initial.split('/').slice(0, -1).join('/'))
  const [entries, setEntries] = useState<ProjectEntry[]>([])
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (path) return
    let live = true
    setError(''); setEntries([]); setLoading(true)
    window.electronAPI.projects.directory(project.id, folder)
      .then(items => { if (live) setEntries(items) })
      .catch(e => { if (live) setError(e.message) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [project.id, folder, path, revision])
  if (path) return <FilePreview key={path} path={path} project={project} back={() => setPath('')} />
  return <>
    <div className={styles.row}>
      <Action icon="arrowLeft" label="返回上级" disabled={!folder} onClick={() => setFolder(folder.split('/').slice(0,-1).join('/'))} />
      <Action icon="refresh" label="重新加载" onClick={() => refresh(n => n + 1)} />
      <span className={styles.muted}>{folder || project.name}</span>
    </div>
    {error && <OperationError error={error} retry={() => refresh(n => n + 1)} />}
    {loading && <p role="status">正在读取目录…</p>}
    {!loading && !error && !entries.length && <p className={styles.muted}>此目录为空</p>}
    <div>{entries.map(item => <button key={item.path} className={styles.file} onClick={() => item.directory ? setFolder(item.path) : setPath(item.path)}>
      <AppIcon name={item.directory ? 'folder' : 'document'} size={16} />{item.name}
    </button>)}</div>
  </>
}

function SourceView({ content, ext }: { content: string; ext: string }) {
  const languages: Record<string, string> = {
    '.html': 'markup', '.htm': 'markup', '.svg': 'markup', '.xml': 'markup', '.md': 'markdown',
    '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.ts': 'typescript', '.py': 'python',
    '.sh': 'bash', '.rs': 'rust', '.vue': 'markup',
  }
  const theme = () => document.documentElement.dataset.theme === 'dark'
  const [dark, setDark] = useState(theme)
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(theme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])
  if (content.length > 100000) return <pre className={styles.code}>{content}</pre>
  return <SyntaxHighlighter language={languages[ext] || ext.slice(1)} style={dark ? oneDark : oneLight}
    customStyle={{ margin: 0, flex: 1, fontSize: 13, userSelect: 'text' }}>{content}</SyntaxHighlighter>
}

export function FilePreview({ path, project, back, request, version: liveVersion, history, loadEarlier, maximized, onMaximize }: {
  path: string; project?: Project; back?: () => void
  request?: PreviewTarget & { requestId: number }; version?: CodeChange
  history?: CodeChange[]; loadEarlier?: () => void
  maximized?: boolean; onMaximize?: () => void
}) {
  const fullPath = project ? project.root + '/' + path : path
  const unsupported = !project && !previewKindOf(path)
  const [snapshot, setSnapshot] = useState('')
  const historical = history?.find(change => change.id === snapshot)
  const version = historical ? undefined : liveVersion
  const [source, setSource] = useState(!!request?.source)
  useEffect(() => {
    if (!request) return
    setSnapshot('')
    setSource(!!request.source)
  }, [request?.requestId])
  useEffect(() => {
    const changed = (event: Event) => {
      if ((event as CustomEvent<string[]>).detail.some(file => pathKey(file) === pathKey(fullPath))) refresh(n => n + 1)
    }
    window.addEventListener('sage-files-changed', changed)
    return () => window.removeEventListener('sage-files-changed', changed)
  }, [fullPath])
  const [actionError, setActionError] = useState('')
  const [data, setData] = useState<FilePreviewData | null>(null)
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true
    setData(null); setError(''); setActionError('')
    if (unsupported) return
    const load = async (): Promise<FilePreviewData> => {
      if (historical) return window.electronAPI.changes.preview(historical.id)
      if (!project) return window.electronAPI.files.preview(path)
      const kind = previewKindOf(path)
      if (kind === 'image' || kind === 'pdf') return window.electronAPI.projects.preview(project.id, path)
      const { content } = await window.electronAPI.projects.read(project.id, path)
      return { name: path, kind: kind === 'html' ? 'html' : 'text', content }
    }
    void load().then(value => {
      if (!live) return
      if (value.kind === 'html' && !value.content?.trim()) setError('页面内容为空，请在文件写入后重试。')
      else setData(value)
    }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [path, project?.id, revision, version, historical?.id])
  const ext = fileExtension(path)
  const toggle = previewKindOf(path) === 'html' || ['.md', '.json', '.csv'].includes(ext)
  const open = async (reveal: boolean) => {
    try {
      const api = window.electronAPI
      setActionError(await (reveal ? api.revealInFolder(fullPath) : api.openPath(fullPath)) || '')
    } catch (e) { setActionError((e as Error).message) }
  }
  return <>
    {!project ? <div className={styles.previewTools}>
      {toggle && <>
        <Action label="查看预览" aria-pressed={!source} onClick={() => setSource(false)}>预览</Action>
        <Action label="查看源码" aria-pressed={source} onClick={() => setSource(true)}>源码</Action>
      </>}
      {(!!history?.length || loadEarlier) && <FormSelect className={styles.version} ariaLabel="成果版本" size="compact"
        value={historical?.id ?? 'live'} onChange={id => id === 'older' ? loadEarlier?.() : setSnapshot(id)}
        options={[
          { value: 'live', label: '当前文件' },
          ...(history ?? []).map((item, index) => ({ value: item.id, label: '第 ' + (index + 1) + ' 版' })).reverse(),
          ...(loadEarlier ? [{ value: 'older', label: '加载更早版本' }] : []),
        ]} />}
      <span />
      <Action icon="refresh" label="重新加载" onClick={() => refresh(n => n + 1)} />
      {onMaximize && <Action icon="scan" label={maximized ? '退出最大化' : '最大化预览'} aria-pressed={maximized} onClick={onMaximize} />}
      {!historical && <FileMenu path={fullPath} onError={setActionError} />}
    </div> : <div className={styles.row}>
      {back && <Action icon="arrowLeft" label="返回上级" onClick={back} />}
      <Action icon="refresh" label="重新加载" onClick={() => refresh(n => n + 1)} />
      <Action icon="folder" label="在资源管理器中显示" onClick={() => void open(true)} />
      {data && toggle && <Action label={source ? '查看预览' : '查看源码'} onClick={() => setSource(!source)} />}
      {data && (data.kind === 'pdf' || data.kind === 'image') && <Action label="系统打开" onClick={() => void open(false)} />}
      <span className={styles.muted} title={path}>{data?.name ?? path}</span>
    </div>}
    {historical && <div className={styles.historyNotice} role="status">正在查看只读快照
      <button type="button" onClick={() => setSnapshot('')}>返回当前文件</button>
    </div>}
    {error && <OperationError error={error} retry={() => refresh(n => n + 1)} />}
    {actionError && <OperationError error={actionError} />}
    {unsupported && <div className={styles.muted}>
      <strong>{path.split(/[\\/]/).pop()}</strong>
      <p>{path}</p>
      <p>此格式暂不支持预览。可通过更多操作在文件夹中显示或在外部打开。</p>
    </div>}
    {!unsupported && !error && !data && <p className={styles.muted} role="status">正在加载预览…</p>}
    {data?.kind === 'html' && !source && (project && ext !== '.svg'
      ? <PreviewBrowser initialUrl={fileUrl(fullPath)} name={data.name} />
      : <iframe className={styles.artifact} sandbox="allow-scripts" referrerPolicy="no-referrer"
          title={data.name} srcDoc={previewDocument(data.content ?? '', true)} />)}
    {data?.kind === 'image' && <img className={styles.image} src={data.dataUrl} alt={data.name} onError={() => setActionError('图片解码失败，请检查文件或使用系统打开。')} />}
    {data?.kind === 'pdf' && <iframe className={styles.pdf} title={data.name} src={data.dataUrl} />}
    {data && (data.kind === 'text' || source) && (source || !toggle
      ? <SourceView content={data.content ?? ''} ext={ext} />
      : <DocumentBody content={data.content ?? ''} ext={ext} />)}
  </>
}

type TabContent =
  | { kind: 'home' | 'changes' }
  | { kind: 'files' | 'preview'; path: string }
  | { kind: 'interactive'; surface: Surface }
  | { kind: 'web'; url: string; title?: string }

const tabInfo = {
  interactive: ['交互视图', 'activity'],
  home: ['新标签页', 'plus'],
  changes: ['文件变更', 'code'],
  files: ['项目文件', 'folder'],
  preview: ['文件预览', 'document'],
  web: ['网页', 'globe'],
} as const

type WorkspaceTab = TabContent & { id: number }
type WorkspaceState = { tabs: WorkspaceTab[]; active: number; next: number }
type TabAction =
  | { type: 'open'; content: TabContent }
  | { type: 'select'; id: number }
  | { type: 'close'; id: number }
  | { type: 'title'; id: number; title: string }

function updateTabs(state: WorkspaceState, action: TabAction): WorkspaceState {
  const { tabs, active, next } = state
  if (action.type === 'title') {
    return { ...state, tabs: tabs.map(tab => tab.id === action.id && tab.kind === 'web' ? { ...tab, title: action.title } : tab) }
  }
  if (action.type === 'select') return { ...state, active: action.id }
  if (action.type === 'close') {
    const index = tabs.findIndex(tab => tab.id === action.id)
    const remaining = tabs.filter(tab => tab.id !== action.id)
    if (!remaining.length) return { tabs: [{ kind: 'home', id: next }], active: next, next: next + 1 }
    return { ...state, tabs: remaining, active: active === action.id ? (remaining[index] ?? remaining[index - 1]).id : active }
  }
  const content = action.content
  const existing = tabs.find(tab =>
    (content.kind === 'interactive' && tab.kind === 'interactive' && content.surface.messageId === tab.surface.messageId &&
      content.surface.key === tab.surface.key && content.surface.code === tab.surface.code) ||
    (content.kind === 'changes' && tab.kind === 'changes') ||
    ('path' in content && tab.kind === content.kind && pathKey(tab.path) === pathKey(content.path)))
  if (existing) return { ...state, active: existing.id }
  const replace = content.kind !== 'home' && tabs.some(tab => tab.id === active && tab.kind === 'home')
  const item = { ...content, id: next }
  return {
    tabs: replace ? tabs.map(tab => tab.id === active ? item : tab) : [...tabs, item],
    active: next, next: next + 1,
  }
}

function StartPage({ project, open }: { project: Project | null; open: (content: TabContent) => void }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  function submit(event: React.FormEvent) {
    event.preventDefault()
    const input = value.trim()
    if (!input) return
    try {
      const url = input.startsWith('/') ? fileUrl(input) : resolveAddress(input)
      if (url.startsWith('file:')) open({ kind: 'preview', path: displayAddress(url) })
      else open({ kind: 'web', url })
    } catch {
      setError('请输入有效的网址或本地文件完整路径。')
    }
  }
  const shortcuts: TabContent[] = [{ kind: 'web', url: 'about:blank' }]
  if (project) shortcuts.push({ kind: 'files', path: '' })
  shortcuts.push({ kind: 'changes' })
  return <div className={styles.start}>
    <form onSubmit={submit}>
      <AppIcon name="search" size={17} />
      <FormInput aria-label="打开地址" placeholder="输入网址或本地文件路径" value={value}
        onChange={event => { setValue(event.target.value); setError('') }} />
      {value.trim() && <button aria-label="打开地址或文件"><AppIcon name="arrow" size={16} /></button>}
    </form>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <h3>打开</h3>
    <div className={styles.shortcuts}>
      {shortcuts.map(item => <button key={item.kind} onClick={() => open(item)}>
        <AppIcon name={tabInfo[item.kind][1]} size={18} />
        {tabInfo[item.kind][0]}
      </button>)}
    </div>
  </div>
}

export default function Workbench({ project, messages, busy, onClose, preview, earlier, uiRequest }: {
  project: Project | null; messages: Message[]; busy: boolean; onClose: () => void
  uiRequest?: UIRequest | null
  earlier?: () => Promise<CodeChange[]>
  preview?: (PreviewTarget & { requestId: number }) | null
}) {
  const changes = useMemo(() => messages.filter(m => !m.isStreaming && m.fileChanges?.length).reverse(), [messages])
  const [past, setPast] = useState<CodeChange[]>()
  const [loadingPast, setLoadingPast] = useState(false)
  const [pastError, setPastError] = useState('')
  const loadEarlier = async () => {
    if (!earlier || loadingPast) return
    setLoadingPast(true)
    setPastError('')
    try { setPast(await earlier()) }
    catch { setPastError('无法加载更早的成果版本。') }
    finally { setLoadingPast(false) }
  }
  const history = useMemo(() => {
    const byPath = new Map<string, CodeChange[]>()
    const seen = new Set<string>()
    for (const change of [...(past ?? []), ...changes.slice().reverse().flatMap(m => m.fileChanges!)]) {
      const key = pathKey(change.filePath)
      if (seen.has(change.id) || change.operation === 'deleted' || !['html', 'text'].includes(previewKindOf(key) ?? '')) continue
      seen.add(change.id)
      if (!byPath.has(key)) byPath.set(key, [])
      byPath.get(key)!.push(change)
    }
    return byPath
  }, [past, changes])
  // A turn may update the same change ID multiple times before the response finishes.
  const versions = useMemo(() => {
    const latest = new Map<string, CodeChange>()
    for (const message of messages) {
      for (const change of message.fileChanges ?? []) latest.set(pathKey(change.filePath), change)
    }
    return latest
  }, [messages])
  const [{ tabs, active }, dispatch] = useReducer(updateTabs, {
    tabs: [{ kind: 'home', id: 0 }], active: 0, next: 1,
  })
  const [maximized, setMaximized] = useState(false)
  const current = tabs.find(tab => tab.id === active)
  useEffect(() => {
    if (current?.kind !== 'preview' && current?.kind !== 'interactive') { setMaximized(false); return }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open], [role=menu], [role=listbox]')) return
      if (!maximized && (event.target as HTMLElement)?.closest?.('textarea, input, [contenteditable=true]')) return
      if (maximized) setMaximized(false)
      else if (tabs.length === 1) onClose()
      else {
        dispatch({ type: 'close', id: active })
        requestAnimationFrame(() => strip.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus())
      }
    }
    const frameEscape = (event: MessageEvent) => {
      const frame = strip.current?.closest('aside')?.querySelector<HTMLIFrameElement>('[role=tabpanel]:not([hidden]) iframe[sandbox]')
      if (event.data === 'sage-preview-escape' && frame && event.source === frame.contentWindow && document.activeElement === frame) {
        escape(new KeyboardEvent('keydown', { key: 'Escape' }))
      }
    }
    window.addEventListener('message', frameEscape)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('message', frameEscape)
      window.removeEventListener('keydown', escape)
    }
  }, [current, active, maximized, tabs.length, onClose])
  const strip = useRef<HTMLDivElement>(null)
  const tabId = useId()
  const open = (content: TabContent) => dispatch({ type: 'open', content })
  useEffect(() => {
    if (uiRequest && 'url' in uiRequest) dispatch({ type: 'open', content: { kind: 'web', url: uiRequest.url } })
    else if (uiRequest) dispatch({ type: 'open', content: { kind: 'interactive', surface: uiRequest.surface } })
    else if (preview) dispatch({ type: 'open', content: { kind: 'preview', path: preview.filePath } })
    else return
    const frame = requestAnimationFrame(() => strip.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [preview?.requestId, preview?.filePath, uiRequest])
  useEffect(() => {
    strip.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  return <aside className={styles.panel} data-maximized={maximized} aria-label="对话工作区">
    <PanelResize side="right" label="调整工作区宽度" min={320} max={1000} initial={720} />
    <header className={styles.browserTabs}>
      <div ref={strip} className={styles.strip} role="tablist" aria-label="工作区标签页"
        onWheel={event => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY }}>
        {tabs.map((tab, index) => {
          const [label, icon] = tabInfo[tab.kind]
          const title = 'path' in tab && tab.path ? tab.path.split(/[\\/]/).pop() || label
            : tab.kind === 'interactive' ? tab.surface.title : tab.kind === 'web' ? tab.title || new URL(tab.url).host || label : label
          return <div key={tab.id} className={styles.browserTab} data-active={tab.id === active}>
            <button role="tab" id={tabId + '-tab-' + tab.id} aria-controls={tabId + '-panel-' + tab.id} aria-selected={tab.id === active} tabIndex={tab.id === active ? 0 : -1}
              title={'path' in tab && tab.path || title} className={styles.browserTabSelect}
              onClick={() => dispatch({ type: 'select', id: tab.id })}
              onKeyDown={event => {
                let target: number
                switch (event.key) {
                  case 'ArrowLeft': target = (index - 1 + tabs.length) % tabs.length; break
                  case 'ArrowRight': target = (index + 1) % tabs.length; break
                  case 'Home': target = 0; break
                  case 'End': target = tabs.length - 1; break
                  default: return
                }
                event.preventDefault()
                dispatch({ type: 'select', id: tabs[target].id })
                strip.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[target].focus()
              }}>
              <AppIcon name={icon} size={15} /><span>{title}</span>
            </button>
            <button className={styles.browserTabClose} aria-label={'关闭标签页 ' + title}
              onClick={() => {
                if (tabs.length === 1 && (tab.kind === 'preview' || tab.kind === 'interactive')) return onClose()
                dispatch({ type: 'close', id: tab.id })
                requestAnimationFrame(() => strip.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus())
              }}><AppIcon name="close" size={13} /></button>
          </div>
        })}
      </div>
      <Action icon="plus" label="新建标签页" className={styles.browserNewTab} onClick={() => open({ kind: 'home' })} />
      <Action icon="sidebar" label="收起工作区" className={styles.workspaceToggle} aria-expanded={true} data-close-workbench onClick={onClose} />
    </header>
    {loadingPast && <span role="status" className={styles.muted}>正在加载更早版本…</span>}
    {pastError && <OperationError error={pastError} retry={loadEarlier} />}
    {tabs.map(tab => <div key={tab.id} role="tabpanel" id={tabId + '-panel-' + tab.id} aria-labelledby={tabId + '-tab-' + tab.id} hidden={tab.id !== active} className={styles.body}>
      {tab.kind === 'home' && <StartPage project={project} open={open} />}
      {tab.kind === 'files' && project && <ProjectFiles project={project} initial={tab.path} />}
      {tab.kind === 'preview' && <FileArtifactView path={tab.path} close={onClose}>{path => <FilePreview path={path}
        request={preview && pathKey(preview.filePath) === pathKey(tab.path) ? preview : undefined}
        version={versions.get(pathKey(tab.path))} history={history.get(pathKey(tab.path))}
        loadEarlier={!past && earlier && ['html', 'text'].includes(previewKindOf(tab.path) ?? '') ? loadEarlier : undefined}
        maximized={maximized} onMaximize={() => setMaximized(value => !value)} />}</FileArtifactView>}
      {tab.kind === 'interactive' && tab.id === active && <>
        <div className={styles.row}>
          <Action icon="scan" label={maximized ? '退出最大化' : '最大化预览'} aria-pressed={maximized} onClick={() => setMaximized(value => !value)} />
          <span className={styles.muted}>交互视图</span>
        </div>
        <UIMessage.Provider value={messages.find(m => m.id === tab.surface.messageId) ?? null}>
          <OpenUISurface panel={tab.surface} code={tab.surface.code} />
        </UIMessage.Provider>
      </>}
      {tab.kind === 'web' && <PreviewBrowser initialUrl={tab.url} name="网页"
        onTitle={title => dispatch({ type: 'title', id: tab.id, title })} />}
      {tab.kind === 'changes' && <div>
        {!changes.length && <p className={styles.muted}>本次对话还没有文件变更。</p>}
        {changes.map(m => <section key={m.id}>
          <CodeChangesCard changes={m.fileChanges!} disabled={busy} />
          {project && m.fileChanges!.map(change => <Action key={change.id} label="查看当前文件" icon="document"
            onClick={() => open({ kind: 'files', path: change.relativePath.replaceAll('\\', '/') })}>
            {change.relativePath}
          </Action>)}
        </section>)}
      </div>}
    </div>)}
  </aside>
}
