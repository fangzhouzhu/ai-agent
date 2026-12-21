import { FormTextarea } from './FormField'
import React, { useEffect, useRef } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism'
import type { CodeChange, DocumentAttachment, ImageAttachment } from '../../../preload'
import type { EvidenceSource } from '../../../shared/evidence'
import { shouldRetryWithoutTools, type Message } from '../types/conversation'
import type { ReactNode } from 'react'
import styles from './MessageBubble.module.css'
import AppIcon from './AppIcon'
import CodeChangesCard from './CodeChangesCard'
import { previewKindOf } from '../../../shared/preview'
import ProjectCommandPanel, { hasProjectActivity } from './ProjectCommandPanel'
import { splitTruncatedReply, stripPrivateReasoning, truncatedReplyNotice } from '../../../shared/assistantText'
import { lacksToolSupport, lacksModelCredit } from '../../../shared/modelErrors'
import { stripProjectToolMarkup } from '../../../shared/projectToolMarkup'
import EvidencePanel, { CitationContext, CitationPopover, EvidenceListItem, sourceKey, type CitationAnchor } from './EvidencePanel'
import { cleanScene, pairToolRuns, readResultContent, toolRunState, toolTarget } from '../messagePresentation'

interface Props {
  message: Message
  isLoading: boolean
  isLast: boolean
  readOnly?: boolean
  onCopy: (message: Message) => void
  onEdit: (messageId: string, content: string) => void
  onRegenerate: (messageId: string) => void
  onAttachmentsReuse?: (attachments: ImageAttachment[]) => void
  onPreviewFile?: (change: CodeChange) => void
}

const TOOL_META: Record<string, { icon: string; label: string }> = {
  get_current_time: { icon: '🕒', label: '当前时间' },
  get_weather_current: { icon: '🌤', label: '天气查询' },
  currency_convert: { icon: '💱', label: '汇率换算' },
  web_search: { icon: '🔎', label: '联网搜索' },
  fetch_url: { icon: '🌐', label: '网页抓取' },
  calculator: { icon: '🧮', label: '计算器' },
  unit_convert: { icon: '📏', label: '单位换算' },
  read_file: { icon: '📄', label: '读取文件' },
  write_file: { icon: '✍️', label: '写入文件' },
  list_directory: { icon: '📁', label: '目录列表' },
  delete_file: { icon: '🗑️', label: '删除文件' },
  search_files: { icon: '🧭', label: '搜索文件' },
  search_file_content: { icon: '🔎', label: '搜索内容' },
  replace_in_file: { icon: '✍️', label: '修改文件' },
  replace_regex_in_file: { icon: '✍️', label: '正则替换' },
  append_file: { icon: '✍️', label: '追加内容' },
  insert_into_file: { icon: '✍️', label: '插入内容' },
  read_json: { icon: '📄', label: '读取 JSON' },
  write_json: { icon: '✍️', label: '写入 JSON' },
  read_csv: { icon: '📄', label: '读取 CSV' },
  create_directory: { icon: '📁', label: '创建目录' },
  path_stat: { icon: '📄', label: '文件信息' },
  file_exists: { icon: '📄', label: '检查路径' },
}

type DetailItem = { label: string; value: string }

const TASK_STATUS_LABELS: Record<NonNullable<Message['task']>['status'], string> = {
  pending: '等待中',
  running: '执行中',
  paused: '已暂停',
  waiting_for_approval: '待确认',
  waiting_for_input: '待输入',
  blocked: '已阻塞',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

const TASK_STEP_ICONS: Record<NonNullable<Message['task']>['steps'][number]['type'], ReactNode> = {
  plan: '📋',
  thinking: '🤔',
  tool_call: '🔧',
  tool_result: '📄',
  output: <AppIcon name="check" size={16} />,
  error: '❌',
}
function isLocalFileHref(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('localfile://')
}

function decodeLocalFileHref(value: string): string {
  if (value.startsWith('localfile://')) {
    return decodeURIComponent(value.slice('localfile://'.length))
  }
  return value
}

function linkifyLocalFilePaths(text: string): string {
  return text.replace(
    /([A-Za-z]:[\\/][^\s，,。\n\r]+\.(?:pdf|pptx|txt|md))/g,
    (match) => `[${match}](localfile://${encodeURIComponent(match)})`,
  )
}

function preserveMarkdownHref(href: string): string {
  return href
}

function parseDetailLines(text: string): DetailItem[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (/^[a-z]+:\/\//i.test(line)) {
        return null
      }

      const match = line.match(/^([^:：]+)[:：]\s*(.+)$/)
      return match ? { label: match[1].trim(), value: match[2].trim() } : null
    })
    .filter((item): item is DetailItem => item !== null)
}

function renderInputPreview(input: unknown) {
  if (input == null) return null
  return <pre className={styles.toolInputBlock}>{JSON.stringify(input, null, 2)}</pre>
}

async function handleOpenLocalPath(filePath: string): Promise<void> {
  const openError = await window.electronAPI.openPath(filePath)
  if (!openError) return

  const revealError = await window.electronAPI.revealInFolder(filePath)
  if (!revealError) return

  window.alert(`打开文件失败：${openError}\n定位文件失败：${revealError}`)
}

function renderOpenPathButton(filePath: string, className: string) {
  return (
    <button
      type="button"
      className={className}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void handleOpenLocalPath(filePath)
      }}
      title={`打开文件：${filePath}`}
    >
      {filePath}
    </button>
  )
}

function renderFileList(items: Array<{ type: string; name: string; extra?: string }>) {
  return (
    <div className={styles.fileList}>
      {items.map((item, index) => (
        <div key={`${item.name}-${index}`} className={styles.fileRow}>
          <span className={styles.fileIcon}>{item.type === 'dir' ? '📁' : '📄'}</span>
          <div className={styles.fileMeta}>
            <div className={styles.fileName}>{item.name}</div>
            {item.extra && <div className={styles.fileExtra}>{item.extra}</div>}
          </div>
        </div>
      ))}
    </div>
  )
}

