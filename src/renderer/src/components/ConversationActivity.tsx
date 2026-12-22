import React from 'react'
import type { CodeChange } from '../../../preload'
import { stripPrivateReasoning } from '../../../shared/assistantText'
import { stripProjectToolMarkup } from '../../../shared/projectToolMarkup'
import type { Message } from '../types/conversation'
import { pairToolRuns } from '../messagePresentation'
import AppIcon from './AppIcon'
import { CommandOutput, ProjectFiles, projectRun, type ProjectRun } from './ProjectCommandPanel'
import styles from './ConversationActivity.module.css'

type Props = { message: Message; onPreviewFile?: (change: CodeChange) => void }
type Group = { note: string; steps: ProjectRun[] }

function publicText(value?: string) {
  return stripProjectToolMarkup(stripPrivateReasoning(value ?? '')).split(/<tool_call>|<arg_(?:key|value)>/i, 1)[0].trim()
}

function groupSteps(runs: ProjectRun[]) {
  const groups: Group[] = []
  let lastNote = ''
  for (const run of runs) {
    const previous = groups.at(-1)
    const note = publicText(run.input?.note)
    const nextNote = note !== lastNote ? note : ''
    const last = previous?.steps.at(-1)
    // Only combine consecutive related actions. A new explanation starts its own section.
    if (previous && !nextNote && last?.phase === run.phase && last.input?.operation !== 'verify_changes'
      && run.input?.operation !== 'verify_changes') previous.steps.push(run)
    else groups.push({ note: nextNote, steps: [run] })
    if (note) lastNote = note
  }
  return groups
}

function stepLabel(run: ProjectRun, nested: boolean) {
  const target = run.label ?? ''
  const done = run.result?.status === 'completed'
  if (run.input?.operation === 'verify_changes') return done ? '已检查 ' + target : '检查 ' + target
  if (run.input?.operation === 'write_file' && run.input.command === 'create_file') return (done ? '已创建 ' : '创建 ') + target
  if (run.phase === 'terminal' || run.input?.operation === 'verify_command') {
    if (nested) return (done ? '已运行 ' : '运行 ') + (run.command || target)
    if (run.command?.startsWith('verify_html ')) return (done ? '已检查页面布局' : '检查页面布局')
    return done ? '执行了一条命令' : '执行命令'
  }
  return (done ? '已' : '') + run.operation.title + ' ' + (target === '项目根目录' ? '工作目录' : target)
}

function ActionRow({ steps, message, nested = false }: { steps: ProjectRun[]; message: Message; nested?: boolean }) {
  const first = steps[0]
  const multiple = steps.length > 1
  const pending = steps.some(step => !step.result)
  const failed = steps.filter(step => step.result?.status === 'failed').length
  const state = failed ? (multiple ? failed + ' 项失败' : '失败')
    : steps.some(step => step.result?.status === 'cancelled') ? '已取消'
    : !pending ? '' : message.isStreaming ? '进行中' : message.isStopped ? '已停止' : '未记录结果'
  const label = !multiple ? stepLabel(first, nested)
    : first.phase === 'verify' ? '检查生成结果（' + steps.length + ' 项）'
    : first.phase === 'terminal' ? (pending ? '执行 ' : '执行了 ') + steps.length + ' 条命令'
    : first.phase === 'inspect' ? '查看文件（' + steps.length + ' 项）' : '处理文件（' + steps.length + ' 项）'
  return <details className={styles.action}>
    <summary>
      <AppIcon name="terminal" size={15} />
      <span className={styles.label} title={label}>{label}</span>
      {state && <span className={failed ? styles.failure : undefined}>{state}</span>}
      <AppIcon name="chevronRight" size={13} />
    </summary>
    <div className={styles.indent}>
      {multiple ? steps.map(step => <ActionRow key={step.index} steps={[step]} message={message} nested />)
        : <>
          {first.input?.notice && <p>{first.input.notice}</p>}
          <CommandOutput command={first.command} result={first.result} />
        </>}
    </div>
  </details>
}

function LayoutPreview({ message, onPreviewFile }: Props) {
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

export default function ConversationActivity({ message, onPreviewFile }: Props) {
  const activity = pairToolRuns(message.toolCalls ?? [], message.toolResults ?? [])
  const runs = activity.map(projectRun).filter(run => run !== undefined)
  const last = activity.at(-1)
  const model = last?.toolName === 'project_model_round' && last.result === undefined
    ? last.input as { preview?: string; finalizing?: boolean; phase?: string } : undefined
  const waiting = message.isStreaming && !message.content && !runs.some(run => !run.result)
  const draft = waiting && publicText(model?.preview)
  const status = model?.finalizing ? '正在整理结果' : model?.phase?.startsWith('连接重试') ? model.phase : '正在思考'
  return <div className={styles.activity} role="group" aria-label="执行过程" onKeyDown={event => {
    if (event.key !== 'Escape') return
    const expanded = (event.target as HTMLElement).closest('details[open]')
    if (!expanded || !event.currentTarget.contains(expanded)) return
    event.stopPropagation()
    expanded.removeAttribute('open')
    expanded.querySelector('summary')?.focus()
  }}>
    {groupSteps(runs).map(({ note, steps }) => <React.Fragment key={steps[0].index}>
      {note && <p>{note}</p>}
      <ActionRow steps={steps} message={message} />
      {steps[0].index === message.layoutPreview?.index && <LayoutPreview message={message} onPreviewFile={onPreviewFile} />}
    </React.Fragment>)}
    {draft && <p>{draft}</p>}
    {waiting && <span role="status">{status}</span>}
    {!message.isStreaming && !message.fileChanges?.length && <ProjectFiles runs={runs} />}
  </div>
}
