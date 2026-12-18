import React, { useEffect, useState } from 'react'
import type { Task } from '../../../preload'
import type { Frequency, Plan, Schedule, ScheduleChange } from '../../../shared/automation'
import { FormInput, FormNumberInput, FormSelect, FormTextarea, FormTimeInput } from './FormField'
import { useAppDialog } from './AppDialogProvider'
import panelStyles from './Workbench.module.css'
import styles from './AutomationPanel.module.css'

const labels = { hourly: '每小时', daily: '每天', weekly: '每周' }
const weekdays = Array.from('日一二三四五六', (day,i) => ({ value: String(i), label: '周' + day }))
const blank: Plan = { name: '', prompt: '', frequency: 'daily', time: '09:00', weekday: 1 }
function describe(plan: Plan) {
  if (plan.frequency === 'weekly') return '每' + weekdays[plan.weekday].label + ' ' + plan.time
  if (plan.frequency === 'hourly') return '每小时 ' + plan.time.slice(3) + ' 分'
  return '每天 ' + plan.time
}
function statusLabel(status: Task['status']) {
  return status === 'completed' ? '已完成' : status === 'running' ? '运行中' : status === 'pending' ? '排队中' : '查看状态'
}
function statusClass(status: Task['status']) {
  return status === 'completed' ? styles.historyStatusCompleted : status === 'running' ? styles.historyStatusRunning : ''
}