function stripToolMarkup(text: string): string {
  return stripProjectToolMarkup(text)
    .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi, ' ')
    .replace(/<arg_key>[\s\S]*?(?:<\/arg_key>|$)/gi, ' ')
    .replace(/<arg_value>[\s\S]*?(?:<\/arg_value>|$)/gi, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const ImagePreviewDialog: React.FC<{
  image: { src: string; alt: string } | null
  onClose: () => void
}> = ({ image, onClose }) => {
  const dialogRef = React.useRef<HTMLDialogElement>(null)
  const [scale, setScale] = React.useState(1)
  const [offset, setOffset] = React.useState({ x: 0, y: 0 })
  const dragStateRef = React.useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)
  const closeDialog = React.useCallback(() => {
    const dialog = dialogRef.current
    if (dialog?.open) {
      dialog.close()
      return
    }
    onClose()
  }, [onClose])

  React.useEffect(() => {
    if (image) {
      setScale(1)
      setOffset({ x: 0, y: 0 })
    }
  }, [image])

  React.useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (image) {
      if (!dialog.open) dialog.showModal()
      return
    }

    if (dialog.open) dialog.close()
  }, [image])

  React.useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleCancel = (event: Event) => {
      event.preventDefault()
      closeDialog()
    }
    const handleClose = () => onClose()

    dialog.addEventListener('cancel', handleCancel)
    dialog.addEventListener('close', handleClose)
    return () => {
      dialog.removeEventListener('cancel', handleCancel)
      dialog.removeEventListener('close', handleClose)
    }
  }, [closeDialog, onClose])

  return (
    <dialog
      ref={dialogRef}
      className={styles.imageDialog}
      onClick={(event) => {
        if (event.target === dialogRef.current) closeDialog()
      }}
    >
      <button
        type="button"
        className={styles.imageDialogClose}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          closeDialog()
        }}
        aria-label="关闭大图预览"
      >
        ×
      </button>
      {image && (
        <div
          className={styles.imageDialogBody}
          onWheel={(event) => {
            event.preventDefault()
            const delta = event.deltaY < 0 ? 0.12 : -0.12
            setScale((current) => Math.min(6, Math.max(0.2, Number((current + delta).toFixed(2)))))
          }}
        >
          <div className={styles.imageDialogStage}>
            <div
              className={styles.imageDialogPan}
              style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
              onDoubleClick={() => {
                setScale(1)
                setOffset({ x: 0, y: 0 })
              }}
              onPointerDown={(event) => {
                if (event.button !== 0) return
                dragStateRef.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  startY: event.clientY,
                  originX: offset.x,
                  originY: offset.y,
                }
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={(event) => {
                const dragState = dragStateRef.current
                if (!dragState || dragState.pointerId !== event.pointerId) return

                const nextX = dragState.originX + (event.clientX - dragState.startX)
                const nextY = dragState.originY + (event.clientY - dragState.startY)
                setOffset({ x: nextX, y: nextY })
              }}
              onPointerUp={(event) => {
                if (dragStateRef.current?.pointerId !== event.pointerId) return
                dragStateRef.current = null
                event.currentTarget.releasePointerCapture(event.pointerId)
              }}
              onPointerCancel={(event) => {
                if (dragStateRef.current?.pointerId !== event.pointerId) return
                dragStateRef.current = null
                event.currentTarget.releasePointerCapture(event.pointerId)
              }}
            >
              <div
                className={styles.imageDialogViewport}
                style={{ transform: `scale(${scale})` }}
              >
                <img
                  className={styles.imageDialogImage}
                  src={image.src}
                  alt={image.alt}
                />
              </div>
            </div>
          </div>
          <div className={styles.imageDialogHint}>滚轮缩放，双击还原</div>
        </div>
      )}
    </dialog>
  )
}

