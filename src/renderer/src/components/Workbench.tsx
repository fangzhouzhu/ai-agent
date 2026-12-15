import React, { useEffect, useMemo, useState } from 'react'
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

function pageWithBase(content: string, baseUrl: string) {
  const template = document.createElement('template')
  template.innerHTML = content
  const base = template.content.querySelector('base')
  if (base) {
    if (!base.hasAttribute('href')) base.setAttribute('href', baseUrl)
  } else {
    const element = document.createElement('base')
    element.href = baseUrl
    template.content.prepend(element)
  }
  return template.innerHTML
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

function PreviewBrowser({ content, baseUrl, name }: { content: string; baseUrl: string; name: string }) {
  const [address, setAddress] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const page = useMemo(() => pageWithBase(content, baseUrl), [content, baseUrl])

  const handleNavigate = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = address.trim()
    if (!value) {
      setUrl('')
      setError('')
      return
    }
    try {
      const target = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
      if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new Error()
      setUrl(target.href)
      setAddress(target.href)
      setError('')
    } catch {
      setError('请输入有效的 HTTP 或 HTTPS 地址。')
    }
  }

  return <>
    <div className={styles.row}>
      {url && <Action icon="arrowLeft" label="返回文件预览" onClick={() => { setUrl(''); setAddress(''); setError('') }} />}
      <Action icon="refresh" label="重新加载" onClick={() => refresh(n => n + 1)} />
      <form className={styles.addressForm} onSubmit={handleNavigate}>
        <input
          aria-label="预览地址"
          className={styles.addressInput}
          type="text"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          placeholder={name}
          value={address}
          onChange={event => setAddress(event.target.value)}
        />
      </form>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <iframe
      key={`${url || 'local'}:${revision}`}
      title="网页预览"
      className={styles.frame}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      src={url || undefined}
      srcDoc={url ? undefined : page}
    />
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
      content={content}
      baseUrl={fileUrl(`${project.root}/${path}`)}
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
    <div className={styles.row}>
      <Action icon="refresh" label="重新加载" onClick={() => refresh(n => n + 1)} />
      <Action icon="folder" label="在资源管理器中显示" onClick={() => void window.electronAPI.revealInFolder(path)} />
      <span className={styles.muted} title={path}>{data?.name ?? path}</span>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {!error && !data && <p className={styles.muted} role="status">正在加载预览…</p>}
    {data?.kind === 'html' && data.content !== undefined && <PreviewBrowser
      content={data.content}
      baseUrl={fileUrl(path)}
      name={data.name}
    />}
    {data?.kind === 'image' && <img className={styles.image} src={data.dataUrl} alt={data.name} />}
    {data?.kind === 'text' && <pre className={styles.code}>{data.content}</pre>}
  </>
}

export default function Workbench({ project, messages, busy, onClose, preview }: {
  project: Project | null; messages: Message[]; busy: boolean; onClose: () => void
  preview?: { filePath: string; requestId: number } | null
}) {
  const changes = useMemo(() => messages.filter(m => m.fileChanges?.length).reverse(), [messages])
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
  return <aside className={styles.panel} aria-label="对话工作区">
    <PanelResize side="right" label="调整工作区宽度" min={320} max={680} initial={380} />
    <div className={styles.panelScroll}>
    <header className={styles.toolbar}>
      {options.length > 1 ? <CustomSelect ariaLabel="工作区内容" value={tab} onChange={value => { setFile(''); setTab(value) }} options={options} /> : <strong>文件变更</strong>}
      <Action icon="sidebar" label="收起工作区" className={styles.workspaceToggle} aria-expanded={true} onClick={onClose} />
    </header>
    <div className={styles.body}>
      {tab === 'files' && project && <ProjectFiles project={project} initial={file} />}
      {tab === 'preview' && previewPath && <FilePreview path={previewPath} />}
      {tab === 'changes' && <div>
        {!changes.length && <p className={styles.muted}>本次对话还没有文件变更。</p>}
        {changes.map(m => <section key={m.id}>
          <CodeChangesCard changes={m.fileChanges!} disabled={busy} onPreview={change => { setPreviewPath(change.filePath); setTab('preview') }} />
          {project && m.fileChanges!.map(change => <Action key={change.id} label="查看当前文件" icon="document" onClick={() => {
            setFile(change.relativePath.replaceAll('\\', '/')); setTab('files')
          }}>{change.relativePath}</Action>)}
        </section>)}
      </div>}
    </div>
    </div>
  </aside>
}
