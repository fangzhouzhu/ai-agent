import React, { useEffect, useState } from 'react'
import type { Message } from '../types/conversation'
import type { ProjectCommandResult } from '../../../shared/projectCommands'
import { pairToolRuns } from '../messagePresentation'
import AppIcon from './AppIcon'
import styles from './ProjectCommandPanel.module.css'

const statusLabels = {
  completed: '执行完成',
  failed: '执行失败',
  cancelled: '已取消',
}

function readCommandResult(raw: string): ProjectCommandResult {
  try {
    const result = JSON.parse(raw)
    if (result && Object.hasOwn(statusLabels, result.status)) return result
  } catch {
    // Earlier records can store an unstructured error from the executor.
  }
  return { status: 'failed', error: raw, output: '', durationMs: 0 }
}

const elapsedLabel = (ms: number) => ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`

function ModelWait({ phase, startedAt }: { phase: string; startedAt: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [])
  return <p className={styles.note} role="status">{phase} <span className={styles.meta} aria-hidden="true">· {Math.floor(Math.max(0, now - startedAt) / 1000)} 秒</span></p>
}

const ProjectCommandPanel: React.FC<{ message: Message }> = ({ message }) => {
  const activity = pairToolRuns(message.toolCalls ?? [], message.toolResults ?? [])
  const runs = activity.filter(run => run.toolName === 'run_project_command' || run.toolName === 'run_project_script')
  const modelRounds = activity.filter(run => run.toolName === 'project_model_round')
  const active = modelRounds.find(run => run.result === undefined)?.input as { phase: string; startedAt: number } | undefined
  const modelDuration = modelRounds.reduce((total, run) => total + (run.result ? readCommandResult(run.result).durationMs : 0), 0)
  if (!runs.length && !modelRounds.length) return null

  return (
    <details className={styles.panel} open>
      <summary className={styles.summary}>
        <AppIcon name="code" size={16} />
        <span>执行记录</span>
        <span className={styles.meta}>{runs.length} 条命令{message.isStreaming ? active ? ' · 模型响应中' : ' · 处理中' : [message.durationMs === undefined ? '' : ` · 总耗时 ${elapsedLabel(message.durationMs)}`, modelRounds.length ? ` · 模型响应 ${elapsedLabel(modelDuration)}` : ''].join('')}</span>
        <span className={styles.arrow} aria-hidden="true">›</span>
      </summary>
      <ol className={styles.runs}>
        {runs.map((run, index) => {
          const result = run.result === undefined ? null : readCommandResult(run.result)
          const input = run.input as { script?: string; command?: string; note?: string } | undefined
          const command = input?.command ?? input?.script
          return (
            <li key={index}>
              {input?.note && <p className={styles.note}>{input.note}</p>}
              <details className={styles.run}>
                <summary className={styles.summary}>
                  <AppIcon name="code" size={14} />
                  {input?.command ? <code className={styles.command} title={input.command}>{input.command}</code> : <span>历史脚本</span>}
                  <span className={styles.meta} data-failed={result?.status === 'failed'}>
                    {result ? statusLabels[result.status] : message.isStreaming ? '等待执行结果' : '未记录结果'}
                    {result && ` · ${result.durationMs} ms`}
                  </span>
                </summary>
                {command && <pre className={styles.preview}>{command}</pre>}
                <pre className={styles.preview} data-failed={result?.status === 'failed'}>
                  {result ? [result.output, result.error].filter(Boolean).join('\n') || statusLabels[result.status] : '暂无输出。'}
                </pre>
              </details>
            </li>
          )
        })}
      </ol>
      {message.isStreaming && active && <ModelWait key={active.startedAt} {...active} />}
    </details>
  )
}

export default ProjectCommandPanel