const AttachmentGallery: React.FC<{ attachments: ImageAttachment[]; onReuse?: (attachments: ImageAttachment[]) => void }> = ({ attachments, onReuse }) => {
  if (attachments.length === 0) return null
  const [activeAttachment, setActiveAttachment] = React.useState<ImageAttachment | null>(null)
  const [menu, setMenu] = React.useState<{ x: number; y: number; attachment: ImageAttachment } | null>(null)
  const menuRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      // 点击 attachmentCard 时让它自己的 onContextMenu 接管，这里不提前关掉
      if (target.closest?.('.' + styles.attachmentCard)) return
      if (menuRef.current && !menuRef.current.contains(target)) setMenu(null)
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [menu])

  const copyImage = async (attachment: ImageAttachment) => {
    // 优先用 filePath 读取后再复制（主进程 nativeImage 更可靠）
    let dataUrl = attachment.dataUrl
    if (!dataUrl?.startsWith('data:image/') && attachment.filePath) {
      try {
        const res = await fetch('file:///' + attachment.filePath.replace(/\\/g, '/'))
        const blob = await res.blob()
        dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = reject
          reader.readAsDataURL(blob)
        })
      } catch {
        // fallback
      }
    }
    await window.electronAPI.copyImage(dataUrl)
  }

  const downloadImage = async (attachment: ImageAttachment) => {
    if (attachment.filePath) {
      await window.electronAPI.openPath(attachment.filePath)
      return
    }
    await window.electronAPI.saveImage({
      dataUrl: attachment.dataUrl,
      suggestedName: attachment.name,
    })
  }

  const openInExplorer = async (attachment: ImageAttachment) => {
    if (attachment.filePath) {
      await window.electronAPI.revealInFolder(attachment.filePath)
      return
    }
    const saved = await window.electronAPI.saveImage({
      dataUrl: attachment.dataUrl,
      suggestedName: attachment.name,
    })
    if (saved.ok && saved.filePath) {
      await window.electronAPI.revealInFolder(saved.filePath)
    }
  }

  const reuseInChat = (attachment: ImageAttachment) => {
    setMenu(null)
    onReuse?.([attachment])
  }

  return (
    <>
      <div className={styles.attachmentGrid}>
        {attachments.map((attachment) => (
          <button
            key={attachment.id}
            type="button"
            className={styles.attachmentCard}
            onClick={() => setActiveAttachment(attachment)}
            onContextMenu={(e) => {
              e.preventDefault()
              setMenu({ x: e.clientX, y: e.clientY, attachment })
            }}
            title={attachment.name}
          >
            <img loading="lazy" decoding="async" className={styles.attachmentImage} src={attachment.dataUrl} alt={attachment.name} />
          </button>
        ))}
      </div>

      {menu && (
        <div
          ref={menuRef}
          className={styles.imageContextMenu}
          style={{ left: Math.min(menu.x, window.innerWidth - 180), top: Math.min(menu.y, window.innerHeight - 220) }}
          role="menu"
        >
          <button
            type="button"
            className={styles.imageContextMenuItem}
            onClick={() => { setMenu(null); void copyImage(menu.attachment) }}
          >
            <span className={styles.imageContextKey}><AppIcon name="attach" size={14} /></span>
            <span>复制图像</span>
          </button>
          <button
            type="button"
            className={styles.imageContextMenuItem}
            onClick={() => { setMenu(null); void downloadImage(menu.attachment) }}
          >
            <span className={styles.imageContextKey}><AppIcon name="download" size={14} /></span>
            <span>下载副本</span>
          </button>
          <button
            type="button"
            className={styles.imageContextMenuItem}
            onClick={() => reuseInChat(menu.attachment)}
          >
            <span className={styles.imageContextKey}><AppIcon name="compose" size={14} /></span>
            <span>添加到聊天中</span>
          </button>
          <button
            type="button"
            className={styles.imageContextMenuItem}
            onClick={() => { setMenu(null); void openInExplorer(menu.attachment) }}
          >
            <span className={styles.imageContextKey}><AppIcon name="folder" size={14} /></span>
            <span>在资源管理器打开</span>
          </button>
        </div>
      )}

      <ImagePreviewDialog
        image={
          activeAttachment
            ? { src: activeAttachment.dataUrl, alt: activeAttachment.name }
            : null
        }
        onClose={() => setActiveAttachment(null)}
      />
    </>
  )
}

function getDocumentKindLabel(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase()
  if (ext === 'doc' || ext === 'docx') return 'Word'
  if (ext === 'pdf') return 'PDF'
  if (ext === 'txt') return 'TXT'
  if (ext === 'md') return 'Markdown'
  if (ext === 'csv') return 'CSV'
  if (ext === 'json') return 'JSON'
  return ext ? ext.toUpperCase() : '文件'
}

const DocumentAttachmentList: React.FC<{ documents: DocumentAttachment[] }> = ({ documents }) => {
  if (documents.length === 0) return null

  return (
    <div className={styles.documentGrid}>
      {documents.map((document) => (
        <button
          key={document.id}
          type="button"
          className={styles.documentCard}
          title={document.path}
          onClick={() => void handleOpenLocalPath(document.path)}
        >
          <span className={styles.documentIcon}>{getDocumentKindLabel(document.name).slice(0, 1)}</span>
          <span className={styles.documentMeta}>
            <span className={styles.documentName}>{document.name}</span>
            <span className={styles.documentType}>{getDocumentKindLabel(document.name)}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

function formatLatency(durationMs?: number): string {
  if (durationMs === undefined) return ''
  if (durationMs < 1000) return `${durationMs} ms`

  const seconds = durationMs / 1000
  return `${seconds.toFixed(seconds < 10 ? 1 : 0).replace(/\.0$/, '')} s`
}

function renderResultPreview(toolName: string, result: string) {
  if (['read_file', 'read_json', 'read_csv'].includes(toolName)) {
    return <pre className={styles.readResultText}>{readResultContent(result)}</pre>
  }
  const trimmed = result.trim()
  const detailItems = parseDetailLines(trimmed)

  if (toolName === 'web_search') {
    const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const queryLine = lines.find((line) => /^搜索关键词[:：]/.test(line))
    const query = queryLine?.replace(/^搜索关键词[:：]\s*/, '')
    const searchItems = lines.reduce<Array<{ title: string; link?: string }>>((acc, line, index) => {
      const matched = line.match(/^\d+\.\s+(.+)$/)
      if (!matched) return acc
      const nextLine = lines[index + 1]
      acc.push({
        title: matched[1],
        link: nextLine?.startsWith('http') ? nextLine : undefined,
      })
      return acc
    }, [])

    if (searchItems.length > 0) {
      return (
        <div className={styles.searchResultList}>
          {query && <div className={styles.searchQuery}>关键词：{query}</div>}
          {searchItems.map((item, index) => (
            <div key={`${item.title}-${index}`} className={styles.searchResultItem}>
              <div className={styles.searchResultTitle}>{item.title}</div>
              {item.link && <div className={styles.searchResultLink}>{item.link}</div>}
            </div>
          ))}
        </div>
      )
    }
  }

  if (toolName === 'calculator') {
    const matched = trimmed.match(/^计算结果[:：]\s*(.+?)\s*=\s*(.+)$/)
    if (matched) {
      return (
        <div className={styles.fileActionCard}>
          <div className={styles.fileActionTitle}>计算结果</div>
          <div className={styles.fileActionPath}>{matched[1]} = {matched[2]}</div>
        </div>
      )
    }
  }

  if (toolName === 'write_file' || toolName === 'delete_file') {
    const matched = trimmed.match(/^(文件(?:写入|删除)成功)[:：]\s*(.+)$/)
    if (matched) {
      const filePath = matched[2]
      return (
        <div
          className={styles.fileActionCard}
          onClick={() => void handleOpenLocalPath(filePath)}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              void handleOpenLocalPath(filePath)
            }
          }}
          title={`打开文件：${filePath}`}
        >
          <div className={styles.fileActionTitle}>{matched[1]}</div>
          {renderOpenPathButton(filePath, styles.fileActionPath)}
        </div>
      )
    }
  }

  if (toolName === 'list_directory') {
    const dirMatch = trimmed.match(/^目录\s+"(.+?)"\s+的内容[:：]?/)
    const items = trimmed
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const itemMatch = line.match(/^\[(目录|文件)\]\s+(.+?)(?:\s+\((.+)\))?$/)
        if (!itemMatch) return null
        return {
          type: itemMatch[1] === '目录' ? 'dir' : 'file',
          name: itemMatch[2],
          ...(itemMatch[3] ? { extra: itemMatch[3] } : {}),
        }
      })
      .filter((item): item is { type: string; name: string; extra?: string } => item !== null)

    if (items.length > 0) {
      return (
        <div className={styles.filePreviewCard}>
          {dirMatch && <div className={styles.filePreviewHeader}><span>目录</span><span>{dirMatch[1]}</span></div>}
          {renderFileList(items)}
        </div>
      )
    }
  }

  if (toolName === 'search_files') {
    const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const header = lines[0]
    const items = lines.slice(1).map((line) => ({
      type: 'file',
      name: line.split(/[\\/]/).pop() || line,
      extra: line,
    }))

    if (items.length > 0) {
      return (
        <div className={styles.filePreviewCard}>
          <div className={styles.filePreviewHeader}><span>搜索结果</span><span>{header}</span></div>
          {renderFileList(items)}
        </div>
      )
    }
  }

  if (toolName === 'get_weather_current' && detailItems.length >= 2) {
    const weather = Object.fromEntries(detailItems.map(item => [item.label, item.value]))
    const summaryItems = detailItems.filter(item => !['位置', '天气', '温度'].includes(item.label))
    const temperature = weather['温度']?.match(/^(-?\d+(?:\.\d+)?\s*°?C)(.*)$/)
    return (
      <div className={styles.weatherPanel}>
        <div className={styles.weatherHeading}><AppIcon name="weather" size={17} /><span>{weather['位置'] || '未知地点'}</span><small>实时数据</small></div>
        <div className={styles.weatherHero}>
          <div className={styles.weatherTemp}>{temperature?.[1] ?? weather['温度'] ?? '--'}<span>{temperature?.[2]}</span></div>
          <div className={styles.weatherTitle}>{weather['天气'] || '当前天气'}</div>
        </div>
        <div className={styles.weatherMetrics}>
          {summaryItems.map((item, index) => <div key={`${item.label}-${index}`}><span>{item.label}</span><strong>{item.value}</strong></div>)}
        </div>
      </div>
    )
  }

  return <pre className={styles.toolResultBlock}>{trimmed}</pre>
}

