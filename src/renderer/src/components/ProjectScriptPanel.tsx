import CustomSelect from './CustomSelect'
import React, { useEffect, useState } from 'react'
import type { Message } from '../types/conversation'
import type { ProjectScriptResult } from '../../../shared/projectScripts'
import { pairToolRuns } from '../messagePresentation'
import AppIcon from './AppIcon'
import styles from './ProjectScriptPanel.module.css'

const ProjectScriptPanel: React.FC<{ message: Message }> = ({ message }) => {
  const runs = pairToolRuns(message.toolCalls ?? [], message.toolResults ?? []).filter(run => run.toolName === 'run_project_script')
  const [selected, setSelected] = useState(0)
  const [tab, setTab] = useState<'script' | 'output'>('output')
  useEffect(() => { setSelected(Math.max(0, runs.length - 1)) }, [runs.length])
  if (!runs.length) return null
  const run = runs[Math.min(selected, runs.length - 1)]
  let result: ProjectScriptResult | null = null
  if (run.result !== undefined) {
    try { result = JSON.parse(run.result) as ProjectScriptResult } catch { result = { status: 'failed', error: run.result, output: '', durationMs: 0 } }
  }
  const latest = runs.at(-1)
  let state = message.isStreaming ? '脚本处理中' : '脚本未完成'
  if (latest?.result) { try { const status = JSON.parse(latest.result).status; state = status === 'failed' ? '脚本执行失败' : status === 'cancelled' ? '脚本已取消' : '脚本已执行' } catch { state = '脚本执行失败' } }
  const input = run.input && typeof run.input === 'object' ? run.input as { script?: string } : {}
  return <details className={styles.panel} onToggle={event => { const element = event.currentTarget; if (element.open) requestAnimationFrame(() => element.scrollIntoView({ block: 'nearest' })) }}>
    <summary className={styles.summary}><AppIcon name="code" size={16} /><span>{state}</span><span className={styles.meta}>Node.js{runs.length > 1 ? ` · ${runs.length} 段` : ''}</span><span className={styles.arrow}>›</span></summary>
    <div className={styles.body}>
      <div className={styles.toolbar}>
        {runs.length > 1 && <CustomSelect ariaLabel="选择执行脚本" size="compact" rootClassName={styles.scriptSelect} value={String(selected)} onChange={value => setSelected(Number(value))} options={runs.map((_, index) => ({value: String(index), label: `第 ${index + 1} 段脚本`}))} />}
        <button type="button" aria-pressed={tab === 'script'} onClick={() => setTab('script')}>脚本</button><button type="button" aria-pressed={tab === 'output'} onClick={() => setTab('output')}>输出</button>
      </div>
      <pre className={styles.preview} data-failed={tab === 'output' && result?.status === 'failed'}>{tab === 'script' ? input.script ?? '' : result ? [result.output, result.error].filter(Boolean).join('\n') || (result.status === 'completed' ? '脚本已完成，无标准输出。' : result.status === 'cancelled' ? '脚本执行已取消。' : '脚本未成功执行。') : '正在等待脚本确认或执行结果…'}</pre>
    </div>
  </details>
}
export default ProjectScriptPanel
