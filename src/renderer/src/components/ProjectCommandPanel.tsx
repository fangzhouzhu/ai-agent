import React, { useEffect, useState } from 'react'
import type { Message } from '../types/conversation'
import type { ProjectCommandInput, ProjectCommandResult } from '../../../shared/projectCommands'
import { pairToolRuns } from '../messagePresentation'
import AppIcon from './AppIcon'
import styles from './ProjectCommandPanel.module.css'

const statusLabels = { completed: '已完成', failed: '失败', cancelled: '已取消' }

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
  verify_command: { phase: 'terminal', title: '验证', icon: 'code' },
  verify_changes: { phase: 'verify', title: '回读变更文件', icon: 'check' },
  check_html: { phase: 'verify', title: '检查内嵌脚本', icon: 'check' },
} as const

const phases = {
  inspect: { active: '查看项目', past: '已查看项目', icon: 'search' },
  edit: { active: '编辑文件', past: '文件编辑', icon: 'compose' },
  terminal: { active: '正在运行命令', past: '终端命令', icon: 'code' },
  verify: { active: '检查变更', past: '变更检查', icon: 'check' },
} as const

function readCommandResult(raw: string): ProjectCommandResult {
  try {
    const result = JSON.parse(raw)
    if (result && Object.hasOwn(statusLabels, result.status)) return result
  } catch {
    // Older records can contain a plain executor error.
  }
  return { status: 'failed', error: raw, output: '', durationMs: 0 }
}

const elapsedLabel = (ms: number) => ms >= 60_000
  ? `${Math.floor(ms / 60_000)} 分 ${Math.floor(ms / 1000) % 60} 秒`
  : ms < 1000 ? `${ms} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`

async function openResult(filePath: string, reveal = false) {
  const error = await (reveal ? window.electronAPI.revealInFolder(filePath) : window.electronAPI.openPath(filePath))
  if (error) window.alert(error)
}