function getPromotedToolResult(
  toolResults?: NonNullable<Message['toolResults']>,
): { toolName: string; result: string } | null {
  const result = [...(toolResults ?? [])].reverse().find(item =>
    item.toolName === 'get_weather_current' &&
    parseDetailLines(item.result).some(detail => detail.label === '温度' && /-?\d+/.test(detail.value)),
  )
  return result ? { toolName: result.toolName, result: result.result } : null
}

function responseOperations(message: Message) {
  return pairToolRuns(message.toolCalls ?? [], message.toolResults ?? [])
    .filter(run => run.toolName !== 'project_model_progress')
    .map(run => {
      const input = run.input as { command?: string; script?: string; attempt?: number; limit?: number } | undefined
      if (run.toolName === 'model_retry') {
        return { label: `重试模型请求（${input?.attempt}/${input?.limit}）`, target: '', status: 'note' }
      }
      if (run.toolName === 'model_without_tools') {
        return { label: '模型不支持工具调用，改用普通请求', target: '', status: 'note' }
      }
      const labels: Record<string, string> = {
        project_model_round: '请求项目模型',
        run_project_command: '运行命令',
        run_project_script: '运行脚本',
      }
      const target = toolTarget(run.input) || input?.command || input?.script || ''
      let status = toolRunState(run.result, Boolean(message.isStreaming))
      if (run.result && /^(run_project_command|run_project_script|project_model_round)$/.test(run.toolName)) {
        try {
          const result = JSON.parse(run.result)
          if (result?.status === 'failed' || result?.status === 'cancelled') status = result.status
        } catch {
          // Older responses store plain tool output.
        }
      }
      return { label: labels[run.toolName] ?? TOOL_META[run.toolName]?.label ?? run.toolName, target, status }
    })
}

function ReplyProgress({ message, hasText }: { message: Message; hasText: boolean }) {
  const operations = responseOperations(message)
  const pending = operations.filter(operation => operation.status === 'pending').at(-1)
  const latest = operations.at(-1)
  const active = pending ?? (latest?.status === 'note' && !hasText ? latest : undefined)
  const status = pending ? `正在执行 · ${pending.label}`
    : active?.label ?? (hasText ? '正在生成回复' : latest ? '正在整理工具结果' : '正在等待模型响应')
  return <p className={styles.replyProgress} role="status">
    <AppIcon name="activity" size={15} />
    <span>{status}{active?.target && <> · <bdi>{active.target}</bdi></>}</span>
  </p>
}

