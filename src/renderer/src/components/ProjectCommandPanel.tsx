import React from 'react'
import type { Message } from '../types/conversation'
import type { ProjectCommandInput, ProjectCommandResult } from '../../../shared/projectCommands'
import { pairToolRuns, publicNote } from '../messagePresentation'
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

export function readCommandResult(raw: string): ProjectCommandResult {
  try {
    const result = JSON.parse(raw)
    if (result && Object.hasOwn(statusLabels, result.status)) return result
  } catch {
    // Older records can contain a plain executor error.
  }
  return { status: 'failed', error: raw, output: '', durationMs: NaN }
}

async function openResult(filePath: string, reveal = false) {
  const error = await (reveal ? window.electronAPI.revealInFolder(filePath) : window.electronAPI.openPath(filePath))
  if (error) window.alert(error)
}

export function CommandOutput({ command, result }: { command?: string; result?: ProjectCommandResult }) {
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

export function projectRun(run: ReturnType<typeof pairToolRuns>[number], index: number) {
  if (run.toolName !== 'run_project_command' && run.toolName !== 'run_project_script') return undefined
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
  return { index, input, command: detailCommand, operation, phase, label, range, result }
}

export type ProjectRun = NonNullable<ReturnType<typeof projectRun>>

export function ProjectStep({ run, message }: { run: ProjectRun; message: Message }) {
  const { input, command, operation, label, range, result } = run
  const state = result ? statusLabels[result.status] : message.isStreaming ? '进行中' : message.isStopped ? '已停止' : '未记录结果'
  const note = [publicNote(input?.note), input?.notice].filter(Boolean).join('\n')
  return (
    <li>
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
}

export function projectOutputPaths(message: Message) {
  if (message.fileChanges?.length) return message.fileChanges.filter(file => !file.reverted).map(file => file.filePath)
  const files = new Map<string, string>()
  const add = (path: string) => files.set(path.replaceAll('\\', '/'), path)
  for (const { toolName, result } of message.toolResults ?? []) {
    if (toolName !== 'run_project_command' && toolName !== 'run_project_script') continue
    const { status, filePath, verification } = readCommandResult(result)
    if (status !== 'completed') continue
    if (filePath) add(filePath)
    // A previously generated page may only have a successful layout check.
    if (verification?.phase !== 'check' || verification.status !== 'passed' || !verification.cwd) continue
    const command = verification.invocation || verification.command || ''
    const relative = /^verify_html +(['"]?)([^"'<>:|?*\r\n]+\.html?)\1$/i.exec(command.trim())?.[2]
    if (!relative || /^[\\/]/.test(relative) || relative.split(/[\\/]/).includes('..')) continue
    const cwd = verification.cwd
    const separator = cwd.includes('\\') ? '\\' : '/'
    const parts = relative.split(/[\\/]/).filter(part => part && part !== '.')
    const path = [cwd.replace(/[\\/]$/, ''), ...parts].join(separator)
    if (message.content.includes(parts.at(-1)!)) add(path)
  }
  return [...files.values()]
}

export function ProjectFiles({ files }: { files: string[] }) {
  return <>{files.map(filePath => (
    <div key={filePath} className={styles.fileActions}>
      <button type="button" onClick={() => void openResult(filePath)}>打开 {filePath.split(/[\\/]/).at(-1)}</button>
      <button type="button" onClick={() => void openResult(filePath, true)}>打开所在目录</button>
    </div>
  ))}</>
}

// Projects also offer the phase index for navigating longer command histories.
export default function ProjectCommandPanel({ message, runs }: { message: Message; runs: ProjectRun[] }) {
  const groups = new Map<keyof typeof phases, ProjectRun[]>()
  for (const run of runs) {
    const steps = groups.get(run.phase)
    if (steps) steps.push(run)
    else groups.set(run.phase, [run])
  }
  return (
    <details className={styles.panel} aria-label="项目执行过程">
      <summary className={styles.summary}>
        <AppIcon name="list" size={15} />
        按阶段查看
        <span className={styles.arrow} aria-hidden="true" />
      </summary>
      <div className={styles.timeline}>
        {[...groups].map(([phase, steps]) => {
          const { title, icon } = phases[phase]
          const failed = steps.filter(step => step.result?.status === 'failed').length
          const pending = message.isStreaming && steps.some(step => !step.result)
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
                {steps.map(run => <ProjectStep key={run.index} run={run} message={message} />)}
              </ol>
            </details>
          )
        })}
      </div>
    </details>
  )
}
