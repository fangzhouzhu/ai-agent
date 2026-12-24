import { defineArtifactRenderer } from '@openuidev/react-headless'
import React, { useEffect, useRef, useState } from 'react'
import type { CodeChange } from '../../../preload'
import { fileExtension, previewKindOf, type PreviewTarget } from '../../../shared/preview'
import AppIcon from './AppIcon'
import AppMenu, { type AppMenuItem } from './AppMenu'
import styles from './ArtifactCard.module.css'

export function previewDocument(content: string, interactive: boolean) {
  // The sandbox also gives each document an opaque origin. Never run scripts in the chat.
  const policy = "default-src 'none'; base-uri 'none'; form-action 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; font-src data:;" +
    (interactive ? " script-src 'unsafe-inline';" : '')
  const escape = interactive
    ? '<script>addEventListener("keydown", e => { if (e.key === "Escape" && !e.defaultPrevented) parent.postMessage("sage-preview-escape", "*") })</script>'
    : ''
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">' + escape + content
}

export function FileMenu({ path, items = [], onError }: {
  path: string; items?: AppMenuItem[]; onError: (error: string) => void
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const rect = anchor?.getBoundingClientRect()
  const run = async (action: () => Promise<string | null | void>) => {
    onError('')
    try { onError(await action() || '') }
    catch (error) { onError(String(error)) }
  }
  return <>
    <button className={styles.more} type="button" aria-label={'更多操作 ' + path.split(/[\\/]/).pop()}
      aria-haspopup="menu" aria-expanded={!!anchor} onClick={event => setAnchor(anchor ? null : event.currentTarget)}>
      <AppIcon name="more" size={18} />
    </button>
    {rect && <AppMenu label="文件操作" position={{ top: rect.bottom + 4, left: rect.right - 208 }}
      returnFocusTo={anchor} onClose={() => setAnchor(null)} items={[
        { label: '复制文件路径', icon: 'copy', onSelect: () => void run(() => navigator.clipboard.writeText(path)) },
        { label: '在文件夹中显示', icon: 'folder', onSelect: () => void run(() => window.electronAPI.revealInFolder(path)) },
        { label: '在外部打开', icon: 'openExternal', onSelect: () => void run(() => window.electronAPI.openPath(path)) },
        ...items,
      ]} />}
  </>
}

function Thumbnail({ path, saved }: { path: string; saved?: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [image, setImage] = useState(saved)
  const [markup, setMarkup] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (saved || !host.current) return
    let live = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void (async () => {
        try {
          const data = await window.electronAPI.files.preview(path)
          if (!live) return
          if (data.kind === 'image' && data.dataUrl) setImage(data.dataUrl)
          else if (fileExtension(path) === '.svg' && data.content) setImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data.content))
          else if (data.kind === 'html' && data.content?.trim()) setMarkup(previewDocument(data.content, false))
          else setFailed(true)
        } catch { if (live) setFailed(true) }
      })()
    })
    observer.observe(host.current)
    return () => { live = false; observer.disconnect() }
  }, [path, saved])
  return <div ref={host} className={styles.thumb}>
    {failed ? <span>缩略图不可用</span> : image ? <img alt="" src={image} onError={() => setFailed(true)} />
      : markup ? <iframe sandbox="" tabIndex={-1} aria-hidden="true" title="静态缩略图" srcDoc={markup} />
      : <span role="status">正在加载缩略图…</span>}
  </div>
}

type Props = {
  path: string; change?: CodeChange; thumbnail?: string
  onPreview: (target: PreviewTarget) => void
  onDiff?: () => void; onUndo?: () => void
}

function FileCard({ path, change, thumbnail, onPreview, onDiff, onUndo }: Props) {
  const [error, setError] = useState('')
  const kind = previewKindOf(path)
  const visual = kind === 'image' || kind === 'html'
  const label = change?.relativePath || path.split(/[\\/]/).pop() || path
  const unavailable = change?.reverted || change?.operation === 'deleted'
  const status = change?.reverted ? '已撤销' : change?.operation === 'deleted' ? '已删除'
    : !change || change.operation === 'created' ? '已生成' : '已编辑'
  const action = unavailable ? '查看变更' : kind ? '预览' : '文件详情'
  const items: AppMenuItem[] = []
  if (kind === 'html' && !unavailable) items.push({ label: '查看源码', icon: 'code', onSelect: () => onPreview({ filePath: path, source: true }) })
  if (onDiff) items.push({ label: '查看变更', icon: 'history', onSelect: onDiff })
  if (onUndo && !change?.reverted) items.push({ label: '撤销本次修改', icon: 'arrowLeft', danger: true, onSelect: onUndo })
  return <div className={styles.wrap}>
    <div className={styles.card}>
      {visual && !unavailable && <Thumbnail key={thumbnail || path} path={path} saved={thumbnail} />}
      <div className={styles.row}>
        <button type="button" className={styles.open} aria-label={action + ' ' + label} title={path}
          onClick={() => unavailable ? onDiff?.() : onPreview({ filePath: path })}>
          <span className={styles.icon}><AppIcon name={kind === 'image' ? 'image' : kind === 'pdf' ? 'document' : 'code'} size={19} /></span>
          <span className={styles.name}><bdi>{label}</bdi>
            <small>{fileExtension(path).slice(1).toUpperCase() || '文件'} · {status}
              {!visual && change && !change.reverted && <>　+{change.added} −{change.removed}</>}
            </small>
          </span>
          <span className={styles.action}>{action}<AppIcon name="chevronRight" size={14} /></span>
        </button>
        <FileMenu path={path} items={items} onError={setError} />
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
  </div>
}

// File paths originate in Sage's tool results and workbench, never in model-authored OpenUI Lang.
type FileArtifact = { path: string; card?: Props; render?: (path: string) => React.ReactNode }
const fileRenderer = defineArtifactRenderer<FileArtifact>({
  type: 'sage.file',
  toolName: ['run_project_command', 'run_project_script'],
  parser({ response, id }) {
    if (typeof response !== 'string' || !response) return null
    return {
      props: { path: response },
      meta: { id: id || response, version: 1, heading: response.split(/[\\/]/).pop() || response },
    }
  },
  preview: ({ card, path }, controls) => card && <FileCard {...card} onPreview={target =>
    target.source ? card.onPreview({ filePath: path, source: true }) : controls.open()} />,
  actual: ({ path, render }) => render?.(path),
})

export default function ArtifactCard(props: Props) {
  const file = fileRenderer.parser({ response: props.path, id: props.change?.id, args: undefined }, { isStreaming: false })
  if (!file) return null
  const open = () => props.onPreview({ filePath: file.props.path })
  return <>{fileRenderer.preview({ ...file.props, card: props }, {
    open, toggle: open, close: () => {}, isActive: false, isStreaming: false,
  })}</>
}

export function FileArtifactView({ path, close, children }: {
  path: string; close: () => void; children: (path: string) => React.ReactNode
}) {
  return <>{fileRenderer.actual({ path, render: children }, {
    open: () => {}, toggle: close, close, isActive: true, isStreaming: false,
  })}</>
}
