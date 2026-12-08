/**
 * TaskPanel — 独立任务中心视图
 * 显示所有后台任务，支持新建任务、实时查看步骤进度、查看结果。
 */
import React, { useState, useEffect, useCallback, useRef } from 'react'
import styles from './TaskPanel.module.css'
import type { Task, TaskStep } from '../../../preload/index'
import { useAppDialog } from './AppDialogProvider'

const STEP_ICONS: Record<TaskStep['type'], string> = {
  plan: '📋',
  thinking: '🤔',
  tool_call: '🔧',
  tool_result: '📄',
  output: '✅',
  error: '❌',
}

const STATUS_LABELS: Record<Task['status'], string> = {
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

const CANCELLABLE_TASK_STATUSES = new Set<Task['status']>([
  'running',
  'paused',
  'waiting_for_approval',
  'waiting_for_input',
  'blocked',
])

interface Props {
  selectedTaskId?: string | null
  onSelectedTaskIdChange?: (id: string | null) => void
}

const TaskPanel: React.FC<Props> = ({ selectedTaskId, onSelectedTaskIdChange }) => {
  const { confirm } = useAppDialog()
  const [tasks, setTasks] = useState<Task[]>([])
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null)
  const [expandedSteps, setExpandedSteps] = useState<Set<string>>(new Set())
  const [prompt, setPrompt] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [taskInput, setTaskInput] = useState('')
  const [isSubmittingInput, setIsSubmittingInput] = useState(false)
  const stepsEndRef = useRef<HTMLDivElement>(null)
  const selectedId = selectedTaskId ?? internalSelectedId
  const setSelectedId = useCallback(
    (id: string | null) => {
      setInternalSelectedId(id)
      onSelectedTaskIdChange?.(id)
    },
    [onSelectedTaskIdChange],
  )

  // 初始化加载任务列表
  useEffect(() => {
    window.electronAPI.task.list().then((list) => {
      setTasks(list)
      if (list.length > 0 && !selectedId) {
        setSelectedId(list[0].id)
      }
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // 实时监听任务更新
  useEffect(() => {
    const remove = window.electronAPI.task.onUpdate((updated) => {
      setTasks((prev) => {
        const exists = prev.some((t) => t.id === updated.id)
        if (exists) {
          return prev.map((t) => (t.id === updated.id ? updated : t))
        }
        return [updated, ...prev]
      })
    })
    return remove
  }, [])

  // 选中任务切换后自动滚到底部
  useEffect(() => {
    stepsEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [selectedId, tasks])

  const selectedTask = tasks.find((t) => t.id === selectedId) ?? null

  useEffect(() => { setTaskInput('') }, [selectedId])

  const handleCreate = useCallback(async () => {
    const text = prompt.trim()
    if (!text || isCreating) return
    setIsCreating(true)
    try {
      const id = await window.electronAPI.task.create(text)
      setPrompt('')
      setSelectedId(id)
      const list = await window.electronAPI.task.list()
      setTasks(list)
    } finally {
      setIsCreating(false)
    }
  }, [prompt, isCreating, setSelectedId])

  const handleCancel = useCallback(async (id: string) => {
    await window.electronAPI.task.cancel(id)
  }, [])

  const handlePause = useCallback(async (id: string) => {
    await window.electronAPI.task.pause(id)
  }, [])

  const handleResume = useCallback(async (id: string) => {
    await window.electronAPI.task.resume(id)
  }, [])

  const handleRerun = useCallback(async (id: string) => {
    await window.electronAPI.task.rerun(id)
  }, [])

  const handleDelete = useCallback(async (id: string) => {
    await window.electronAPI.task.delete(id)
    setTasks((prev) => prev.filter((t) => t.id !== id))
    if (selectedId === id) {
      setSelectedId(null)
    }
  }, [selectedId])

  const toggleStep = useCallback((stepId: string) => {
    setExpandedSteps((prev) => {
      const next = new Set(prev)
      if (next.has(stepId)) next.delete(stepId)
      else next.add(stepId)
      return next
    })
  }, [])

  return (
    <div className={styles.container}>
      {/* ── 左侧任务列表 ── */}
      <div className={styles.leftPanel}>
        <div className={styles.leftHeader}>
          <span className={styles.leftTitle}>任务中心</span>
        </div>

        <div className={styles.newTaskArea}>
          <textarea
            className={styles.promptInput}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                void handleCreate()
              }
            }}
            placeholder={'描述要完成的任务...\nCtrl+Enter 快速创建'}
            rows={4}
          />
          <button
            className={styles.createBtn}
            onClick={() => void handleCreate()}
            disabled={!prompt.trim() || isCreating}
          >
            {isCreating ? '创建中...' : '新建任务'}
          </button>
        </div>

        {/* 任务列表 */}
        <div className={styles.taskList}>
          {tasks.length === 0 && (
            <div className={styles.emptyHint}>还没有任务</div>
          )}
          {[...tasks].sort((a, b) => b.createdAt - a.createdAt).map((task) => (
            <div
              key={task.id}
              className={`${styles.taskItem} ${task.id === selectedId ? styles.taskItemActive : ''}`}
              onClick={() => setSelectedId(task.id)}
            >
              <div className={styles.taskItemHeader}>
                <span className={`${styles.statusDot} ${styles[`status_${task.status}`]}`} />
                <span className={styles.taskItemTitle}>{task.title}</span>
              </div>
              <div className={styles.taskItemMeta}>
                <span className={styles.statusLabel}>{STATUS_LABELS[task.status]}</span>
                <span className={styles.stepCount}>{task.steps.length} 步</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── 右侧详情面板 ── */}
      <div className={styles.rightPanel}>
        {!selectedTask ? (
          <div className={styles.emptyDetail}>
            <div className={styles.emptyIcon}>⚡</div>
            <div className={styles.emptyTitle}>任务中心</div>
            <div className={styles.emptyDesc}>
              在左侧描述一个端到端任务，AI 会按需研究资料、分析问题或执行操作，并按要求交付文本或文件。<br />
              任务在后台独立执行，不影响普通对话。
            </div>
          </div>
        ) : (
          <>
            {/* 任务标题栏 */}
            <div className={styles.detailHeader}>
              <div>
                <div className={styles.detailTitle}>{selectedTask.title}</div>
                <div className={styles.detailMeta}>
                  <span className={`${styles.statusBadge} ${styles[`badge_${selectedTask.status}`]}`}>
                    {STATUS_LABELS[selectedTask.status]}
                  </span>
                  <span className={styles.detailTime}>
                    {new Date(selectedTask.createdAt).toLocaleString('zh-CN')}
                  </span>
                </div>
              </div>
              <div className={styles.detailActions}>
                {/* 暂停（运行中） */}
                {selectedTask.status === 'running' && (
                  <button
                    className={`${styles.iconBtn} ${styles.iconBtnWarning}`}
                    onClick={() => void handlePause(selectedTask.id)}
                    title="暂停任务"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>
                  </button>
                )}
                {/* 继续（已暂停） */}
                {(selectedTask.status === 'paused' || selectedTask.status === 'blocked') && (
                  <button
                    className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                    onClick={() => void handleResume(selectedTask.id)}
                    title={selectedTask.status === 'blocked' ? '继续执行' : '继续任务'}
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                  </button>
                )}
                {/* 停止（运行中或已暂停） */}
                {CANCELLABLE_TASK_STATUSES.has(selectedTask.status) && (
                  <button
                    className={`${styles.iconBtn} ${styles.iconBtnDangerOutline}`}
                    onClick={() => void handleCancel(selectedTask.id)}
                    title="停止任务"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
                  </button>
                )}
                {/* 重新运行（已完成/失败/取消） */}
                {(selectedTask.status === 'completed' || selectedTask.status === 'failed' || selectedTask.status === 'cancelled' || selectedTask.status === 'blocked') && (
                  <button
                    className={`${styles.iconBtn} ${styles.iconBtnPrimary}`}
                    onClick={() => void handleRerun(selectedTask.id)}
                    title="重新运行"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
                  </button>
                )}
                {/* 删除 */}
                <button
                  className={`${styles.iconBtn} ${styles.iconBtnDanger}`}
                  onClick={async () => {
                    if (await confirm({ message: '确定删除此任务记录？', tone: 'danger' })) {
                      void handleDelete(selectedTask.id)
                    }
                  }}
                  title="删除任务"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
                </button>
              </div>
            </div>

            {/* 步骤列表 */}
            <div className={styles.stepList}>
              {selectedTask.persistenceError && <div role="alert">{selectedTask.persistenceError}，请检查磁盘空间。
                <button className={styles.actionBtn} onClick={() => void window.electronAPI.task.retrySave().catch(() => {})}>重试保存</button>
              </div>}
              {selectedTask.steps.length === 0 && selectedTask.status === 'running' && (
                <div className={styles.waitingHint}>
                  <span className={styles.spinner} />
                  正在初始化任务...
                </div>
              )}

              {selectedTask.steps.map((step) => {
                const expanded = expandedSteps.has(step.id)
                const hasDetail = step.content && step.content.length > 0 && step.type !== 'output'

                return (
                  <div key={step.id} className={`${styles.stepItem} ${styles[`step_${step.type}`]}`}>
                    <div
                      className={styles.stepHeader}
                      onClick={() => hasDetail && toggleStep(step.id)}
                      style={{ cursor: hasDetail ? 'pointer' : 'default' }}
                    >
                      <span className={styles.stepIcon}>{STEP_ICONS[step.type]}</span>
                      <span className={styles.stepLabel}>{step.label}</span>
                      {hasDetail && (
                        <span className={styles.expandIcon}>{expanded ? '▲' : '▼'}</span>
                      )}
                    </div>
                    {expanded && hasDetail && (
                      <pre className={styles.stepContent}>{step.content}</pre>
                    )}
                    {step.type === 'output' && step.content && (
                      <div className={styles.outputContent}>
                        <pre className={styles.outputPre}>{step.content}</pre>
                      </div>
                    )}
                  </div>
                )
              })}

              {selectedTask.status === 'running' && selectedTask.steps.length > 0 && (
                <div className={styles.waitingHint}>
                  <span className={styles.spinner} />
                  执行中...
                </div>
              )}
              {selectedTask.status === 'paused' && (
                <div className={styles.waitingHint}>
                  ⏸ 已暂停，点击继续按钮恢复执行
                </div>
              )}
              {selectedTask.status === 'blocked' && (
                <div className={styles.waitingHint}>
                  当前任务停在 {selectedTask.checkpoint?.node ?? '未知'}，可继续执行或重新运行
                </div>
              )}
              {selectedTask.status === 'waiting_for_approval' && (
                <div className={styles.waitingHint}>
                  任务正在等待用户处理
                </div>
              )}

              {(selectedTask.status === 'waiting_for_input' || selectedTask.status === 'blocked') && (
                <form onSubmit={async event => {
                  event.preventDefault()
                  if (isSubmittingInput || !taskInput.trim()) return
                  setIsSubmittingInput(true)
                  try {
                    if (await window.electronAPI.task.submitInput(selectedTask.id, taskInput)) setTaskInput('')
                  } finally { setIsSubmittingInput(false) }
                }}>
                  <p>{selectedTask.inputRequest || '可补充来源、范围或其他条件后重新执行。'}</p>
                  <textarea aria-label="补充任务信息" className={styles.promptInput} value={taskInput} onChange={event => setTaskInput(event.target.value)} rows={3} maxLength={64000} />
                  <button className={styles.createBtn} disabled={!taskInput.trim() || isSubmittingInput} type="submit">{isSubmittingInput ? '提交中…' : '补充并重新执行'}</button>
                </form>
              )}

              <div ref={stepsEndRef} />
            </div>

            {/* 输出文件 */}
            {selectedTask.verification && (
              <div className={styles.outputFiles} role="status">
                <div className={styles.outputFilesTitle}>
                  {selectedTask.verification.passed ? '成果验收通过' : '成果验收未通过'}
                </div>
                {selectedTask.verification.checks.map((check, index) => (
                  <div key={index} className={styles.verificationCheck}>
                    {check.ok ? '✓' : '✗'} {check.path ? `${check.path}：` : ''}{check.message}
                  </div>
                ))}
              </div>
            )}
            {selectedTask.outputFiles.length > 0 && (
              <div className={styles.outputFiles}>
                <div className={styles.outputFilesTitle}>任务文件：</div>
                {selectedTask.outputFiles.map((f) => (
                  <div
                    key={f}
                    className={styles.outputFile}
                    onClick={() => void window.electronAPI.openPath(f)}
                    title="点击打开文件"
                  >
                    📎 <span>{f}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

export default TaskPanel
