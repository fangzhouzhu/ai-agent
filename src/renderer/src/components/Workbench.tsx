import { FormInput } from './FormField'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FilePreview as FilePreviewData, Project, ProjectEntry } from '../../../preload'
import type { Message } from '../types/conversation'
import AppIcon, { type IconName } from './AppIcon'
import CustomSelect from './CustomSelect'
import PanelResize from './PanelResize'
import CodeChangesCard from './CodeChangesCard'
import styles from './Workbench.module.css'

export function Action({ icon, label, children, className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; label: string }) {
  return <button type="button" aria-label={label} title={label} className={styles.action + ' ' + className} {...props}>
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

type BrowserTabState = { id: number; initialUrl: string; url: string; title: string }

function BrowserPage({ tab, active, onReady, onNavigation, onTitle, onLoading, onFailure }: {
  tab: BrowserTabState
  active: boolean
  onReady: (id: number, view: Electron.WebviewTag | null) => void
  onNavigation: (id: number, url: string) => void
  onTitle: (id: number, title: string) => void
  onLoading: (id: number, loading: boolean) => void
  onFailure: (id: number, message: string) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = document.createElement('webview')
    view.className = styles.browserGuest
    view.setAttribute('webpreferences', 'nodeIntegration=no,contextIsolation=yes,sandbox=yes,webSecurity=yes')
    view.setAttribute('partition', 'persist:workbench-preview')
    view.setAttribute('title', tab.title)
    const onNavigate = (event: Electron.DidNavigateEvent) => onNavigation(tab.id, event.url)
    const onNavigateInPage = (event: Electron.DidNavigateInPageEvent) => {
      if (event.isMainFrame) onNavigation(tab.id, event.url)
    }
    const onPageTitle = (event: Electron.PageTitleUpdatedEvent) => onTitle(tab.id, event.title)
    const onStartLoading = () => onLoading(tab.id, true)
    const onStopLoading = () => onLoading(tab.id, false)
    const onDomReady = () => onReady(tab.id, view)
    const onFailLoad = (event: Electron.DidFailLoadEvent) => {
      if (event.isMainFrame && event.errorCode !== -3) onFailure(tab.id, event.errorDescription)
    }
    view.addEventListener('did-navigate', onNavigate)
    view.addEventListener('did-navigate-in-page', onNavigateInPage)
    view.addEventListener('page-title-updated', onPageTitle)
    view.addEventListener('did-start-loading', onStartLoading)
    view.addEventListener('did-stop-loading', onStopLoading)
    view.addEventListener('dom-ready', onDomReady)
    view.addEventListener('did-fail-load', onFailLoad)
    host.appendChild(view)
    view.setAttribute('src', tab.initialUrl)
    return () => {
      view.removeEventListener('did-navigate', onNavigate)
      view.removeEventListener('did-navigate-in-page', onNavigateInPage)
      view.removeEventListener('page-title-updated', onPageTitle)
      view.removeEventListener('did-start-loading', onStartLoading)
      view.removeEventListener('did-stop-loading', onStopLoading)
      view.removeEventListener('dom-ready', onDomReady)
      view.removeEventListener('did-fail-load', onFailLoad)
      view.remove()
      onReady(tab.id, null)
    }
  }, [onFailure, onLoading, onNavigation, onReady, onTitle, tab.id, tab.initialUrl])

  return <div ref={hostRef} className={styles.browserPage} data-active={active} />
}

