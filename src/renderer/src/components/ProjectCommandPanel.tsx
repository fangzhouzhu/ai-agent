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
    const input = run.input as { phase: string; startedAt: number; characters?: number }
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
    const label = filename ? [filename, range].filter(Boolean).join(' · ') : command
    return [{ index, input, command, operation, label, result }]
  })
  const groups: { phase: keyof typeof phases; runs: typeof runs }[] = []
  for (const run of runs) {
    const last = groups.at(-1)
    if (last?.phase === run.operation.phase && !run.input?.note && last.runs.at(-1)!.index === run.index - 1) last.runs.push(run)
    else groups.push({ phase: run.operation.phase, runs: [run] })
  }
  if (!runs.length && !rounds.length) return null

  const timeline = [
    ...groups.map(group => ({ index: group.runs[0].index, group })),
    ...rounds.map((round, i) => ({ index: round.index, round, number: i + 1 })),
  ].sort((a, b) => a.index - b.index)

  const failedCount = runs.filter(run => run.result?.status === 'failed').length
  const files = [...new Set(runs.flatMap(run => run.result?.filePath ? [run.result.filePath] : []))]
  return (
    <>
      <details className={styles.panel} aria-label="项目执行过程" open={streaming}>
        <summary className={styles.summary}>
          <AppIcon name="activity" size={15} />
          <span>{streaming ? pendingModel ? '正在思考' : '正在执行' : message.isStopped ? '已停止' : message.isError ? '执行中断' : '项目执行过程'}</span>
          {streaming && rounds.length > 0 && <Timer startedAt={rounds[0].startedAt} />}
          {!!runs.length && <span className={styles.meta}>{runs.length} 步</span>}
          {!streaming && message.durationMs !== undefined && <span className={styles.meta}>用时 {elapsedLabel(message.durationMs)}</span>}
          {failedCount > 0 && <span className={styles.failure}>{failedCount} 步失败</span>}
          <span className={styles.arrow} aria-hidden="true" />
        </summary>
        <div className={styles.timeline}>
          {timeline.map(item => {
            if ('round' in item) {
              const { round, number } = item
              const result = round.result
              const active = pendingModel === round
              const label = result ? statusLabels[result.status] : active ? round.phase : message.isStopped ? '已停止' : '未记录结果'
              return (
                <details key={round.index} className={styles.thought} open={active}>
                  <summary className={styles.summary}>
                    <AppIcon name="activity" size={14} />
                    <span>思考 · 第 {number} 轮</span>
                    <span className={result?.status === 'failed' ? styles.failure : styles.meta}>{label}</span>
                    {result ? <span className={styles.meta}>{elapsedLabel(result.durationMs)}</span>
                      : active && <Timer startedAt={round.startedAt} />}
                    <span className={styles.arrow} aria-hidden="true" />
                  </summary>
                  <p className={styles.wait} role={active ? 'status' : undefined}>
                    {number === 1 ? '分析需求与项目上下文' : '结合已有执行结果继续处理'}
                    {!!round.characters && <> · 已生成 {round.characters} 字符</>}
                    {result?.output && <> · {result.output}</>}
                  </p>
                </details>
              )
            }
            const { phase, runs: steps } = item.group
            const stage = phases[phase]
            const pending = streaming && steps.some(step => !step.result)
            const failed = steps.some(step => step.result?.status === 'failed')
            const cancelled = steps.some(step => step.result?.status === 'cancelled')
            const terminal = phase === 'terminal'
            const title = terminal && !pending && !cancelled ? `运行了 ${steps.length} 条命令` : pending ? stage.active : stage.past
            const summary = failed ? '有失败记录' : cancelled ? '已取消' : terminal ? '' : pending ? '进行中' : `${steps.length} 项`
            const note = steps[0].input?.note
            return (
              <div className={styles.stage} key={steps[0].index}>
                {note && <p className={styles.note}>{note}</p>}
                <details className={styles.group} open={pending || failed}>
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
                          {command && <pre className={styles.preview}>{command}</pre>}
                          {result?.exitCode != null && <p className={styles.exitCode}>退出码 {result.exitCode}</p>}
                          <pre className={styles.preview} data-failed={result?.status === 'failed'}>
                            {result ? [result.output, result.error].filter(Boolean).join('\n') || statusLabels[result.status] : '暂无输出'}
                          </pre>
                        </details>
                      </li>
                    ))}
                  </ol>
                </details>
              </div>
            )
          })}
        </div>
      </details>
      {!streaming && files.map(filePath => (
          <div key={filePath} className={styles.fileActions}>
            <button type="button" onClick={() => void openResult(filePath)}>打开 {filePath.split(/[\\/]/).at(-1)}</button>
            <button type="button" onClick={() => void openResult(filePath, true)}>打开所在目录</button>
          </div>
        ))}
    </>
  )
}

export default ProjectCommandPanel
