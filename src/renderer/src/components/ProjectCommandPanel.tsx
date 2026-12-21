import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Message } from '../types/conversation'
import type { ProjectCommandInput, ProjectCommandResult } from '../../../shared/projectCommands'
import { pairToolRuns } from '../messagePresentation'
import AppIcon from './AppIcon'
import styles from './ProjectCommandPanel.module.css'

const statusLabels = { completed: '', failed: '失败', cancelled: '已取消' }

const operations = {
  read_file: { phase: 'inspect', title: '读取', icon: 'document' },
  list_directory: { phase: 'inspect', title: '查看目录', icon: 'folder' },
  search_files: { phase: 'inspect', title: '查找文件', icon: 'search' },
  search_file_content: { phase: 'inspect', title: '搜索内容', icon: 'search' },
  write_file: { phase: 'edit', title: '写入', icon: 'compose' },
  replace_in_file: { phase: 'edit', title: '修改', icon: 'compose' },
  rewrite_file: { phase: 'edit', title: '重写', icon: 'compose' },
  create_directory: { phase: 'edit', title: '创建目录', icon: 'folder' },
  run_project_command: { phase: 'terminal', title: '运行', icon: 'code' },
  run_project_script: { phase: 'terminal', title: '运行脚本', icon: 'code' },
  verify_command: { phase: 'verify', title: '验证', icon: 'code' },
  verify_changes: { phase: 'verify', title: '回读变更文件', icon: 'check' },
  check_html: { phase: 'verify', title: '检查内嵌脚本', icon: 'check' },
} as const

const phases = {
  prepare: { title: '项目概况', icon: 'folder' },
  inspect: { title: '项目探索', icon: 'search' },
  recover: { title: '调整执行方案', icon: 'activity' },
  edit: { title: '文件编辑', icon: 'compose' },
  terminal: { title: '终端命令', icon: 'code' },
  verify: { title: '验证', icon: 'check' },
} as const

function readCommandResult(raw: string): ProjectCommandResult {
  try {
    const result = JSON.parse(raw)
    if (result && Object.hasOwn(statusLabels, result.status)) return result
  } catch {
    // Older records can contain a plain executor error.
  }
  return { status: 'failed', error: raw, output: '', durationMs: NaN }
}

function elapsedLabel(ms?: number) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null
  const seconds = Math.floor(ms / 1000)
  if (seconds >= 60) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
  return seconds ? `${seconds} 秒` : '不到 1 秒'
}

async function openResult(filePath: string, reveal = false) {
  const error = await (reveal ? window.electronAPI.revealInFolder(filePath) : window.electronAPI.openPath(filePath))
  if (error) window.alert(error)
}

function CommandOutput({ command, result }: { command?: string; result?: ProjectCommandResult }) {
  return <>
    {command && <pre className={styles.preview} aria-label="命令">{command}</pre>}
    {result?.fallback === 'powershell' && <p className={styles.exitCode}>已使用 PowerShell 搜索</p>}
    {result?.exitCode != null && <p className={styles.exitCode}>退出码 {result.exitCode}</p>}
    {result?.output && <pre className={styles.preview} tabIndex={0} aria-label="输出">{result.output}</pre>}
    {result?.outputTruncated && <p className={styles.exitCode}>输出已截断</p>}
    {result?.error && <pre className={styles.preview} tabIndex={0} data-failed={result.status === 'failed'} aria-label="错误详情">{result.error}</pre>}
    {result && !result.output && !result.error && <p className={styles.exitCode}>无输出</p>}
  </>
}

function Timer({ startedAt }: { startedAt: number }) {
  const age = () => Math.floor(Math.max(0, Date.now() - startedAt) / 1000)
  const [seconds, setSeconds] = useState(age)
  useEffect(() => {
    const interval = setInterval(() => setSeconds(age()), 1000)
    return () => clearInterval(interval)
  }, [startedAt])
  return <span className={styles.meta} aria-hidden="true">{seconds} 秒</span>
}

export const hasProjectActivity = (message: Message) => message.toolCalls?.some(({ toolName }) =>
  toolName === 'project_model_round' || toolName === 'run_project_command' || toolName === 'run_project_script')

