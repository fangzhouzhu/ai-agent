import React from 'react'
import type { Message } from '../types/conversation'
import type { ProjectScriptResult } from '../../../shared/projectScripts'
import { pairToolRuns } from '../messagePresentation'
import AppIcon from './AppIcon'
import styles from './ProjectScriptPanel.module.css'

const statusLabels = {
  completed: '执行完成',
  failed: '执行失败',
  cancelled: '已取消',
}

function readScriptResult(raw: string): ProjectScriptResult {
  try {
    const result = JSON.parse(raw)
    if (result && Object.hasOwn(statusLabels, result.status)) return result
  } catch {
    // Earlier records can store an unstructured error from the executor.
  }
  return { status: 'failed', error: raw, output: '', durationMs: 0 }
}

const ProjectScriptPanel: React.FC<{ message: Message }> = ({ message }) => {
  const runs = pairToolRuns(message.toolCalls ?? [], message.toolResults ?? [])
    .filter(run => run.toolName === 'run_project_script')
  if (!runs.length) return null

  return (
    <details className={styles.panel}>
      <summary className={styles.summary}>
        <AppIcon name="code" size={16} />
        <span>执行记录</span>
        <span className={styles.meta}>{runs.length} 步{message.isStreaming ? ' · 处理中' : ''}</span>
        <span className={styles.arrow} aria-hidden="true">›</span>
      </summary>
      <ol className={styles.runs}>
        {runs.map((run, index) => {
          const result = run.result === undefined ? null : readScriptResult(run.result)
          const input = run.input as { script?: string } | undefined
          return (
            <li key={index}>
              <details className={styles.run}>
                <summary className={styles.summary}>
                  <AppIcon name="code" size={14} />
                  <span>运行 Node.js 脚本</span>
                  <span className={styles.meta} data-failed={result?.status === 'failed'}>
                    {result ? statusLabels[result.status] : message.isStreaming ? '等待执行结果' : '未记录结果'}
                    {result && result.durationMs > 0 && ` · ${result.durationMs} ms`}
                  </span>
                </summary>
                <pre className={styles.preview} data-failed={result?.status === 'failed'}>
                  {result ? [result.output, result.error].filter(Boolean).join('\n') || statusLabels[result.status] : '暂无输出。'}
                </pre>
                {input?.script && <details className={styles.source}>
                  <summary>查看脚本</summary>
                  <pre className={styles.preview}>{input.script}</pre>
                </details>}
              </details>
            </li>
          )
        })}
      </ol>
    </details>
  )
}

export default ProjectScriptPanel
