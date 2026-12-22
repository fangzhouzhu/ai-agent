import { FormInput } from './FormField'
import React, { useReducer, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FilePreview as FilePreviewData, Project, ProjectEntry } from '../../../preload'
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

function ProjectFiles({ project, initial }: { project: Project; initial: string }) {
  const [path, setPath] = useState(initial)
  const [folder, setFolder] = useState(initial.split('/').slice(0, -1).join('/'))
  const [entries, setEntries] = useState<ProjectEntry[]>([])
  const [content, setContent] = useState<string>()
  const [error, setError] = useState('')
  const [preview, setPreview] = useState(true)
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true
    setError(''); setEntries([]); setContent(undefined)
    const api = window.electronAPI.projects
    const load = path ? api.read(project.id, path).then(file => { if (live) setContent(file.content) })
      : api.directory(project.id, folder).then(items => { if (live) setEntries(items) })
    void load.catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [project.id, folder, path, revision])
  const html = /\.html?$/i.test(path)
  return <>
    <div className={styles.row}>
      <Action icon="arrowLeft" label="返回上级" disabled={!path && !folder} onClick={() => path ? setPath('') : setFolder(folder.split('/').slice(0,-1).join('/'))} />
      <Action icon="refresh" label="重新加载" onClick={() => refresh(n => n + 1)} />
      {html && <Action label={preview ? '查看源码' : '网页预览'} onClick={() => setPreview(!preview)} />}
      <span className={styles.muted}>{path || folder || project.name}</span>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {!path && <div>{entries.map(item => <button key={item.path} className={styles.file} onClick={() => item.directory ? setFolder(item.path) : setPath(item.path)}>
      <AppIcon name={item.directory ? 'folder' : 'document'} size={16} />{item.name}
    </button>)}</div>}
    {content !== undefined && (html && preview ? <PreviewBrowser
      initialUrl={fileUrl(`${project.root}/${path}`)}
      name={path}
    /> : <pre className={styles.code}>{content}</pre>)}
  </>
}

function FilePreview({ path }: { path: string }) {
  const [data, setData] = useState<FilePreviewData | null>(null)
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true
    setData(null); setError('')
    window.electronAPI.files.preview(path).then(value => { if (live) setData(value) }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [path, revision])
  return <>
    {data?.kind !== 'html' && <div className={styles.row}>
      <Action icon="refresh" label="重新加载" onClick={() => refresh(n => n + 1)} />
      <Action icon="folder" label="在资源管理器中显示" onClick={() => void window.electronAPI.revealInFolder(path)} />
      <span className={styles.muted} title={path}>{data?.name ?? path}</span>
    </div>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {!error && !data && <p className={styles.muted} role="status">正在加载预览…</p>}
    {data?.kind === 'html' && <PreviewBrowser
      initialUrl={fileUrl(path)}
      name={data.name}
    />}
    {data?.kind === 'image' && <img className={styles.image} src={data.dataUrl} alt={data.name} />}
    {data?.kind === 'text' && <pre className={styles.code}>{data.content}</pre>}
  </>
}

type TabContent =
  | { kind: 'home' | 'changes' }
  | { kind: 'files' | 'preview'; path: string }
  | { kind: 'web'; url: string; title?: string }

const tabInfo = {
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
    (content.kind === 'changes' && tab.kind === 'changes') ||
    ('path' in content && tab.kind === content.kind && tab.path === content.path))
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

export default function Workbench({ project, messages, busy, onClose, preview }: {
  project: Project | null; messages: Message[]; busy: boolean; onClose: () => void
  preview?: { filePath: string; requestId: number } | null
}) {
  const changes = useMemo(() => messages.filter(m => !m.isStreaming && m.fileChanges?.length).reverse(), [messages])
  const [{ tabs, active }, dispatch] = useReducer(updateTabs, {
    tabs: [{ kind: 'home', id: 0 }], active: 0, next: 1,
  })
  const strip = useRef<HTMLDivElement>(null)
  const tabId = useId()
  const open = (content: TabContent) => dispatch({ type: 'open', content })
  useEffect(() => {
    if (preview) dispatch({ type: 'open', content: { kind: 'preview', path: preview.filePath } })
  }, [preview?.requestId, preview?.filePath])
  useEffect(() => {
    strip.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  return <aside className={styles.panel} aria-label="对话工作区">
    <PanelResize side="right" label="调整工作区宽度" min={320} max={1000} initial={720} />
    <header className={styles.browserTabs}>
      <div ref={strip} className={styles.strip} role="tablist" aria-label="工作区标签页"
        onWheel={event => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY }}>
        {tabs.map((tab, index) => {
          const [label, icon] = tabInfo[tab.kind]
          const title = 'path' in tab && tab.path ? tab.path.split(/[\\/]/).pop() || label
            : tab.kind === 'web' ? tab.title || new URL(tab.url).host || label : label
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
                dispatch({ type: 'close', id: tab.id })
                requestAnimationFrame(() => strip.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus())
              }}><AppIcon name="close" size={13} /></button>
          </div>
        })}
      </div>
      <Action icon="plus" label="新建标签页" className={styles.browserNewTab} onClick={() => open({ kind: 'home' })} />
      <Action icon="sidebar" label="收起工作区" className={styles.workspaceToggle} aria-expanded={true} data-close-workbench onClick={onClose} />
    </header>
    {tabs.map(tab => <div key={tab.id} role="tabpanel" id={tabId + '-panel-' + tab.id} aria-labelledby={tabId + '-tab-' + tab.id} hidden={tab.id !== active} className={styles.body}>
      {tab.kind === 'home' && <StartPage project={project} open={open} />}
      {tab.kind === 'files' && project && <ProjectFiles project={project} initial={tab.path} />}
      {tab.kind === 'preview' && <FilePreview path={tab.path} />}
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
