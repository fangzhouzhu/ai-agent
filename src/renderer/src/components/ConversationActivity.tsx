import React, { useState } from 'react'
import type { CodeChange } from '../../../preload'
import { stripPrivateReasoning } from '../../../shared/assistantText'
import type { Message } from '../types/conversation'
import {
  elapsedLabel, stripToolMarkup, toolRunState, toolTarget,
  type ActivityItem, type replyActivity,
} from '../messagePresentation'
import AppIcon from './AppIcon'
import { StableMarkdown } from './StreamingMarkdown'
import ProjectCommandPanel, { CommandOutput, projectRun, readCommandResult, type ProjectRun } from './ProjectCommandPanel'
import styles from './ConversationActivity.module.css'

type Props = {
  message: Message
  onPreviewFile?: (change: CodeChange) => void
  activity: ReturnType<typeof replyActivity>
  duration?: number
  hasText: boolean
  projectMode: boolean
  awaitingApproval?: boolean
  children?: React.ReactNode
}

const toolLabels: Record<string, string> = {
  get_current_time: '当前时间',
  web_search: '联网搜索',
  fetch_url: '网页抓取',
  calculator: '计算器',
  unit_convert: '单位换算',
  read_file: '读取文件',
  write_file: '写入文件',
  list_directory: '目录列表',
  delete_file: '删除文件',
  search_files: '搜索文件',
  search_file_content: '搜索内容',
  replace_in_file: '修改文件',
  replace_regex_in_file: '正则替换',
  append_file: '追加内容',
  insert_into_file: '插入内容',
  read_json: '读取 JSON',
  write_json: '写入 JSON',
  read_csv: '读取 CSV',
  create_directory: '创建目录',
  path_stat: '文件信息',
  file_exists: '检查路径',
}

function describeOperation(run: NonNullable<ActivityItem['run']>, streaming: boolean) {
  const input = run.input as { attempt?: number; limit?: number; query?: string } | undefined
  if (run.toolName === 'presentation_progress') return { label: (run.input as {text:string}).text, target:'', status:'note' }
  if (run.toolName === 'model_retry') {
    return { label: `重试模型请求（${input?.attempt}/${input?.limit}）`, target: '', status: 'note' }
  }
  if (run.toolName === 'model_without_tools') {
    return { label: '模型不支持工具调用，改用普通请求', target: '', status: 'note' }
  }
  const target = toolTarget(run.input) || (typeof input?.query === 'string' ? input.query : '')
  return { label: toolLabels[run.toolName] ?? run.toolName, target, status: toolRunState(run.result, streaming) }
}

type Operation = ReturnType<typeof describeOperation>
type Row = { index: number; note: string } | { index: number; steps: ProjectRun[] }
  | { index: number; operation: Operation; result?: string }

function groupSteps(items: ActivityItem[], streaming: boolean) {
  const rows: Row[] = []
  const runs: ProjectRun[] = []
  for (const { run, index, note } of items) {
    if (!run) {
      rows.push({ index, note })
      continue
    }
    const step = projectRun(run, index)
    if (!step) {
      rows.push({ index, operation: describeOperation(run, streaming), result: run.result })
      continue
    }
    runs.push(step)
    const previous = rows.at(-1)
    if (previous && 'steps' in previous && previous.steps[0].phase === step.phase
      && previous.steps[0].input?.operation !== 'verify_changes' && step.input?.operation !== 'verify_changes') {
      previous.steps.push(step)
    } else {
      rows.push({ index, steps: [step] })
    }
  }
  return { rows, runs }
}

function ToolOutput({ output }: { output: string }) {
  const ref = React.useRef<HTMLPreElement>(null)
  const [more, setMore] = useState(false)
  React.useLayoutEffect(() => {
    const node = ref.current!
    const update = () => setMore(node.scrollHeight > node.clientHeight + node.scrollTop + 1)
    const observer = new ResizeObserver(update)
    observer.observe(node)
    node.addEventListener('scroll', update)
    return () => { observer.disconnect(); node.removeEventListener('scroll', update) }
  }, [output])
  return <>
    <pre ref={ref} tabIndex={0} className={styles.output} aria-label="工具结果">{output}</pre>
    {more && <small>向下滚动查看更多输出</small>}
  </>
}