const ResponseDetails: React.FC<{ message: Message }> = ({ message }) => {
  const [expanded, setExpanded] = React.useState(false)
  const detailsId = React.useId()
  const model = message.modelInfo
  const timing = model?.diagnostics
  const duration = message.durationMs ?? timing?.totalMs
  const operations = expanded ? responseOperations(message) : []
  const statusLabels: Record<string, string> = {
    returned: '已完成', failed: '失败', cancelled: '已取消',
    missing: message.isStopped ? '已停止' : '无结果',
  }
  if (!model && duration === undefined && !message.toolCalls?.length) return null
  const metrics = [
    ['总耗时', duration],
    ['首字响应', message.firstTokenMs ?? timing?.firstTokenMs],
    ['路由', model?.routeMs ?? timing?.routeMs],
    ['工具耗时', timing?.toolTotalMs],
  ] as const
  return <div className={styles.responseDetails} onKeyDown={event => {
    if (event.key === 'Escape' && expanded) {
      event.stopPropagation()
      setExpanded(false)
    }
  }}>
    <button type="button" className={styles.detailsTrigger} aria-label={duration === undefined ? '回复详情' : `回复用时 ${formatLatency(duration)}，查看执行过程`} aria-expanded={expanded} aria-controls={expanded ? detailsId : undefined} onClick={() => setExpanded(value => !value)}>
      {model && <span>{model.model}</span>}
      {model && duration !== undefined && <span className={styles.metaSeparator}>·</span>}
      {duration !== undefined && <span>用时 {formatLatency(duration)}</span>}
      <span className={styles.detailIndicator} aria-hidden="true">ⓘ</span>
    </button>
    {expanded && <div id={detailsId} className={styles.diagnostics}>
      {model && <div><span>处理方式</span><strong>{cleanScene(model.scene)}</strong></div>}
      {model?.skill && <div><span>技能</span><strong>{model.skill}</strong></div>}
      {metrics.map(([label, value]) => value !== undefined && <div key={label}><span>{label}</span><strong>{formatLatency(value)}</strong></div>)}
      {operations.length ? <ol className={styles.replyOperations} aria-label="执行过程">
        {operations.map(({ label, target, status }, index) => <li key={index}>
          {label}{target && <> · <bdi>{target}</bdi></>}{statusLabels[status] && <> · {statusLabels[status]}</>}
        </li>)}
      </ol> : <p className={styles.replyOperations}>没有记录到工具调用</p>}
    </div>}
  </div>
}