function PreviewBrowser({ initialUrl, name, onClose }: { initialUrl: string; name: string; onClose?: () => void }) {
  const firstTab: BrowserTabState = { id: 1, initialUrl, url: initialUrl, title: name }
  const [tabs, setTabs] = useState<BrowserTabState[]>([firstTab])
  const [activeId, setActiveId] = useState(1)
  const [address, setAddress] = useState(() => displayAddress(initialUrl))
  const [navigation, setNavigation] = useState({ canGoBack: false, canGoForward: false })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const viewsRef = useRef(new Map<number, Electron.WebviewTag>())
  const activeIdRef = useRef(activeId)
  const nextIdRef = useRef(2)
  activeIdRef.current = activeId
  const activeTab = tabs.find(tab => tab.id === activeId) ?? tabs[0]

  const syncNavigation = useCallback((id: number, url: string) => {
    setTabs(current => current.map(tab => tab.id === id ? { ...tab, url } : tab))
    if (activeIdRef.current === id) {
      setAddress(displayAddress(url))
      const readyView = viewsRef.current.get(id)
      setNavigation({
        canGoBack: readyView ? readyView.canGoBack() : false,
        canGoForward: readyView ? readyView.canGoForward() : false,
      })
    }
  }, [])
  const handleReady = useCallback((id: number, view: Electron.WebviewTag | null) => {
    if (!view) {
      viewsRef.current.delete(id)
      return
    }
    viewsRef.current.set(id, view)
    if (activeIdRef.current === id) {
      setNavigation({ canGoBack: view.canGoBack(), canGoForward: view.canGoForward() })
    }
  }, [])
  const handleTitle = useCallback((id: number, title: string) => {
    if (title) setTabs(current => current.map(tab => tab.id === id ? { ...tab, title } : tab))
  }, [])
  const handleLoading = useCallback((id: number, isLoading: boolean) => {
    if (activeIdRef.current === id) setLoading(isLoading)
  }, [])
  const handleFailure = useCallback((id: number, message: string) => {
    if (activeIdRef.current === id) setError(`网页加载失败：${message}`)
  }, [])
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
    const view = viewsRef.current.get(activeId)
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

  const handleActivateTab = (tab: BrowserTabState) => {
    setActiveId(tab.id)
    setAddress(displayAddress(tab.url))
    setNavigation({
      canGoBack: viewsRef.current.get(tab.id)?.canGoBack() ?? false,
      canGoForward: viewsRef.current.get(tab.id)?.canGoForward() ?? false,
    })
    setError('')
  }
  const handleNewTab = () => {
    const id = nextIdRef.current++
    const tab = { id, initialUrl: 'about:blank', url: 'about:blank', title: '新建标签页' }
    setTabs(current => [...current, tab])
    setActiveId(id)
    setAddress('')
    setNavigation({ canGoBack: false, canGoForward: false })
    setError('')
  }
  const handleCloseTab = (tab: BrowserTabState) => {
    if (tabs.length === 1) {
      const view = viewsRef.current.get(tab.id)
      if (view) void view.loadURL(initialUrl).catch(reason => setError(String(reason)))
      setTabs([{ ...tab, initialUrl, url: initialUrl, title: name }])
      setAddress(displayAddress(initialUrl))
      setError('')
      return
    }
    const index = tabs.findIndex(item => item.id === tab.id)
    const nextTab = tabs[index - 1] ?? tabs[index + 1]
    setTabs(current => current.filter(item => item.id !== tab.id))
    if (activeId === tab.id && nextTab) handleActivateTab(nextTab)
  }

  return <>
    <section className={styles.browser} aria-label="网页浏览器">
      <div className={styles.browserTabs} role="tablist" aria-label="浏览器标签页">
        {tabs.map(tab => <div key={tab.id} className={styles.browserTab} data-active={tab.id === activeId}>
          <button type="button" role="tab" aria-selected={tab.id === activeId} className={styles.browserTabSelect} onClick={() => handleActivateTab(tab)}>
            <AppIcon name="globe" size={15} />
            <span>{tab.title}</span>
          </button>
          <button type="button" className={styles.browserTabClose} aria-label="关闭标签页" onClick={() => handleCloseTab(tab)}>
            <AppIcon name="close" size={13} />
          </button>
        </div>)}
        <Action icon="plus" label="新建标签页" className={styles.browserNewTab} onClick={handleNewTab} />
        {onClose && <Action icon="sidebar" label="收起工作区" className={styles.browserClosePanel} onClick={onClose} />}
      </div>
      <div className={styles.browserControls}>
        <Action icon="arrowLeft" label="后退" disabled={!navigation.canGoBack} className={styles.browserControl} onClick={() => viewsRef.current.get(activeId)?.goBack()} />
        <Action icon="arrow" label="前进" disabled={!navigation.canGoForward} className={styles.browserControl} onClick={() => viewsRef.current.get(activeId)?.goForward()} />
        <Action icon="refresh" label="重新加载" className={styles.browserControl} onClick={() => viewsRef.current.get(activeId)?.reload()} />
        <form className={styles.browserAddressForm} onSubmit={handleNavigate}>
          <AppIcon name="globe" size={15} />
          <FormInput
            aria-label="预览地址"
            className={styles.browserAddress}
            type="text"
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
        {tabs.map(tab => <BrowserPage
          key={tab.id}
          tab={tab}
          active={tab.id === activeId}
          onReady={handleReady}
          onNavigation={syncNavigation}
          onTitle={handleTitle}
          onLoading={handleLoading}
          onFailure={handleFailure}
        />)}
        {error && <p role="alert" className={styles.browserError}>{error}</p>}
      </div>
    </section>
  </>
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

function FilePreview({ path, onClose }: { path: string; onClose: () => void }) {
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
      onClose={onClose}
    />}
    {data?.kind === 'image' && <img className={styles.image} src={data.dataUrl} alt={data.name} />}
    {data?.kind === 'text' && <pre className={styles.code}>{data.content}</pre>}
  </>
}

