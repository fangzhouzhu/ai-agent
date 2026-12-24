import { UIMessage, OpenUISurface } from './OpenUISurface'
import { withMessageBlocks } from './MessageBlocks'
import type { PreviewTarget } from '../../../shared/preview'
import { taskOutcome } from '../taskOutcome'
import { FormTextarea } from './FormField'
import React, { useRef } from 'react'
import StreamingMarkdown from './StreamingMarkdown'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism'
import type { DocumentAttachment, ImageAttachment } from '../../../preload'
import type { EvidenceSource } from '../../../shared/evidence'
import { hasRecordedActions, shouldRetryWithoutTools, type Message } from '../types/conversation'
import type { ReactNode } from 'react'
import styles from './MessageBubble.module.css'
import AppMenu, { type AppMenuItem } from './AppMenu'
import AppIcon from './AppIcon'
import CodeChangesCard from './CodeChangesCard'
import ConversationActivity from './ConversationActivity'
import { projectOutputPaths } from './ProjectCommandPanel'
import PresentationCard from './PresentationCard'
import ArtifactCard from './ArtifactCard'
import { pathKey } from '../../../shared/preview'
import { splitTruncatedReply, stripPrivateReasoning, truncatedReplyNotice } from '../../../shared/assistantText'
import { lacksToolSupport, lacksModelCredit } from '../../../shared/modelErrors'
import EvidencePanel, { CitationContext, CitationPopover, EvidenceListItem, sourceKey, type CitationAnchor } from './EvidencePanel'
import { elapsedLabel, replyDuration, replyActivity, stripToolMarkup } from '../messagePresentation'

interface Props {
  message: Message
  isLoading: boolean
  isLast: boolean
  projectMode?: boolean
  readOnly?: boolean
  onCopy: (message: Message) => void
  onStreamLayout?: () => void
  onEdit: (messageId: string, content: string) => void | Promise<void | boolean>
  onRegenerate: (messageId: string) => void
  onCheckpoint?: (command: '/resume' | '/checkpoint' | '/discard') => void
  onAttachmentsReuse?: (attachments: ImageAttachment[]) => void
  onPreviewFile?: (change: PreviewTarget) => void
}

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
function localPath(href: string) {
  try {
    if (href.startsWith('localfile://')) return decodeURIComponent(href.slice(12))
    if (href.startsWith('file:///')) return decodeURIComponent(href.slice(7)).replace(/^\/([A-Za-z]:)/, '$1')
    if (/^(?:[a-z]:[\\/]|\/(?!\/))/i.test(href)) return decodeURIComponent(href)
  } catch { /* A malformed path must not be opened. */ }
}

function matchingOutput(reference: string, outputs: string[]) {
  const key = pathKey(localPath(reference) || reference)
  const matches = outputs.filter(path => {
    const full = pathKey(path)
    return full === key || full.endsWith('/' + (/^[a-z]:\//.test(full) ? key.toLowerCase() : key))
  })
  return matches.length === 1 ? matches[0] : undefined
}

// Only remove standalone delivery instructions for known files. Preserve fenced examples and prose.
function presentFiles(text: string, outputs: string[]) {
  let fence = ''
  return text.split('\n').map(line => {
    const marker = /^\s*(```+|~~~+)/.exec(line)?.[1]
    if (marker || fence) {
      if (!fence) fence = marker!
      else if (marker?.startsWith(fence)) fence = ''
      return line
    }
    if (outputs.length && !/^ {4}/.test(line)) {
      const plain = line.replace(/\[([^\]]*)\]\(([^)]+)\)/g, (match, _label, url) => matchingOutput(url, outputs) || match)
        .replace(/[`*]/g, '').trim()
      const ref = plain.replace(/^(?:[-+]\s+)?(?:📄\s*)?(?:(?:新文件|文件|生成文件|文件路径|已生成)\s*[：:]?\s*|(?:请)?(?:直接)?(?:双击|点击|单击)\s*)?/, '')
        .replace(/\s*(?:[，,]?可直接双击打开|即可(?:查看|打开|预览)(?:新作品|作品|效果)?|查看作品)?[。！!]?$/, '').trim()
      if (ref && matchingOutput(ref, outputs)) return ''
      if (/双击/.test(line) && outputs.some(path => line.includes(path.split(/[\\/]/).pop()!))) {
        return line.replace(/[，,]\s*(?:可|可以)?(?:直接)?双击(?:打开|查看|预览)(?:文件|新作品|作品)?(?=[。！!]|$)/g, '')
      }
    }
    return line.replace(/(^|[\s：:])([A-Za-z]:[\\/][^\s，,。\n\r]+\.(?:pdf|pptx|txt|md|html?|svg|png|jpe?g))(?=$|[\s，,。])/gi,
      (match, prefix, path) => matchingOutput(path, outputs) ? match : prefix + '[' + path + '](localfile://' + encodeURIComponent(path) + ')')
  }).join('\n')
}

