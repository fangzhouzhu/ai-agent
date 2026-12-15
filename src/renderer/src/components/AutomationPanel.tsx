import React, { useEffect, useState } from 'react'
import type { Task } from '../../../preload'
import type { Frequency, Plan, Schedule, ScheduleChange } from '../../../shared/automation'
import CustomSelect from './CustomSelect'
import { Action } from './Workbench'
import { useAppDialog } from './AppDialogProvider'
import styles from './Workbench.module.css'

const labels = { hourly: '每小时', daily: '每天', weekly: '每周' }
const weekdays = Array.from('日一二三四五六', (day,i) => ({ value: String(i), label: '周' + day }))
const blank: Plan = { name: '', prompt: '', frequency: 'daily', time: '09:00', weekday: 1 }
function describe(plan: Plan) {
  if (plan.frequency === 'weekly') return '每' + weekdays[plan.weekday].label + ' ' + plan.time
  if (plan.frequency === 'hourly') return '每小时 ' + plan.time.slice(3) + ' 分'
  return '每天 ' + plan.time
}

export default function AutomationPanel({ openTask }: { openTask: (id: string) => void }) {
  const { confirm } = useAppDialog()
  const [items, setItems] = useState<Schedule[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [draft, setDraft] = useState<(Plan & { id?: string }) | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const api = window.electronAPI
  useEffect(() => {
    let live = true
    const refresh = () => api.automation.list().then(rows => { if (live) setItems(rows) }).catch(e => { if (live) setError(e.message) })
    void refresh()
    const timer = setInterval(refresh, 15000)
    void api.task.list().then(rows => { if (live) setTasks(rows.filter(row => row.scheduleId)) }).catch(e => setError(e.message))
    const off = api.task.onUpdate(task => {
      if (task.scheduleId) setTasks(prev => [task, ...prev.filter(t => t.id !== task.id)])
    })
    return () => { live = false; clearInterval(timer); off() }
  }, [api])
  async function apply(request: ScheduleChange) {
    if (request.action === 'delete' && !await confirm({ title: '删除计划', message: '将停止后续调度。已创建的任务和成果会保留。', confirmText: '删除' })) return
    setBusy(true); setError('')
    try {
      setItems(await api.automation.change(request))
      if (request.action === 'save') setDraft(null)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <main className={styles.page}>
    <h1 className={styles.row}>定时任务<button className={styles.primary + ' ' + styles.toggle} disabled={!!draft} onClick={() => setDraft(blank)}>新建计划</button></h1>
    <p className={styles.muted}>按本机时间执行，客户端需保持运行，可最小化到托盘。离线超过 90 秒错过的计划不补跑，上次未结束时跳过。</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {draft && <form className={styles.card} onSubmit={e => { e.preventDefault(); void apply({ action: 'save', id: draft.id, plan: draft }) }}>
      <h3>{draft.id ? '编辑计划' : '新建计划'}</h3>
      <div className={styles.row}>
        <input required maxLength={80} className={styles.field} value={draft.name} placeholder="计划名称" aria-label="计划名称" onChange={e => setDraft({ ...draft, name: e.target.value })} />
        <CustomSelect ariaLabel="执行频率" value={draft.frequency} options={Object.entries(labels).map(([value,label]) => ({ value,label }))} onChange={value => setDraft({ ...draft, frequency: value as Frequency })} />
        {draft.frequency === 'weekly' && <CustomSelect ariaLabel="每周执行日" value={String(draft.weekday)} options={weekdays} onChange={value => setDraft({ ...draft, weekday: Number(value) })} />}
        {draft.frequency === 'hourly' ? <label>第 <input className={styles.field} type="number" min={0} max={59} required value={Number(draft.time.slice(3))} onChange={e => setDraft({ ...draft, time: draft.time.slice(0,3) + e.target.value.padStart(2,'0') })} /> 分</label>
          : <input className={styles.field} type="time" required value={draft.time} aria-label="执行时间" onChange={e => setDraft({ ...draft, time: e.target.value })} />}
      </div>
      <textarea required maxLength={12000} className={styles.field} aria-label="任务要求" placeholder="说明任务目标、允许访问的资料和交付要求" value={draft.prompt} onChange={e => setDraft({ ...draft, prompt: e.target.value })} />
      <p className={styles.muted}>使用执行时的 Agent 模型和任务权限，可能联网、修改文件或产生模型费用。计划保存在本机，请勿填写密钥。</p>
      <div className={styles.row}>
        <button className={styles.primary} disabled={busy || !draft.name.trim() || !draft.prompt.trim()}>{draft.id ? '保存修改' : '创建并启用'}</button>
        <Action label="取消" onClick={() => setDraft(null)} />
      </div>
    </form>}
    {!items.length && !draft && <section className={styles.card}><h3>还没有计划</h3>可以从每天整理资料或每周生成工作简报开始。</section>}
    {items.map(item => {
      const runs = tasks.filter(t => t.scheduleId === item.id).sort((a,b) => b.createdAt - a.createdAt)
      return <section className={styles.card} key={item.id}>
        <div className={styles.row}><h3>{item.name}</h3><span>{describe(item)}</span>
          <span className={styles.muted}>{item.enabled ? '下次 ' + new Date(item.next).toLocaleString() : '已暂停'}</span>
        </div>
        <p>{item.prompt}</p>
        {item.issue && <p className={styles.error}>{item.issue}</p>}
        <div className={styles.row}>
          <Action disabled={busy} label="立即运行" onClick={() => apply({ action: 'run', id: item.id })} />
          <Action disabled={busy} label={item.enabled ? '暂停' : '启用'} onClick={() => apply({ action: 'toggle', id: item.id })} />
          <Action disabled={busy || !!draft} label="编辑" onClick={() => setDraft(item)} />
          <Action disabled={busy || !!draft} label="删除" onClick={() => apply({ action: 'delete', id: item.id })} />
        </div>
        {runs.length > 0 && <details><summary>执行记录 · {runs.length}</summary>{runs.map(task =>
          <button className={styles.file} key={task.id} onClick={() => openTask(task.id)}>{new Date(task.createdAt).toLocaleString()} · {task.status === 'completed' ? '已完成' : task.status === 'running' ? '运行中' : task.status === 'pending' ? '排队中' : '查看状态'} →</button>)}</details>}
      </section>
    })}
  </main>
}
