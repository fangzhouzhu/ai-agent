import React, { useEffect, useMemo, useState } from 'react'
import type { Project, ProjectEntry } from '../../../preload'
import type { Message } from '../types/conversation'
import { historyBudget, prepareHistory } from '../../../shared/chatContext'
import AppIcon, { type IconName } from './AppIcon'
import CustomSelect from './CustomSelect'
import PanelResize from './PanelResize'
import MemoryEditor from './MemoryEditor'
import CodeChangesCard from './CodeChangesCard'
import styles from './Workbench.module.css'

export function Action({ icon, label, children, className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; label: string }) {
  return <button type="button" aria-label={label} title={label} className={styles.action + ' ' + className} {...props}>
    {icon && <AppIcon name={icon} size={16} />}{children ?? (!icon && label)}
  </button>
}

function staticPage(content: string) {
  const template = document.createElement('template')
  template.innerHTML = content
  template.content.querySelectorAll('script,meta,link,base,iframe,object,embed,form,svg animate,svg set').forEach(node => node.remove())
  template.content.querySelectorAll('a,area').forEach(node => {
    node.removeAttribute('href')
    node.removeAttribute('xlink:href')
  })
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">${template.innerHTML}`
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
  const page = useMemo(() => html && content && preview ? staticPage(content) : '', [html, content, preview])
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
    {content !== undefined && (html && preview ? <>
      <p className={styles.muted}>静态预览 · 已隔离脚本、外部资源和表单</p>
      <iframe title="项目网页预览" className={styles.frame} sandbox="" referrerPolicy="no-referrer"
        srcDoc={page} />
    </> : <pre className={styles.code}>{content}</pre>)}
  </>
}

export default function Workbench({ project, messages, busy, onClose }: {
  project: Project | null; messages: Message[]; busy: boolean; onClose: () => void
}) {
  const changes = useMemo(() => messages.filter(m => m.fileChanges?.length).reverse(), [messages])
  const [tab, setTab] = useState(changes.length ? 'changes' : project ? 'files' : 'context')
  const [file, setFile] = useState('')
  const history = useMemo(() => prepareHistory(messages), [messages])
  const latest = messages.at(-1)
  const timing = latest?.modelInfo?.diagnostics
  return <aside className={styles.panel} aria-label="对话工作区">
    <PanelResize side="right" label="调整工作区宽度" min={320} max={680} initial={380} />
    <div className={styles.panelScroll}>
    <header className={styles.toolbar}>
      <CustomSelect ariaLabel="工作区内容" value={tab} onChange={value => { setFile(''); setTab(value) }} options={[
        { value: 'context', label: '上下文与运行情况' },
        ...(project ? [{ value: 'files', label: '项目文件' }] : []),
        { value: 'changes', label: '文件变更' },
        { value: 'memory', label: '记忆与知识库' },
      ]} />
      <Action icon="close" label="关闭工作区" onClick={onClose} />
    </header>
    <div className={styles.body}>
      {tab === 'memory' && <MemoryEditor project={project} />}
      {tab === 'files' && project && <ProjectFiles project={project} initial={file} />}
      {tab === 'changes' && <div>
        {!changes.length && <p className={styles.muted}>本次对话还没有文件变更。</p>}
        {changes.map(m => <section key={m.id}>
          <CodeChangesCard changes={m.fileChanges!} disabled={busy} />
          {project && m.fileChanges!.map(change => <Action key={change.id} label="查看当前文件" icon="document" onClick={() => {
            setFile(change.relativePath.replaceAll('\\', '/')); setTab('files')
          }}>{change.relativePath}</Action>)}
        </section>)}
      </div>}
      {tab === 'context' && <>
        <section className={styles.card}>
          <h3>对话历史预算</h3>
          {history.characters.toLocaleString()} / {historyBudget.toLocaleString()} 字符
          <progress max={historyBudget} value={history.characters} />
          <p>保留最近 {history.recent.length} 条 · 更早 {history.omitted} 条仅摘录问题</p>
          <p className={styles.muted}>下轮文本估算，不含系统提示、图片、知识库和工具结果。实际内容随模型和检索范围变化。</p>
          {history.notes && <details><summary>查看摘录</summary><pre className={styles.code}>{history.notes}</pre></details>}
        </section>
        <section className={styles.card}>
          <h3>{busy ? '执行中' : '最近一次回复'}</h3>
          <p>{latest?.modelInfo?.model || '暂无模型记录'}</p>
          {timing?.totalMs != null && <p>总耗时 {(timing.totalMs / 1000).toFixed(1)} 秒 · 工具 {timing.toolTotalMs ?? 0} 毫秒</p>}
          {latest?.toolCalls?.map((call, i) => <p key={i}>{call.toolName}</p>)}
        </section>
      </>}
    </div>
    </div>
  </aside>
}