function preserveMarkdownHref(href: string): string {
  return href
}

async function handleOpenLocalPath(filePath: string): Promise<void> {
  const openError = await window.electronAPI.openPath(filePath)
  if (!openError) return

  const revealError = await window.electronAPI.revealInFolder(filePath)
  if (!revealError) return

  window.alert(`打开文件失败：${openError}\n定位文件失败：${revealError}`)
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

const TaskMessagePanel: React.FC<{
  task: NonNullable<Message['task']>
  history?: boolean
  onPreviewFile?: (target: PreviewTarget) => void
}> = ({ task, history, onPreviewFile }) => {
  const [expandedSteps, setExpandedSteps] = React.useState<Record<string, boolean>>({})
  const [isStepListExpanded, setIsStepListExpanded] = React.useState(true)
  const [isSubmitting, setIsSubmitting] = React.useState(false)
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
              {taskOutcome(task) ?? TASK_STATUS_LABELS[task.status]}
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
        <div className={styles.taskEmptyState}>{history ? '没有记录执行步骤' : '任务已创建，等待执行明细同步…'}</div>
      ) : (
        <>
          {!history && <button
            type="button"
            className={styles.taskSectionToggle}
            onClick={() => setIsStepListExpanded((prev) => !prev)}
            aria-expanded={isStepListExpanded}
          >
            <span>执行计划与过程</span>
            <span className={styles.taskSectionToggleIcon}>{isStepListExpanded ? '▲' : '▼'}</span>
          </button>}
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
                  aria-expanded={hasDetail ? expanded : undefined}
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
              onClick={() => onPreviewFile ? onPreviewFile({ filePath }) : void handleOpenLocalPath(filePath)}
            >
              {onPreviewFile ? '查看文件' : '打开文件'}：{filePath}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ContextSummary({ context, model, skill, toolCount }: {
  context?: import('../../../shared/replyVersion').ReplyContext
  model?: string; skill?: string; toolCount?: number
}) {
  if (!context) return null
  return <details className={styles.skillStatus}>
    <summary>回答上下文</summary>
    <div>模型 · {model}　历史消息 · {context.historyCount} 条</div>
    <div>附件 · {context.attachments.join('、') || '无'}</div>
    <div>知识库 · {context.knowledge.join('、') || '无'}</div>
    <div>技能 · {skill || '无'}　工具调用 · {toolCount ?? 0} 次</div>
    <div>Trace ID · {context.traceId}</div>
  </details>
}

const nativeUI = /^\s*root\s*=\s*Stack\s*\(/
const versionComponents = {
  pre: withMessageBlocks(({ children }) => <pre>{children}</pre>),
  a: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  img: () => null,
}

function SavedReply({ message, onCopy, index }: Pick<Props, 'message' | 'onCopy'> & { index: number }) {
  const version = message.versions![index]
  const [expanded, setExpanded] = React.useState(false)
  const interactive = nativeUI.test(version.content) || /^ {0,3}(?:\x60{3,}|~{3,})\s*(?:openui(?:-lang)?|sage-ui)\s*$/im.test(version.content)
  return <details className={styles.versions} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>{new Date(version.savedAt).toLocaleString('zh-CN')} · {version.prompt.slice(0, 40)}</summary>
    <div className={styles.checkpointActions}>
      <span>{version.model}</span>
      <CopyMessage onCopy={() => onCopy({ ...message, content: version.content })} />
    </div>
    <ContextSummary {...version} />
    <div className={styles.versionText} tabIndex={0}><strong>原问题</strong><p>{version.prompt}</p><strong>原回复</strong>
      {!interactive ? <p>{version.content}</p> : expanded && <UIMessage.Provider key={index} value={{ id: message.id, openUIState: message.openUIState, version: index }}>
        <div className="markdown-body">
          {nativeUI.test(version.content) ? <OpenUISurface code={version.content} />
            : <ReactMarkdown remarkPlugins={[remarkGfm]} components={versionComponents}>{version.content}</ReactMarkdown>}
        </div>
      </UIMessage.Provider>}
    </div>
  </details>
}

function CopyMessage({ onCopy }: { onCopy: () => void }) {
  const [feedback, setFeedback] = React.useState('')
  React.useEffect(() => {
    if (!feedback) return
    const id = window.setTimeout(() => setFeedback(''), 2000)
    return () => window.clearTimeout(id)
  }, [feedback])
  return <>
    <button type="button" className={styles.actionBtn} title={feedback || '复制消息'} aria-label="复制消息"
      onClick={async () => {
        try {
          await onCopy()
          setFeedback('已复制')
        } catch {
          setFeedback('复制失败，请重试')
        }
      }}>
      <AppIcon name={feedback === '已复制' ? 'check' : 'copy'} size={16} />
    </button>
    {feedback && <span className={styles.copyFeedback} role="status">{feedback}</span>}
  </>
}

const codeTheme = { ...oneDark, comment: { color: '#a0acbf', fontStyle: 'italic' } }

const MarkdownPre = withMessageBlocks(({ node, children }) => {
  const element = node?.children[0]
  if (element?.type !== 'element' || element.tagName !== 'code') return <pre>{children}</pre>
  const text = element.children[0]
  const classes = element.properties.className
  const language = Array.isArray(classes) ? classes.find(name => String(name).startsWith('language-')) : undefined
  if (!language || text?.type !== 'text') return <pre>{children}</pre>
  return <CodeBlockWithCopy language={String(language).slice(9)} code={text.value.replace(/\n$/, '')} />
})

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
  if (/当前对话正在生成中/.test(text))
    return ['上一轮回复仍在生成', '请等上一轮结束后重试。已有回答可在历史版本中查看。']
  if (/不支持图片输入|(?:unsupported|not support|does not support).{0,60}(?:image|vision)|(?:image_url|image input|vision).{0,60}(?:unsupported|not supported)/i.test(text))
    return ['当前模型不支持图片输入', '切换到支持视觉输入的模型，或移除图片后重试。']
  if (/附件已失效或无法读取/.test(text))
    return ['附件无法读取', '请移除失效附件，重新选择文件后再发送。']
  if (/连接模型服务超时/.test(text))
    return ['连接模型服务超时', '请检查网络、代理和模型服务地址。']
  if (/等待模型首包超时|等待模型首个响应超时/.test(text))
    return ['等待模型响应超时', '模型未及时开始输出，请稍后重试或切换模型。']
  if (/单次模型请求 超时/.test(text))
    return ['模型回复已达 30 分钟上限', '可以继续回答，或将问题拆分后重试。']
  if (/模型流式读取空闲超时/.test(text))
    return ['模型输出超时', '生成期间长时间没有新输出，可以继续回答或重试。']
  if (/模型连接在输出完成前中断|ChatGPT 流未完成/.test(text))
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
  if (/超时|timed? ?out/i.test(text))
    return ['请求超时', '请稍后重试，或缩短输入后再试。']
  if (/fetch failed|econnrefused|连接失败/i.test(text))
    return ['模型服务连接失败', '请检查本地服务是否已启动，或确认网络和服务地址。']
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
  projectMode = false,
  readOnly = false,
  onCopy,
  onStreamLayout,
  onEdit,
  onRegenerate,
  onCheckpoint,
  onAttachmentsReuse,
  onPreviewFile,
}) => {
  const taskActive = message.task && !['completed', 'failed', 'cancelled'].includes(message.task.status)
  const created = message.createdAt == null ? null : new Date(message.createdAt)
  const isUser = message.role === 'user'
  const editInputRef = useRef<HTMLTextAreaElement>(null)
  const [anchor, setAnchor] = React.useState<HTMLButtonElement | null>(null)
  const [panel, setPanel] = React.useState<'回答详情' | '历史回答' | '错误详情' | null>(null)
  const more = React.useRef<HTMLButtonElement>(null)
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

  const handleSave = async () => {
    const next = draft.trim()
    if (!next) return
    if (await onEdit(message.id, next) !== false) setIsEditing(false)
  }

  const handleCancelEdit = () => {
    setDraft(message.content)
    setIsEditing(false)
  }

  const outputs = React.useMemo(() => isUser || message.isStreaming || readOnly ? [] : projectOutputPaths(message),
    [message, isUser, readOnly])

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
  const answer = isUser ? visibleReply : stripToolMarkup(visibleReply)
  const activity = !isUser && !taskActive ? replyActivity(message, answer) : null
  const body = answer || activity?.draft || ''
  const displayContent = isUser || message.isStreaming ? body : presentFiles(body, outputs)
  const diagnostic = message.replyError ? stripPrivateReasoning(message.replyError.message) : visibleReply
  const failure = !isUser && (message.isError || /^本轮未成功执行命令。模型未返回/.test(displayContent))
    ? modelFailure(diagnostic) : null
  const retryWithoutTools = shouldRetryWithoutTools(message) || hasRecordedActions(message)
  const hasTextContent = Boolean(displayContent?.trim())
  const showReplyBody = !failure || Boolean(message.replyError && hasTextContent)
  const attachments = message.attachments ?? []
  const documentAttachments = message.documentAttachments ?? []
  const empty = !hasTextContent && !attachments.length && !outputs.length && !message.fileChanges?.length
  const interrupted = message.isStopped || reply.truncated || (failure && showReplyBody && hasTextContent)
  const recovery = interrupted ? '继续回答' : failure || empty ? '重试' : null
  const duration = replyDuration(message)
  const items: AppMenuItem[] = []
  if (message.modelInfo || duration !== undefined) items.push({ label: '回答详情', icon: 'info', onSelect: () => setPanel('回答详情') })
  if (message.versions?.length) items.push({ label: '历史回答', icon: 'history', onSelect: () => setPanel('历史回答') })
  if (failure) items.push({ label: '错误详情', icon: 'alert', onSelect: () => setPanel('错误详情') })
  const rect = anchor?.getBoundingClientRect()
  const closePanel = () => { setPanel(null); more.current?.focus() }
  const isImageOnlyBubble =
    attachments.length > 0 && documentAttachments.length === 0 && !hasTextContent

  return (
    <div className={`${styles.wrapper} ${isUser ? styles.userWrapper : styles.assistantWrapper} ${readOnly ? styles.readOnly : ''}`}>
      <div className={styles.content}>
        {message.task && taskActive && <TaskMessagePanel onPreviewFile={onPreviewFile} task={message.task} />}
        {activity && <ConversationActivity
          key={message.id}
          message={message}
          activity={activity}
          hasText={hasTextContent}
          projectMode={projectMode}
          onPreviewFile={onPreviewFile}
        >
          {message.task && <TaskMessagePanel onPreviewFile={onPreviewFile} task={message.task} history />}
        </ConversationActivity>}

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
          <UIMessage.Provider value={message}>
          {!showReplyBody ? (
            <AttachmentGallery attachments={attachments} onReuse={onAttachmentsReuse} />
          ) : nativeUI.test(displayContent) ? (
            <>
              <AttachmentGallery attachments={attachments} onReuse={onAttachmentsReuse} />
              <OpenUISurface code={displayContent} streaming={message.isStreaming} />
            </>
          ) : message.isStreaming ? (
            <div className="markdown-body">
              <AttachmentGallery attachments={attachments} onReuse={onAttachmentsReuse} />
              <StreamingMarkdown key={message.id} text={displayContent} onLayout={onStreamLayout} />
            </div>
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
                    if (href && matchingOutput(href, outputs)) return <>{children}</>
                    const path = href && localPath(href)
                    if (path) return onPreviewFile
                      ? <button type="button" className={styles.outputLink} onClick={() => onPreviewFile({ filePath: path })}>{children}</button>
                      : <>{children}</>
                    if (!href || !/^(https?:|mailto:)/i.test(href)) return <>{children}</>
                    return (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(event) => {
                          event.preventDefault()
                          if (href) {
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
          </UIMessage.Provider>
          {failure && (
            <div className={styles.errorBubble}>
              <div role="alert" className={styles.errorText}>
                <AppIcon name="activity" size={16} />
                <strong>{failure[0]}</strong>
              </div>
              {readOnly && <ErrorDetails diagnostic={diagnostic} />}
            </div>
          )}
        </div>
        )}

        {!isUser && !readOnly && message.toolResults?.map(({toolName,result},i)=>{
          const path = toolName === 'generate_pptx' && /^PPT 已生成：([^\r\n]+\.pptx)/i.exec(result)?.[1]
          return path ? <PresentationCard key={i} path={path}/> : null
        })}
        {!message.fileChanges?.length && onPreviewFile && outputs.map(path =>
          <ArtifactCard key={path} path={path} onPreview={onPreviewFile} />)}
        {!isUser && <EvidencePanel evidence={evidence} />}
        {!isUser && citationAnchor && evidence && (
          <CitationPopover anchor={citationAnchor} evidence={evidence} onClose={() => setCitationAnchor(null)} />
        )}
        {!isUser && !message.isStreaming && !!message.fileChanges?.length && (
          <CodeChangesCard changes={message.fileChanges} disabled={readOnly}
            onPreviewFile={onPreviewFile}
            thumbnails={message.layoutPreview?.images}
          />
        )}

        {!isUser && !message.isStreaming && !message.isStopped && !failure && !hasTextContent &&
          !attachments.length && !outputs.length && !message.fileChanges?.length && !message.task && !reply.truncated &&
          <p className={styles.emptyReply}>{readOnly ? '未收到回复正文。' : '未收到回复正文，可以重试。'}</p>}
        {!isUser && reply.truncated && <div className={styles.stoppedNotice} role="status">{truncatedReplyNotice}</div>}
        {!isUser && message.isStopped && !message.isStreaming && (
          <div className={styles.stoppedNotice}>已停止生成</div>
        )}
        {projectMode && !isUser && isLast && !isLoading && !readOnly && onCheckpoint && message.checkpoint && (
          <div role="group" aria-label="检查点操作" className={styles.checkpointActions}>
            {message.checkpoint === 'resume' && <button type="button" className={styles.taskActionBtn} onClick={() => onCheckpoint('/resume')}>继续任务</button>}
            <button type="button" className={styles.taskActionBtn} onClick={() => onCheckpoint('/checkpoint')}>查看检查点</button>
            <button type="button" className={styles.taskActionBtn} onClick={() => onCheckpoint('/discard')}>放弃检查点</button>
          </div>
        )}

        {!isUser && !readOnly && !message.isStreaming && !message.task && !message.checkpoint && recovery &&
          <button type="button" className={styles.recover} disabled={isLoading} aria-label={recovery}
            title={retryWithoutTools || interrupted ? '仅补充回答，不重新执行工具' : '使用当前模型重试'}
            onClick={() => onRegenerate(message.id)}>
            <AppIcon name={interrupted ? 'play' : 'refresh'} size={14} />{recovery}
          </button>}
        <div className={`${styles.responseFooter} ${isUser ? styles.userFooter : isLast ? styles.latestReplyFooter : ''}`}>
          {created && Number.isFinite(created.getTime()) && !message.isStreaming && !isEditing && (
            <time className={styles.messageTime} dateTime={created.toISOString()} title={created.toLocaleString('zh-CN')}>
              {created.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
            </time>
          )}
          {!isEditing && !readOnly && !message.isStreaming && (
            <div className={styles.actions}>
              {(isUser || answer || diagnostic) && <CopyMessage
                onCopy={() => onCopy(isUser ? message : { ...message, content: showReplyBody ? answer : diagnostic })}
              />}
              {isUser && isLast && (
                <button type="button" className={styles.actionBtn} onClick={() => { setDraft(message.content); setIsEditing(true) }} disabled={isLoading} title="编辑消息" aria-label="编辑消息">
                  <AppIcon name="editMessage" size={16} />
                </button>
              )}
              {!isUser && items.length > 0 && <button ref={more} type="button" className={styles.actionBtn}
                aria-label="更多回答操作" title="更多回答操作" aria-haspopup="menu" aria-expanded={!!anchor}
                onClick={event => setAnchor(anchor ? null : event.currentTarget)}>
                <AppIcon name="more" size={16} />
              </button>}
              {rect && <AppMenu label="回答操作" position={{ top: rect.bottom + 4, left: rect.left }}
                returnFocusTo={anchor} onClose={() => setAnchor(null)} items={items} />}
            </div>
          )}
        </div>
        {panel && <section className={styles.infoPanel} aria-label={panel} onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); closePanel() }
        }}>
          <header><strong>{panel}</strong>
            <button key={panel} autoFocus type="button" aria-label="关闭回答信息" className={styles.actionBtn} onClick={closePanel}>
              <AppIcon name="close" size={14} />
            </button>
          </header>
          {panel === '回答详情' && <>
            {message.modelInfo?.model && <div>{message.modelInfo.model}</div>}
            {duration !== undefined && <div>用时 {elapsedLabel(duration)}</div>}
            {message.modelInfo?.context && <ContextSummary {...message.modelInfo} toolCount={message.modelInfo.diagnostics?.toolCount} />}
            {message.modelInfo?.skill && <details className={styles.skillStatus}>
              <summary>已使用技能 · {message.modelInfo.skill}</summary>
              {message.modelInfo.skillReason || '根据本轮消息匹配'}
            </details>}
          </>}
          {panel === '历史回答' && message.versions?.map((_, index) =>
            <SavedReply key={index} message={message} onCopy={onCopy} index={index} />).reverse()}
          {panel === '错误详情' && failure && <><p>{failure[1]}</p><pre>{diagnostic}</pre></>}
        </section>}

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