export default function Workbench({ project, messages, busy, onClose, preview }: {
  project: Project | null; messages: Message[]; busy: boolean; onClose: () => void
  preview?: { filePath: string; requestId: number } | null
}) {
  const changes = useMemo(() => messages.filter(m => !m.isStreaming && m.fileChanges?.length).reverse(), [messages])
  const [tab, setTab] = useState(changes.length ? 'changes' : project ? 'files' : 'changes')
  const [file, setFile] = useState('')
  const [previewPath, setPreviewPath] = useState('')
  useEffect(() => {
    if (preview) { setPreviewPath(preview.filePath); setTab('preview') }
  }, [preview])
  const options = [
    ...(project ? [{ value: 'files', label: '项目文件' }] : []),
    { value: 'changes', label: '文件变更' },
    ...(previewPath ? [{ value: 'preview', label: '文件预览' }] : []),
  ]
  const browserPreview = tab === 'preview' && Boolean(previewPath)
  return <aside className={styles.panel} aria-label="对话工作区">
    <PanelResize side="right" label="调整工作区宽度" min={320} max={1000} initial={720} />
    <div className={styles.panelScroll + (browserPreview ? ` ${styles.panelBrowser}` : '')}>
    {!browserPreview && <header className={styles.toolbar}>
      {options.length > 1 ? <CustomSelect ariaLabel="工作区内容" value={tab} onChange={value => { setFile(''); setTab(value) }} options={options} /> : <strong>文件变更</strong>}
      <Action icon="sidebar" label="收起工作区" className={styles.workspaceToggle} aria-expanded={true} onClick={onClose} />
    </header>}
    <div className={styles.body + (browserPreview ? ` ${styles.bodyBrowser}` : '')}>
      {tab === 'files' && project && <ProjectFiles key={project.root} project={project} initial={file} />}
      {tab === 'preview' && previewPath && <FilePreview path={previewPath} onClose={onClose} />}
      {tab === 'changes' && <div>
        {!changes.length && <p className={styles.muted}>本次对话还没有文件变更。</p>}
        {changes.map(m => <section key={m.id}>
          <CodeChangesCard changes={m.fileChanges!} disabled={busy} />
          {project && m.fileChanges!.map(change => <Action key={change.id} label="查看当前文件" icon="document" onClick={() => {
            setFile(change.relativePath.replaceAll('\\', '/')); setTab('files')
          }}>{change.relativePath}</Action>)}
        </section>)}
      </div>}
    </div>
    </div>
  </aside>
}