const ProjectCommandPanel: React.FC<{ message: Message }> = ({ message }) => {
  const streaming = Boolean(message.isStreaming)
  const panel = useRef<HTMLDetailsElement>(null)
  const userToggled = useRef(false)
  const activity = pairToolRuns(message.toolCalls ?? [], message.toolResults ?? [])
  const models = activity.filter(run => run.toolName === 'project_model_round')
  const model = models.at(-1)
  const modelInput = model?.input as { phase?: string; startedAt?: number; preview?: string; finalizing?: boolean; filesRead?: number; reusedReads?: number } | undefined
  const pendingModel = streaming && model?.result === undefined ? modelInput : undefined
  const runs = activity.flatMap((run, index) => {
    if (run.toolName !== 'run_project_command' && run.toolName !== 'run_project_script') return []
    const input = run.input as ProjectCommandInput | undefined
    const command = input?.command ?? input?.script
    const legacyOperation = command?.match(/^(read_file|list_directory|search_files|search_file_content|write_file|replace_in_file|create_directory)\s/)?.[1]
    const name = input?.operation ?? legacyOperation ?? run.toolName
    const operation = Object.hasOwn(operations, name) ? operations[name as keyof typeof operations] : operations.run_project_command
    const phase = input?.phase && Object.hasOwn(phases, input.phase) ? input.phase : operation.phase
    const target = input?.target ?? (legacyOperation ? command?.slice(legacyOperation.length + 1) : undefined)
    const result = run.result === undefined ? undefined : readCommandResult(run.result)
    const range = result?.readRange ? '第 ' + result.readRange.start + '–' + result.readRange.end + ' 行'
      : name === 'read_file' ? result?.output?.match(/^文件读取成功[^\n]*?(第 \d+–\d+ 行)/)?.[1] : undefined
    const label = name === 'list_directory' && target === '.' ? '项目根目录' : target || command
    const detailCommand = /^(list_files|read_text|create_file|replace_text)$/.test(command ?? '') && target
      ? command + ' ' + target : command
    return [{ index, input, command: detailCommand, operation, phase, label, range, result }]
  })
  const groups = new Map<keyof typeof phases, typeof runs>()
  for (const run of runs) {
    const steps = groups.get(run.phase)
    if (steps) steps.push(run)
    else groups.set(run.phase, [run])
  }
  const hasDetails = Boolean(runs.length)
  useLayoutEffect(() => {
    const details = panel.current
    if (!details || userToggled.current) return
    const focused = document.activeElement
    if (!details.contains(focused) || focused === details.firstElementChild) details.open = false
  }, [hasDetails, streaming])

  if (!runs.length && (!model || (!streaming && !modelInput?.finalizing && !message.isError && !message.isStopped))) return null

  const activeStep = runs.at(-1)
  const writing = Boolean(message.content || pendingModel?.preview)
  const status = pendingModel?.finalizing ? '正在总结已有结果'
    : writing ? '正在回复' : activeStep && !activeStep.result ? `正在${activeStep.operation.title}`
    : pendingModel?.phase === '处理命令结果' ? '正在分析结果' : pendingModel?.phase ?? '正在整理结果'
  const latest = activeStep?.label?.replace(/^rg\s+(?:--files|-n)\s*/, '')
  const detail = activeStep && latest && !pendingModel?.finalizing && !writing
    ? `${activeStep.result?.status === 'failed' ? '执行失败' : activeStep.result ? '刚刚完成' : '进行中'} · ${activeStep.operation.title} ${latest}`
    : undefined
  const outcome = model?.result && readCommandResult(model.result)
  const panelStatus = streaming ? status : message.isStopped ? '已停止' : message.isError ? '执行中断'
    : outcome && outcome.taskStatus === 'completed' ? '已完成'
    : modelInput?.finalizing || (outcome && outcome.taskStatus === 'partial') ? '部分完成' : '执行记录'
  const failedCount = runs.filter(run => run.result?.status === 'failed').length
  const firstModel = models[0]?.input as { startedAt?: number } | undefined
  const startTimes = [runs[0]?.input?.startedAt, firstModel?.startedAt].filter((time): time is number => Number.isFinite(time))
  const startedAt = startTimes.length ? Math.min(...startTimes) : undefined
  const duration = elapsedLabel(message.durationMs)
  const statusLabel = (result?: ProjectCommandResult) => result ? statusLabels[result.status]
    : streaming ? '进行中' : message.isStopped ? '已停止' : '未记录结果'
  const files = [...new Set(runs.flatMap(run => run.result?.filePath ? [run.result.filePath] : []))]
  const overview = <>
    {streaming ? <span className={styles.spinner} aria-hidden="true" /> : <AppIcon name="history" size={14} />}
    <span role={streaming ? 'status' : undefined}>{panelStatus}</span>
    {streaming && startedAt !== undefined && <Timer startedAt={startedAt} />}
    {!streaming && duration && <span className={styles.meta}>用时 {duration}</span>}
    {!!runs.length && <span className={styles.meta}>{runs.length} 项操作</span>}
    {!!modelInput?.filesRead && <span className={styles.meta}>已读 {modelInput.filesRead} 个文件</span>}
    {!!modelInput?.reusedReads && <span className={styles.meta}>复用 {modelInput.reusedReads} 次</span>}
    {failedCount > 0 && <span className={styles.failure}>{failedCount} 项失败</span>}
  </>
  return (
    <>
      {hasDetails ? (
        <details ref={panel} className={styles.panel} aria-label="项目执行过程">
          <summary className={styles.summary} onClick={() => { userToggled.current = true }}>
            {overview}
            <span className={styles.arrow} aria-hidden="true" />
          </summary>
          <div className={styles.timeline}>
            {[...groups].map(([phase, steps]) => {
              const { title, icon } = phases[phase]
              const failed = steps.filter(step => step.result?.status === 'failed').length
              const pending = streaming && steps.some(step => !step.result)
              return (
                <details key={phase} className={styles.stage}>
                  <summary className={styles.summary}>
                    <AppIcon name={icon} size={14} />
                    <span>{title}</span>
                    <span className={styles.meta}>{steps.length} 项操作</span>
                    {failed > 0 && <span className={styles.failure}>{failed} 项失败</span>}
                    {pending && <span className={styles.meta}>进行中</span>}
                    <span className={styles.arrow} aria-hidden="true" />
                  </summary>
                  <ol className={styles.runs} aria-label={title}>
                    {steps.map(({ index, input, command, operation, label, range, result }) => {
                      const state = statusLabel(result)
                      const note = input?.note?.trim()
                      return (
                        <li key={index}>
                          {note && <p className={styles.note}>{note}</p>}
                          <details className={styles.run}>
                            <summary className={styles.summary}>
                              <AppIcon name={operation.icon} size={14} />
                              <span>{operation.title}</span>
                              {label && <code className={styles.command} title={label}>{label}</code>}
                              {range && <span className={styles.meta}>{range}</span>}
                              {state && <span className={result?.status === 'failed' ? styles.failure : styles.meta}>{state}</span>}
                              <span className={styles.arrow} aria-hidden="true" />
                            </summary>
                            <CommandOutput command={command} result={result} />
                          </details>
                        </li>
                      )
                    })}
                  </ol>
                </details>
              )
            })}
          </div>
        </details>
      ) : <div className={styles.overview}>{overview}</div>}
      {streaming && detail && <div className={styles.current} title={detail}>{detail}</div>}
      {streaming && !message.content && pendingModel?.preview && (
        <p className={styles.draft}>{pendingModel.preview}</p>
      )}
      {!streaming && !message.fileChanges?.length && files.map(filePath => (
        <div key={filePath} className={styles.fileActions}>
          <button type="button" onClick={() => void openResult(filePath)}>打开 {filePath.split(/[\\/]/).at(-1)}</button>
          <button type="button" onClick={() => void openResult(filePath, true)}>打开所在目录</button>
        </div>
      ))}
    </>
  )
}

export default ProjectCommandPanel