function CommandOutput({ command, result }: { command?: string; result?: ProjectCommandResult }) {
  const native = /^(?:list_files|read_text|create_file|replace_text)$/.test(command ?? '')
  return <>
    {!native && command && <pre className={styles.preview}>{command}</pre>}
    {!native && result?.exitCode != null && <p className={styles.exitCode}>退出码 {result.exitCode}</p>}
    <pre className={styles.preview} data-failed={result?.status === 'failed'}>
      {result ? [result.output, result.error].filter(Boolean).join('\n') || statusLabels[result.status] : '暂无输出'}
    </pre>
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
  const activity = pairToolRuns(message.toolCalls ?? [], message.toolResults ?? [])
  const rounds = activity.flatMap((run, index) => {
    if (run.toolName !== 'project_model_round' || !run.input) return []
    const input = run.input as { phase: string; startedAt: number; characters?: number; preview?: string }
    return [{ ...input, index, result: run.result === undefined ? undefined : readCommandResult(run.result) }]
  })
  const model = rounds.at(-1)
  const pendingModel = streaming && model && !model.result ? model : undefined
  const runs = activity.flatMap((run, index) => {
    if (run.toolName !== 'run_project_command' && run.toolName !== 'run_project_script') return []
    const input = run.input as ProjectCommandInput | undefined
    const command = input?.command ?? input?.script
    const legacyOperation = command?.match(/^(read_file|list_directory|search_files|search_file_content|write_file|replace_in_file|create_directory)\s/)?.[1]
    const name = input?.operation ?? legacyOperation ?? run.toolName
    const operation = Object.hasOwn(operations, name) ? operations[name as keyof typeof operations] : operations.run_project_command
    const target = input?.target ?? (legacyOperation ? command?.slice(legacyOperation.length + 1) : undefined)
    const result = run.result === undefined ? undefined : readCommandResult(run.result)
    const range = name === 'read_file' && result?.output?.match(/^文件读取成功[^\n]*?(第 \d+–\d+ 行)/)?.[1]
    const filename = target?.split(/[\\/]/).filter(Boolean).at(-1)
    const label = name === 'list_directory' && target === '.' ? '项目根目录' : filename ? [filename, range].filter(Boolean).join(' · ') : command
    return [{ index, input, command, operation, label, result }]
  })
  const groups: { phase: keyof typeof phases; runs: typeof runs }[] = []
  for (const run of runs) {
    const last = groups.at(-1)
    const repeatedNote = run.input?.note && run.input.note === last?.runs[0].input?.note
    if (last?.phase === run.operation.phase && (repeatedNote || run.operation.phase === 'inspect' || (!run.input?.note && last.runs.at(-1)!.index === run.index - 1))) last.runs.push(run)
    else groups.push({ phase: run.operation.phase, runs: [run] })
  }
  if (!runs.length && !rounds.length) return null

  const modelMs = rounds.reduce((total, round) => total + (round.result?.durationMs ?? 0), 0)
  const last = runs.at(-1)
  const activeStep = last?.result ? undefined : last
  const checks = runs.filter(run => run.input?.operation === 'verify_changes' || run.input?.operation === 'verify_command')
  const latestCheck = checks.at(-1)
  const verification = latestCheck?.result?.status === 'completed' && !message.isError && !message.isStopped
    ? latestCheck.input?.operation === 'verify_changes' ? '已回读变更' : '验证命令通过' : undefined
  const status = pendingModel?.phase ?? (activeStep ? phases[activeStep.operation.phase].active : '正在整理结果')
  const failedCount = runs.filter(run => run.result?.status === 'failed').length
  const files = [...new Set(runs.flatMap(run => run.result?.filePath ? [run.result.filePath] : []))]
  return (
    <>
      <details className={styles.panel} aria-label="项目执行过程" open={streaming}>
        <summary className={styles.summary}>
          <AppIcon name={streaming ? 'activity' : 'clock'} size={14} />
          <span role={streaming ? 'status' : undefined}>{streaming ? pendingModel ? '处理中' : status : message.isStopped ? '已停止' : message.isError ? '执行中断' : message.durationMs === undefined ? '执行记录' : '已用时'}</span>
          {streaming && rounds.length > 0 && <Timer startedAt={rounds[0].startedAt} />}
          {!streaming && message.durationMs !== undefined && <span>{elapsedLabel(message.durationMs)}</span>}
          {!!runs.length && <span className={styles.meta}>· {runs.length} 步</span>}
          {failedCount > 0 && <span className={message.isError ? styles.failure : styles.meta}>· {failedCount} 步失败</span>}
          <span className={styles.arrow} aria-hidden="true" />
        </summary>
        <div className={styles.timeline}>
          {!streaming && modelMs > 0 && <div className={styles.breakdown}>
            <span>模型响应 {elapsedLabel(modelMs)}</span>
            {verification && <span className={styles.verified}><AppIcon name="check" size={13} /> {verification}</span>}
          </div>}
          {groups.map(({ phase, runs: steps }) => {
            const stage = phases[phase]
            const pending = streaming && steps.some(step => !step.result)
            const failed = steps.some(step => step.result?.status === 'failed')
            const cancelled = steps.some(step => step.result?.status === 'cancelled')
            const terminal = phase === 'terminal'
            const title = terminal && !pending && !cancelled ? `运行了 ${steps.length} 条命令` : pending ? stage.active : stage.past
            const summary = failed ? '有失败记录' : cancelled ? '已取消' : terminal ? '' : pending ? '进行中' : `${steps.length} 项`
            const single = steps.length === 1 ? steps[0] : undefined
            const note = steps[0].input?.note
            const elapsed = single?.result?.durationMs ?? 0
            return (
              <div className={styles.stage} key={steps[0].index}>
                {note && <p className={styles.note}>{note}</p>}
                {single ? (
                  <details className={styles.run}>
                    <summary className={styles.summary}>
                      <AppIcon name={single.operation.icon} size={15} />
                      <span>{pending ? stage.active : single.result?.status === 'completed' ? '已' + single.operation.title : single.operation.title}</span>
                      {single.label && <code className={styles.command}>{terminal ? single.command : single.label}</code>}
                      <span className={failed ? styles.failure : styles.meta}>
                        {failed ? '失败 · ' : cancelled ? '已取消 · ' : ''}
                        {single.result ? elapsedLabel(elapsed) : pending ? '执行中' : '未记录结果'}
                      </span>
                      <span className={styles.arrow} aria-hidden="true" />
                    </summary>
                    <CommandOutput command={single.command} result={single.result} />
                  </details>
                ) : (
                <details className={styles.group} open={pending}>
                  <summary className={styles.summary}>
                    <AppIcon name={stage.icon} size={15} />
                    <span>{title}</span>
                    {summary && <span className={failed ? styles.failure : styles.meta}>{summary}</span>}
                    <span className={styles.arrow} aria-hidden="true" />
                  </summary>
                  <ol className={styles.runs}>
                    {steps.map(({ index, input, command, operation, label, result }, stepIndex) => (
                      <li key={index}>
                        {stepIndex > 0 && input?.note && input.note !== note && <p className={styles.note}>{input.note}</p>}
                        <details className={styles.run}>
                          <summary className={styles.summary}>
                            <AppIcon name={operation.icon} size={14} />
                            <span>{terminal && result?.status === 'completed' ? `已在 ${elapsedLabel(result.durationMs)} 内运行` : operation.title}</span>
                            {label && <code className={styles.command} title={command}>{terminal ? command : label}</code>}
                            <span className={result?.status === 'failed' ? styles.failure : styles.meta}>
                              {result && result.status !== 'completed' && statusLabels[result.status] + ' · '}
                              {result ? terminal && result.status === 'completed' ? '' : elapsedLabel(result.durationMs)
                                : streaming ? '执行中' : message.isStopped ? '已停止' : '未记录结果'}
                            </span>
                            <span className={styles.arrow} aria-hidden="true" />
                          </summary>
                          <CommandOutput command={command} result={result} />
                        </details>
                      </li>
                    ))}
                  </ol>
                </details>
                )}
              </div>
            )
          })}
          {pendingModel && (
            <details key={pendingModel.index} className={styles.thought} open>
              <summary className={styles.summary}>
                <AppIcon name="activity" size={14} />
                <span>{pendingModel.phase}</span>
                <Timer startedAt={pendingModel.startedAt} />
                {!!pendingModel.characters && <span className={styles.meta}>已生成 {pendingModel.characters} 字符</span>}
                <span className={styles.arrow} aria-hidden="true" />
              </summary>
              {pendingModel.preview ? <p className={styles.note}>{pendingModel.preview}</p> : (
                <p className={styles.wait}>{last?.result?.status === 'failed'
                  ? '正在分析失败原因并调整方案'
                  : last ? '正在核对操作结果' : '正在分析请求'}</p>
              )}
            </details>
          )}
        </div>
      </details>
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