export default function AutomationPanel({ openTask }: { openTask: (id: string) => void }) {
  const { confirm } = useAppDialog()
  const [items, setItems] = useState<Schedule[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [draft, setDraft] = useState<(Plan & { id?: string }) | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [listRevision, setListRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const api = window.electronAPI
  useEffect(() => {
    let live = true
    const refresh = () => api.automation.list()
      .then(rows => { if (live) { setItems(rows); setListError('') } })
      .catch(e => { if (live) setListError(e.message || '无法读取定时计划。') })
      .finally(() => { if (live) setLoading(false) })
    void refresh()
    const timer = setInterval(refresh, 15000)
    void api.task.list().then(rows => { if (live) setTasks(rows.filter(row => row.scheduleId)) }).catch(e => { if (live) setError(e.message) })
    const off = api.task.onUpdate(task => {
      if (task.scheduleId) setTasks(prev => [task, ...prev.filter(t => t.id !== task.id)])
    })
    return () => { live = false; clearInterval(timer); off() }
  }, [api, listRevision])
  async function apply(request: ScheduleChange) {
    if (busy) return
    if (request.action === 'delete' && !await confirm({ title: '删除计划', message: '将停止后续调度。已创建的任务和成果会保留。', confirmText: '删除', tone: 'danger' })) return
    setBusy(true); setError('')
    try {
      setItems(await api.automation.change(request))
      if (request.action === 'save') setDraft(null)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <main className={panelStyles.page + ' ' + styles.page}>
    <div className={styles.header}>
      <div>
        <h1 className={styles.title}>定时任务</h1>
        <p className={styles.headerNote}>计划按本机时间执行。请保持 Sage 运行，可最小化到托盘。</p>
      </div>
      <button className={panelStyles.primary + ' ' + styles.createBtn} disabled={!!draft} onClick={() => setDraft(blank)}>新建计划</button>
    </div>
    {listError && <div className={panelStyles.row}><p role="alert" className={panelStyles.error}>{listError}</p><button type="button" className={styles.action} onClick={() => setListRevision(value => value + 1)}>重试</button></div>}
    {error && <p role="alert" className={panelStyles.error}>{error}</p>}
    {draft && <form className={styles.editor} onSubmit={e => { e.preventDefault(); void apply({ action: 'save', id: draft.id, plan: draft }) }}>
      <h3>{draft.id ? '编辑计划' : '新建计划'}</h3>
      <label className={styles.field}>计划名称
        <FormInput autoFocus required maxLength={80} value={draft.name} placeholder="例如，每周工作简报" aria-label="计划名称" onChange={e => setDraft({ ...draft, name: e.target.value })} />
      </label>
      <div className={styles.timing}>
        <FormSelect className={styles.timingSelect} ariaLabel="执行频率" value={draft.frequency} options={Object.entries(labels).map(([value,label]) => ({ value,label }))} onChange={value => setDraft({ ...draft, frequency: value as Frequency })} />
        {draft.frequency === 'weekly' && <FormSelect className={styles.timingSelect} ariaLabel="每周执行日" value={String(draft.weekday)} options={weekdays} onChange={value => setDraft({ ...draft, weekday: Number(value) })} />}
        {draft.frequency === 'hourly' ? <label className={styles.timeLabel}>第 <FormNumberInput aria-label="每小时执行分钟" min={0} max={59} required value={Number(draft.time.slice(3))} onChange={e => setDraft({ ...draft, time: draft.time.slice(0,3) + e.target.value.padStart(2,'0') })} /> 分</label>
          : <FormTimeInput required value={draft.time} aria-label="执行时间" onChange={e => setDraft({ ...draft, time: e.target.value })} />}
      </div>
      <label className={styles.field}>任务要求
        <FormTextarea required maxLength={12000} aria-label="任务要求" placeholder="说明任务目标、允许访问的资料和交付要求" value={draft.prompt} onChange={e => setDraft({ ...draft, prompt: e.target.value })} />
      </label>
      <p className={panelStyles.muted}>使用执行时的 Agent 模型和任务权限，可能联网、修改文件或产生模型费用。计划保存在本机，请勿填写密钥。</p>
      <div className={panelStyles.row}>
        <button className={panelStyles.primary} disabled={busy || !draft.name.trim() || !draft.prompt.trim()}>{draft.id ? '保存修改' : '创建并启用'}</button>
        <button className={styles.action} disabled={busy} onClick={() => setDraft(null)} type="button">取消</button>
      </div>
    </form>}
    {loading && <p role="status" className={panelStyles.muted}>正在读取定时计划…</p>}
    {!loading && !listError && !items.length && !draft && <section className={styles.card + ' ' + styles.empty}>
      <h3>还没有计划</h3>
      <p>可以从每天整理资料或每周生成工作简报开始。</p>
    </section>}
    {items.map(item => {
      const runs = tasks.filter(t => t.scheduleId === item.id).sort((a,b) => b.createdAt - a.createdAt)
      return <section className={styles.card} key={item.id} data-paused={!item.enabled}>
        <div className={styles.cardHead}>
          <h3 className={styles.cardTitle}>{item.name}</h3>
          <span className={styles.badge + ' ' + (item.enabled ? styles.badgeEnabled : styles.badgePaused)}>
            {item.enabled ? '已启用' : '已暂停'}
          </span>
          <span className={styles.schedule}>{describe(item)}</span>
          {item.enabled && <span className={styles.nextRun}>下次 {new Date(item.next).toLocaleString()}</span>}
        </div>
        <p className={styles.prompt}>{item.prompt}</p>
        {item.issue && <p className={styles.issue}>{item.issue}</p>}
        <div className={styles.actions}>
          <button className={styles.action + ' ' + styles.actionRun} disabled={busy} onClick={() => apply({ action: 'run', id: item.id })} type="button">立即运行</button>
          <button className={styles.action} disabled={busy} onClick={() => apply({ action: 'toggle', id: item.id })} type="button">{item.enabled ? '暂停' : '启用'}</button>
          <button className={styles.action} disabled={busy || !!draft} onClick={() => setDraft(item)} type="button">编辑</button>
          <button className={styles.action + ' ' + styles.actionDanger} disabled={busy || !!draft} onClick={() => apply({ action: 'delete', id: item.id })} type="button">删除</button>
        </div>
        {runs.length > 0 && <details className={styles.history}>
          <summary>执行记录 · {runs.length}</summary>
          <div className={styles.historyList}>
            {runs.map(task =>
              <button className={styles.historyItem} key={task.id} onClick={() => openTask(task.id)} type="button">
                <span className={styles.historyStatus + ' ' + statusClass(task.status)}>{statusLabel(task.status)}</span>
                <span className={styles.historyTime}>{new Date(task.createdAt).toLocaleString()}</span>
                <span className={styles.historyArrow}>→</span>
              </button>
            )}
          </div>
        </details>}
      </section>
    })}
    <p className={panelStyles.muted}>上次任务仍在运行时会跳过本次。离线错过超过 90 秒的计划不会补跑。</p>
  </main>
}