function ToolRow({ operation: { label, target, status }, result }: { operation: Operation; result?: string }) {
  const output = result && stripToolMarkup(stripPrivateReasoning(result))
  const state = status === 'failed' ? '失败' : status === 'cancelled' ? '已取消' : status === 'missing' ? '未记录结果'
    : status === 'pending' ? '进行中' : status === 'returned' ? '已完成' : ''
  const heading = <>
    <AppIcon name={status === 'note' ? 'refresh' : 'code'} size={15} />
    <span className={styles.label} title={target}>{label}{target && <> <bdi>{target}</bdi></>}</span>
    {state && <span className={status === 'failed' ? styles.failure : undefined}>{state}</span>}
  </>
  if (!output || status === 'note') return <div className={styles.tool}>{heading}</div>
  return <details className={styles.action}>
    <summary>{heading}<AppIcon name="chevronRight" size={13} /></summary>
    {label === '联网搜索' && status === 'failed' && <p>未取得搜索结果。可换用更具体的关键词或提供原文链接。</p>}
    <ToolOutput output={output} />
  </details>
}

function stepLabel(run: ProjectRun) {
  const target = [run.label, run.range].filter(Boolean).join(' ')
  const done = run.result?.status === 'completed'
  if (run.input?.operation === 'verify_changes') return (done ? '已检查 ' : '检查 ') + (target || '文件变更')
  if (run.input?.operation === 'write_file' && run.input.command === 'create_file') return (done ? '已创建 ' : '创建 ') + target
  if (run.phase === 'terminal' || run.input?.operation === 'verify_command') {
    if (run.command?.startsWith('verify_html ')) return (done ? '已检查页面布局' : '检查页面布局')
    return (done ? '已运行 ' : '运行 ') + (run.command || target)
  }
  return (done ? '已' : '') + run.operation.title + ' ' + (target === '项目根目录' ? '工作目录' : target)
}

function ActionRow({ steps, message }: { steps: ProjectRun[]; message: Message }) {
  const first = steps[0]
  const multiple = steps.length > 1
  const pending = steps.some(step => !step.result)
  const failed = steps.filter(step => step.result?.status === 'failed').length
  const state = failed ? (multiple ? failed + ' 项失败' : '失败')
    : steps.some(step => step.result?.status === 'cancelled') ? '已取消'
    : !pending ? '' : message.isStreaming ? '进行中' : message.isStopped ? '已停止' : '未记录结果'
  const label = !multiple ? stepLabel(first)
    : first.phase === 'verify' ? '检查生成结果（' + steps.length + ' 项）'
    : first.phase === 'terminal' ? (pending ? '执行 ' : '执行了 ') + steps.length + ' 条命令'
    : first.phase === 'inspect' ? '查看文件（' + steps.length + ' 项）' : '处理文件（' + steps.length + ' 项）'
  return <details className={styles.action}>
    <summary>
      <AppIcon name={first.phase === 'terminal' ? 'terminal' : first.operation.icon} size={15} />
      <span className={styles.label} title={label}>{label}</span>
      {state && <span className={failed ? styles.failure : undefined}>{state}</span>}
      <AppIcon name="chevronRight" size={13} />
    </summary>
    <div className={styles.indent}>
      {multiple ? steps.map(step => <ActionRow key={step.index} steps={[step]} message={message} />)
        : <>
          {first.input?.notice && <p>{first.input.notice}</p>}
          <CommandOutput command={first.command} result={first.result} />
        </>}
    </div>
  </details>
}

function LayoutPreview({ message, onPreviewFile }: Pick<Props, 'message' | 'onPreviewFile'>) {
  const images = message.layoutPreview?.images
  if (!images?.length) return null
  return <details className={styles.action} open>
    <summary><AppIcon name="image" size={15} />已预览 {images.length} 张静态布局图<AppIcon name="chevronRight" size={13} /></summary>
    <div className={styles.indent}>
      {images.map(({ path, src }) => {
        const change = message.fileChanges?.find(file => file.relativePath === path && !file.reverted)
        const image = <img src={src} alt={path + ' 静态布局'} />
        return change && onPreviewFile
          ? <button key={path} type="button" aria-label={'预览 ' + path} onClick={() => onPreviewFile(change)}>{image}</button>
          : <React.Fragment key={path}>{image}</React.Fragment>
      })}
    </div>
  </details>
}