const TaskMessagePanel: React.FC<{
  task: NonNullable<Message['task']>
}> = ({ task }) => {
  const [expandedSteps, setExpandedSteps] = React.useState<Record<string, boolean>>({})
  const [isStepListExpanded, setIsStepListExpanded] = React.useState(
    !['completed', 'failed', 'cancelled'].includes(task.status),
  )
  const [isSubmitting, setIsSubmitting] = React.useState(false)

  React.useEffect(() => {
    if (['completed', 'failed', 'cancelled'].includes(task.status)) {
      setIsStepListExpanded(false)
      return
    }
    setIsStepListExpanded(true)
  }, [task.status])

  const toggleStep = (stepId: string) => {
    setExpandedSteps((prev) => ({
      ...prev,
      [stepId]: !prev[stepId],
    }))
  }

  const runTaskAction = async (action: () => Promise<unknown>) => {
    setIsSubmitting(true)
    try {
      await action()
    } finally {
      setIsSubmitting(false)
    }
  }

  const canPause = task.status === 'running'
  const canResume = task.status === 'paused' || task.status === 'blocked'
  const canCancel = ['running', 'paused', 'waiting_for_approval', 'waiting_for_input', 'blocked'].includes(task.status)
  const canRerun = ['completed', 'failed', 'cancelled', 'blocked'].includes(task.status)

  return (
    <div className={styles.taskPanel}>
      <div className={styles.taskPanelHeader}>
        <div>
          <div className={styles.taskPanelTitle}>{task.title}</div>
          <div className={styles.taskPanelMeta}>
            <span className={`${styles.taskStatusBadge} ${styles[`taskStatus_${task.status}`]}`}>
              {TASK_STATUS_LABELS[task.status]}
            </span>
            <span>{task.steps.length} 步</span>
            <span>{new Date(task.updatedAt).toLocaleString('zh-CN')}</span>
          </div>
        </div>
        <div className={styles.taskPanelActions}>
          {canPause && (
            <button
              type="button"
              className={styles.taskActionBtn}
              onClick={() => void runTaskAction(() => window.electronAPI.task.pause(task.id))}
              disabled={isSubmitting}
            >
              暂停
            </button>
          )}
          {canResume && (
            <button
              type="button"
              className={styles.taskActionBtn}
              onClick={() => void runTaskAction(() => window.electronAPI.task.resume(task.id))}
              disabled={isSubmitting}
            >
              继续
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              className={`${styles.taskActionBtn} ${styles.taskActionBtnDanger}`}
              onClick={() => void runTaskAction(() => window.electronAPI.task.cancel(task.id))}
              disabled={isSubmitting}
            >
              停止
            </button>
          )}
          {canRerun && (
            <button
              type="button"
              className={styles.taskActionBtn}
              onClick={() => void runTaskAction(() => window.electronAPI.task.rerun(task.id))}
              disabled={isSubmitting}
            >
              重跑
            </button>
          )}
        </div>
      </div>

      {task.steps.length === 0 ? (
        <div className={styles.taskEmptyState}>任务已创建，等待执行明细同步...</div>
      ) : (
        <>
          <button
            type="button"
            className={styles.taskSectionToggle}
            onClick={() => setIsStepListExpanded((prev) => !prev)}
            aria-expanded={isStepListExpanded}
          >
            <span>执行计划与过程</span>
            <span className={styles.taskSectionToggleIcon}>{isStepListExpanded ? '▲' : '▼'}</span>
          </button>
          {isStepListExpanded && <div className={styles.taskStepList}>
          {task.steps.map((step) => {
            const expanded = Boolean(expandedSteps[step.id])
            const hasDetail = Boolean(step.content) && step.type !== 'output'

            return (
              <div key={step.id} className={styles.taskStepItem}>
                <button
                  type="button"
                  className={styles.taskStepHeader}
                  onClick={() => hasDetail && toggleStep(step.id)}
                  disabled={!hasDetail}
                >
                  <span className={styles.taskStepIcon}>{TASK_STEP_ICONS[step.type]}</span>
                  <span className={styles.taskStepLabel}>{step.label}</span>
                  {hasDetail && <span className={styles.taskStepToggle}>{expanded ? '▲' : '▼'}</span>}
                </button>
                {expanded && hasDetail && <pre className={styles.taskStepContent}>{step.content}</pre>}
                {step.type === 'output' && step.content && (
                  <pre className={styles.taskStepOutput}>{step.content}</pre>
                )}
              </div>
            )
          })}
          </div>}
        </>
      )}

      {task.outputFiles.length > 0 && (
        <div className={styles.taskFileList}>
          {task.outputFiles.map((filePath) => (
            <button
              key={filePath}
              type="button"
              className={styles.taskFileBtn}
              onClick={() => void handleOpenLocalPath(filePath)}
            >
              打开文件：{filePath}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const CopyIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V6a2 2 0 0 1 2-2h9" />
  </svg>
)

const EditIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4 11.5-11.5z" />
  </svg>
)

const codeTheme = { ...oneDark, comment: { color: '#a0acbf', fontStyle: 'italic' } }

const MarkdownPre: Components['pre'] = ({ node, children }) => {
  const element = node?.children[0]
  if (element?.type !== 'element' || element.tagName !== 'code') return <pre>{children}</pre>
  const text = element.children[0]
  const classes = element.properties.className
  const language = Array.isArray(classes) ? classes.find(name => String(name).startsWith('language-')) : undefined
  if (!language || text?.type !== 'text') return <pre>{children}</pre>
  return <CodeBlockWithCopy language={String(language).slice(9)} code={text.value.replace(/\n$/, '')} />
}

const CodeBlockWithCopy = React.memo(function CodeBlockWithCopy({ language, code }: {
  language: string
  code: string
}) {
  const [copied, setCopied] = React.useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch (error) {
      console.error('复制代码失败', error)
    }
  }

  return (
    <div className={styles.codeBlockWithCopy}>
      <div className={styles.codeBlockToolbar}>
        <span className={styles.codeBlockLang}>{language}</span>
        <button
          type="button"
          className={`${styles.codeCopyBtn} ${copied ? styles.codeCopyBtnSuccess : ''}`}
          onClick={handleCopy}
          title="复制代码"
          aria-label="复制代码"
        >
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <CodeBody language={language} code={code} />
    </div>
  )
})

const CodeBody = React.memo(function CodeBody({ language, code }: { language: string; code: string }) {
  // Prism can create thousands of styled DOM nodes even for a 16 KiB snippet.
  // Keep long snippets readable and copyable without tokenizing them on mount.
  if (code.length > 6_000 || code.split('\n', 151).length > 150) {
    return <pre><code>{code}</code></pre>
  }
  return (
    <SyntaxHighlighter
      style={codeTheme}
      language={language}
      customStyle={{ margin: 0, borderRadius: 0, fontSize: 'inherit', fontFamily: 'inherit', lineHeight: 'inherit', textShadow: 'none' }}
      codeTagProps={{ style: { whiteSpace: 'var(--chat-code-white-space)' } }}
    >
      {code}
    </SyntaxHighlighter>
  )
})

function modelFailure(text: string) {
  if (/连接模型服务超时/.test(text))
    return ['连接模型服务超时', '请检查网络、代理和模型服务地址。']
  if (/等待模型首包超时/.test(text))
    return ['等待模型首包超时', '服务未及时返回响应数据。可以稍后重试。']
  if (/模型流式读取空闲超时/.test(text))
    return ['模型流式读取空闲超时', '生成期间长时间未收到数据。']
  if (/模型连接在输出完成前中断/.test(text))
    return ['模型回复中断', '生成期间与模型服务的连接断开。']
  if (/无法连接模型服务/.test(text))
    return ['无法连接模型服务', '请检查网络、代理和模型服务地址。']
  if (/新建任务不能覆盖已有文件/.test(text))
    return ['已保留原文件', '操作被文件保护拦截。可指定新文件名后重试。']
  if (/未返回可继续执行的工具调用|反复查看相同目录|新建文件需要通过 stdin/.test(text))
    return ['模型未完成操作', '模型没有提供可执行的下一步。可以重试，或在输入框下方更换模型。']
  if (/npm 拒绝了默认包名|Invalid name:/i.test(text))
    return ['项目初始化失败', '目录名不能直接作为 npm 包名。需要初始化时，请指定合法的英文包名。']
  if (/代码语法校验失败|文件验证失败/.test(text))
    return ['变更未通过检查', '请查看执行记录中的文件和报错位置。重试前可检查已保存的变更。']
  if (/操作失败：|多次执行失败|无法继续执行/.test(text))
    return ['项目操作未完成', '展开命令记录查看输出和退出码。重试前请核对已有变更。']
  if (lacksToolSupport(text))
    return ['当前模型不支持或未能调用工具', '在输入框下方切换到支持工具调用的模型，再重试。']
  if (lacksModelCredit(text))
    return ['账户余额或额度不足', '检查服务商的余额和用量上限，或切换到有可用额度的模型。']
  if (/unsupported_country|(?:country|region|territory).{0,60}(?:unavailable|not supported|restricted|blocked)|(?:not available|not supported|unsupported|restricted).{0,50}(?:country|region|territory)|地区|区域限制/i.test(text))
    return ['当前地区无法使用此服务', '请确认服务商的可用地区，或切换到当地可用的服务或本地模型。']
  if (/invalid[_ ]api[_ ]key|unauthorized|authentication|HTTP[_ ]401|密钥无效/i.test(text))
    return ['模型身份验证失败', '在模型设置中检查 API 密钥和服务地址。']
  if (/rate.limit|too many requests|HTTP[_ ]429|限流|请求过于频繁/i.test(text))
    return ['请求过于频繁', '请稍后重试，或切换到其他可用模型。']
  if (/fetch failed|econnrefused|连接失败|超时|timed? ?out/i.test(text))
    return ['模型服务连接失败或超时', '请检查本地服务是否已启动，或确认网络和服务地址。']
  return ['本次请求未完成', '若已有文件变更，请先核对再重试。']
}

function ErrorDetails({ diagnostic }: { diagnostic: string }) {
  const text = diagnostic.trim()
  const firstBreak = text.indexOf('\n')
  const reason = firstBreak < 0 ? text : text.slice(0, firstBreak).trimEnd()
  const context = firstBreak < 0 ? '' : text.slice(firstBreak + 1).trim()

  return (
    <details className={styles.errorDetails}>
      <summary><AppIcon name="chevronRight" size={14} />错误详情</summary>
      <dl>
        <dt>错误消息</dt>
        <dd>{reason || '没有可显示的诊断信息。'}</dd>
        {context && <>
          <dt>补充信息</dt>
          <dd>{context}</dd>
        </>}
      </dl>
    </details>
  )
}

const MessageBubble: React.FC<Props> = ({
  message,
  isLoading,
  isLast,
  readOnly = false,
  onCopy,
  onEdit,
  onRegenerate,
  onAttachmentsReuse,
  onPreviewFile,
}) => {
  const isUser = message.role === 'user'
  const cursorRef = useRef<HTMLSpanElement>(null)
  const editInputRef = useRef<HTMLTextAreaElement>(null)
  const [isEditing, setIsEditing] = React.useState(false)
  const [draft, setDraft] = React.useState('')
  const [activeMarkdownImage, setActiveMarkdownImage] = React.useState<{ src: string; alt: string } | null>(null)
  const evidence = isUser ? undefined : message.modelInfo?.evidence
  const citationSources = evidence?.mode === 'retrieved' ? evidence.sources : []
  const [citationAnchor, setCitationAnchor] = React.useState<CitationAnchor | null>(null)
  const citationContext = React.useMemo(() => ({
    sources: citationSources,
    activeKey: citationAnchor?.key ?? null,
    toggle: (source: EvidenceSource, rect: DOMRect) => {
      const key = sourceKey(source)
      setCitationAnchor(prev => prev?.key === key ? null : { key, rect })
    },
  }), [citationSources, citationAnchor])

  useEffect(() => {
    if (!message.isStreaming && cursorRef.current) {
      cursorRef.current.style.display = 'none'
    }
  }, [message.isStreaming])

  const handleSave = () => {
    const next = draft.trim()
    if (!next) return
    onEdit(message.id, next)
    setIsEditing(false)
  }

  const handleCancelEdit = () => {
    setDraft(message.content)
    setIsEditing(false)
  }

  // 编辑模式：全宽 InputBar 风格
  if (!readOnly && isUser && isEditing) {
    return (
      <div className={styles.editBarWrapper}>
        <button
          className={styles.editBarCancel}
          onClick={handleCancelEdit}
          title="取消编辑"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
        <div className={styles.editBarInner}>
          <FormTextarea
            ref={editInputRef}
            className={styles.editBarInput}
            value={draft}
            autoFocus
            spellCheck={false}
            onChange={(e) => {
              setDraft(e.target.value)
              // 自动调整高度
              e.target.style.height = 'auto'
              e.target.style.height = e.target.scrollHeight + 'px'
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                handleSave()
              }
              if (e.key === 'Escape') handleCancelEdit()
            }}
            disabled={isLoading}
            rows={1}
          />
        </div>
        <button
          className={styles.editBarSubmit}
          onClick={handleSave}
          disabled={isLoading || !draft.trim()}
          title="发送"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="19" x2="12" y2="5" />
            <polyline points="5 12 12 5 19 12" />
          </svg>
        </button>
      </div>
    )
  }

  const reply = splitTruncatedReply(message.content)
  const visibleReply = isUser ? message.content : stripPrivateReasoning(reply.text)
  const displayContent = isUser ? visibleReply : linkifyLocalFilePaths(stripToolMarkup(visibleReply))
  const diagnostic = message.replyError ? stripPrivateReasoning(message.replyError.message) : visibleReply
  const failure = !isUser && (message.isError || /^本轮未成功执行命令。模型未返回/.test(displayContent))
    ? modelFailure(diagnostic) : null
  const retryWithoutTools = shouldRetryWithoutTools(message)
  const hasTextContent = Boolean(displayContent?.trim())
  const showReplyBody = !failure || Boolean(message.replyError && hasTextContent)
  const promotedToolResult =
    !hasTextContent && !message.task && !isUser && !message.isStreaming
      ? getPromotedToolResult(message.toolResults)
      : null
  const attachments = message.attachments ?? []
  const documentAttachments = message.documentAttachments ?? []
  const isImageOnlyBubble =
    attachments.length > 0 && documentAttachments.length === 0 && !hasTextContent

  return (
    <div className={`${styles.wrapper} ${isUser ? styles.userWrapper : styles.assistantWrapper} ${readOnly ? styles.readOnly : ''}`}>
      <div className={styles.content}>
        {!isUser && !message.task && <ProjectCommandPanel message={message} />}
        {!isUser && !message.task && message.isStreaming && !hasProjectActivity(message) &&
          <ReplyProgress message={message} hasText={hasTextContent} />}

        {message.task && (
          <TaskMessagePanel task={message.task} />
        )}

        {/* 消息内容 */}
        {isUser && (
          <>
            {attachments.map(attachment => (
              <div key={attachment.id} className={`${styles.bubble} ${styles.userBubble} ${styles.imageOnlyBubble}`}>
                <AttachmentGallery attachments={[attachment]} onReuse={onAttachmentsReuse} />
              </div>
            ))}
            {(hasTextContent || documentAttachments.length > 0) && (
              <div className={`${styles.bubble} ${styles.userBubble}`}>
                <DocumentAttachmentList documents={documentAttachments} />
                {hasTextContent && <pre className={styles.userText}>{message.content}</pre>}
              </div>
            )}
          </>
        )}
        {!isUser && (hasTextContent || attachments.length > 0 || message.isError) && (
        <div
          className={`${styles.bubble} ${styles.aiBubble} ${isImageOnlyBubble ? styles.imageOnlyBubble : ''}`}
        >
          {!showReplyBody ? (
            <AttachmentGallery attachments={attachments} onReuse={onAttachmentsReuse} />
          ) : message.isStreaming ? (
            <>
              <AttachmentGallery attachments={attachments} onReuse={onAttachmentsReuse} />
              <pre className={styles.assistantText}>
                {displayContent || ' '}
                <span ref={cursorRef} className={styles.cursor} />
              </pre>
            </>
          ) : (
            <div className="markdown-body">
              <AttachmentGallery attachments={attachments} onReuse={onAttachmentsReuse} />
              <CitationContext.Provider value={citationContext}>
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                urlTransform={(href) => preserveMarkdownHref(href)}
                components={{
                  img({ src = '', alt = '', ...props }) {
                    return (
                      <button
                        type="button"
                        className={styles.markdownImageButton}
                        onClick={() => setActiveMarkdownImage({ src, alt })}
                      >
                        <img
                          src={src}
                          alt={alt}
                          className={styles.markdownImage}
                          {...props}
                        />
                      </button>
                    )
                  },
                  a({ href, children, ...props }) {
                    return (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(event) => {
                          event.preventDefault()
                          if (href) {
                            if (isLocalFileHref(href)) {
                              void handleOpenLocalPath(decodeLocalFileHref(href))
                              return
                            }
                            window.open(href, '_blank', 'noopener,noreferrer')
                          }
                        }}
                        {...props}
                      >
                        {children}
                      </a>
                    )
                  },
                  pre: MarkdownPre,
                  // 没有 citation 时不能注册 li，react-markdown 会把 undefined 当作组件渲染。
                  ...(citationSources.length ? { li: EvidenceListItem } : {}),
                }}
              >
                {displayContent || ' '}
              </ReactMarkdown>
              </CitationContext.Provider>
            </div>
          )}
          {failure && (
            <div className={styles.errorBubble}>
              <div role="alert" className={styles.errorText}>
                <AppIcon name="activity" size={16} />
                <strong>{failure[0]}</strong>
                <p>{failure[1]}{showReplyBody && ' 已保留收到的正文。'}{retryWithoutTools && !readOnly && ' 仅重试回答时，工具调用会保持关闭。'}</p>
              </div>
              <ErrorDetails diagnostic={diagnostic} />
            </div>
          )}
        </div>
        )}

        {promotedToolResult && (
          <div className={styles.promotedToolCard}>{renderResultPreview(promotedToolResult.toolName, promotedToolResult.result)}</div>
        )}

        {!isUser && <EvidencePanel evidence={evidence} />}
        {!isUser && citationAnchor && evidence && (
          <CitationPopover anchor={citationAnchor} evidence={evidence} onClose={() => setCitationAnchor(null)} />
        )}
        {!isUser && !message.isStreaming && !!message.fileChanges?.length && (
          <CodeChangesCard changes={message.fileChanges} disabled={readOnly} beforeCard={active =>
            onPreviewFile && active.filter(change => previewKindOf(change.relativePath)).map(change => (
              <a key={change.id} className={styles.answerPreview} href="#preview" onClick={event => {
                event.preventDefault()
                onPreviewFile(change)
              }}>预览 {change.relativePath}</a>
            ))
          } />
        )}

        {!isUser && reply.truncated && <div className={styles.stoppedNotice} role="status">{truncatedReplyNotice}</div>}
        {!isUser && message.isStopped && !message.isStreaming && (
          <div className={styles.stoppedNotice}>已停止生成</div>
        )}

        <div className={`${styles.responseFooter} ${isUser ? styles.userFooter : ''}`}>
          {!isUser && !message.isStreaming && <ResponseDetails message={message} />}

          {!isEditing && !readOnly && !message.isStreaming && (
            <div className={styles.actions}>
              <button type="button" className={styles.actionBtn} title="复制消息" aria-label="复制消息"
                onClick={() => onCopy(isUser ? message : { ...message, content: showReplyBody ? stripToolMarkup(visibleReply) : diagnostic })}>
                <CopyIcon />
              </button>
              {isUser && isLast && (
                <button type="button" className={styles.actionBtn} onClick={() => { setDraft(message.content); setIsEditing(true) }} disabled={isLoading} title="编辑消息" aria-label="编辑消息">
                  <EditIcon />
                </button>
              )}
              {!isUser && !message.task && (
                <button type="button" className={`${styles.actionBtn} ${styles.retryBtn}`} onClick={() => onRegenerate(message.id)} disabled={isLoading}
                  title={retryWithoutTools ? '重新生成回答，工具保持关闭' : '使用当前模型重试'}>
                  <AppIcon name="refresh" size={14} />
                  {retryWithoutTools ? '仅重试回答' : '重试'}
                </button>
              )}
            </div>
          )}
        </div>

        {false && activeMarkdownImage && (
          <div
            className={styles.imageLightbox}
            role="dialog"
            aria-modal="true"
            onClick={() => setActiveMarkdownImage(null)}
          >
            <button
              type="button"
              className={styles.imageLightboxClose}
              onClick={() => setActiveMarkdownImage(null)}
              aria-label="关闭大图预览"
            >
              ×
            </button>
            <div
              className={styles.imageLightboxInner}
              onClick={(event) => event.stopPropagation()}
            >
              <img
                className={styles.imageLightboxImage}
                src={activeMarkdownImage?.src ?? ''}
                alt={activeMarkdownImage?.alt ?? ''}
              />
            </div>
          </div>
        )}
        <ImagePreviewDialog
          image={activeMarkdownImage}
          onClose={() => setActiveMarkdownImage(null)}
        />
      </div>
    </div>
  )
}

export default React.memo(MessageBubble)