function runningStatus({ activity: { model }, hasText }: Props, rows: Row[]) {
  if (model?.phase?.startsWith('连接重试')) return model.phase
  if (model?.finalizing) return '正在整理结果'
  const latest = rows.at(-1)
  if (latest && 'steps' in latest) {
    const pending = latest.steps.find(step => !step.result)
    if (pending) return '正在' + pending.operation.title
  }
  if (latest && 'operation' in latest) {
    const { status, label, target } = latest.operation
    if (status === 'note') return label
    if (status === 'pending') return '正在执行 ' + label + (target ? ' ' + target : '')
  }
  if (hasText) return '正在回复'
  if (model?.phase === '正在准备操作') return model.phase
  if (model) return '正在思考'
  return rows.length ? '正在整理工具结果' : '正在等待模型响应'
}

function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span>已用时 {elapsedLabel(Math.max(0, now - start))}</span>
}

export default function ConversationActivity(props: Props) {
  const { message, activity, duration, onPreviewFile, projectMode, children } = props
  const { model, modelResult, items } = activity
  const streaming = Boolean(message.isStreaming)
  const panel = React.useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)
  React.useLayoutEffect(() => {
    // Move focus out of the timeline before the finished reply unmounts it.
    if (!streaming && panel.current?.contains(document.activeElement)) {
      panel.current.querySelector('summary')?.focus({ preventScroll: true })
    }
    setOpen(false)
  }, [streaming])
  const hasDetails = Boolean(children || items.length)
  const expanded = hasDetails && open
  const { rows, runs } = groupSteps(streaming || expanded ? items : [], streaming)
  const outcome = !streaming && !message.isError && !message.isStopped && modelResult
    ? readCommandResult(modelResult).taskStatus : undefined
  const heading = <>
    {streaming && <span className={styles.status} role="status">{props.awaitingApproval ? '等待你审批' : runningStatus(props, rows)}</span>}
    {streaming && message.createdAt != null && <Elapsed start={message.createdAt} />}
    {outcome === 'partial' && (expanded || !hasDetails) && <span className={styles.partial}>部分完成</span>}
    {children && <span>任务记录</span>}
    {!children && hasDetails && !streaming && <span>{duration === undefined ? '过程记录' : '用时 ' + elapsedLabel(duration)}</span>}
  </>
  if (!hasDetails) {
    if (!streaming && outcome !== 'partial') return null
    return <div className={styles.heading}>{heading}</div>
  }
  return <details ref={panel} className={styles.activity} open={expanded} aria-label="回答过程" onKeyDown={event => {
    if (event.key !== 'Escape') return
    const current = (event.target as HTMLElement).closest('details[open]')
    if (!current || !event.currentTarget.contains(current)) return
    event.stopPropagation()
    if (current === event.currentTarget) setOpen(false)
    else current.removeAttribute('open')
    current.querySelector('summary')?.focus()
  }}>
    <summary className={styles.heading} onClick={event => {
      event.preventDefault()
      setOpen(!expanded)
    }}>
      {heading}
      <AppIcon name="chevronRight" size={14} className={styles.toggle} />
    </summary>
    {expanded && (children ?? <div className={styles.timeline} role="group" aria-label="执行过程">
      {rows.map(row => {
        if ('note' in row) return <div key={'note-' + row.index} className={styles.note}><StableMarkdown text={row.note} /></div>
        if ('operation' in row) return <ToolRow key={row.index} operation={row.operation} result={row.result} />
        return <React.Fragment key={row.index}>
          <ActionRow steps={row.steps} message={message} />
          {row.index === message.layoutPreview?.index && <LayoutPreview message={message} onPreviewFile={onPreviewFile} />}
        </React.Fragment>
      })}
      {projectMode && runs.length > 1 && <div className={styles.index}>
        <ProjectCommandPanel message={message} runs={runs} />
        {!!model?.filesRead && <span>已读 {model.filesRead} 个文件</span>}
        {!!model?.reusedReads && <span>复用 {model.reusedReads} 次</span>}
      </div>}
    </div>)}
  </details>
}
