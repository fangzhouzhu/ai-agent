import React, { useEffect, useRef, useState } from 'react'
import type { Task } from '../../../preload'
import type { Frequency, Plan, Schedule, ScheduleChange } from '../../../shared/automation'
import AppIcon from './AppIcon'
import { FormButton, FormInput, FormNumberInput, FormSelect, FormTextarea, FormTimeInput } from './FormField'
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
const taskStatusLabels: Record<Task['status'], string> = {
  completed: '已完成', running: '运行中', pending: '排队中', paused: '已暂停', blocked: '需要处理',
  cancelled: '已停止', failed: '执行中断', waiting_for_approval: '待确认', waiting_for_input: '待补充',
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
  const [notice, setNotice] = useState('')
  const editorTrigger = useRef<HTMLButtonElement | null>(null)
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
  function openEditor(plan: Plan & { id?: string }, trigger: HTMLButtonElement) {
    editorTrigger.current = trigger
    setError('')
    setNotice('')
    setDraft(plan)
  }
  function closeEditor() {
    setDraft(null)
    requestAnimationFrame(() => {
      const trigger = editorTrigger.current
      if (trigger?.isConnected) trigger.focus()
    })
  }
  async function apply(request: ScheduleChange) {
    if (busy) return
    if (request.action === 'delete') {
      const item = items.find(plan => plan.id === request.id)
      if (!item || !await confirm({ title: `删除计划“${item.name}”？`, message: '将停止后续调度。已创建的任务和成果会保留。', confirmText: '删除', tone: 'danger' })) return
    }
    setBusy(true); setError(''); setNotice('')
    try {
      setItems(await api.automation.change(request))
      if (request.action === 'save') closeEditor()
      if (request.action === 'run') setNotice('已提交本次运行，可在计划的执行记录中查看进度。')
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <main className={panelStyles.page + ' ' + styles.page}>
    <div className={styles.header}>
      <div>
        <h1 className={styles.title}>定时任务</h1>
        <p className={styles.headerNote}>计划按本机时间执行。请保持 Sage 运行，可最小化到托盘。</p>
      </div>
      <FormButton variant="primary" className={styles.createBtn} disabled={!!draft || busy} onClick={event => openEditor(blank, event.currentTarget)}>
        <AppIcon name="plus" size={16} />新建计划
      </FormButton>
    </div>
    {listError && <div className={panelStyles.row}><p role="alert" className={panelStyles.error}>{listError}</p><FormButton onClick={() => setListRevision(value => value + 1)}>重试</FormButton></div>}
    {error && <p role="alert" className={panelStyles.error}>{error}</p>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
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
        <FormButton disabled={busy} onClick={closeEditor}>取消</FormButton>
      </div>
    </form>}
    {loading && <p role="status" className={panelStyles.muted}>正在读取定时计划…</p>}
    {!loading && !listError && !items.length && !draft && <section className={styles.empty}>
      <AppIcon name="clock" size={24} />
      <h3>还没有计划</h3>
      <p>可以从每天整理资料或每周生成工作简报开始。</p>
    </section>}
    {!!items.length && <div className={styles.plans}>{items.map(item => {
      const runs = tasks.filter(t => t.scheduleId === item.id).sort((a,b) => b.createdAt - a.createdAt)
      return <section className={styles.card} key={item.id}>
        <div className={styles.cardHead}>
          <span className={styles.planIcon}><AppIcon name="clock" size={18} /></span>
          <div className={styles.planInfo}>
            <div className={styles.planTitle}>
              <h2 className={styles.cardTitle}>{item.name}</h2>
              <span className={`${styles.badge} ${item.enabled ? styles.badgeEnabled : ''}`}>{item.enabled ? '已启用' : '已暂停'}</span>
            </div>
            <div className={styles.planTiming}>
              <span>{describe(item)}</span>
              {item.enabled && <time dateTime={new Date(item.next).toISOString()}>下次运行 {new Date(item.next).toLocaleString()}</time>}
            </div>
          </div>
          <div className={styles.actions}>
            <FormButton variant="outline" disabled={busy} onClick={() => apply({ action: 'run', id: item.id })}>立即运行</FormButton>
            <FormButton disabled={busy} onClick={() => apply({ action: 'toggle', id: item.id })}>{item.enabled ? '暂停' : '启用'}</FormButton>
            <FormButton disabled={busy || !!draft} onClick={event => openEditor(item, event.currentTarget)}>编辑</FormButton>
            <FormButton className={styles.deleteAction} disabled={busy || !!draft} onClick={() => apply({ action: 'delete', id: item.id })}>删除</FormButton>
          </div>
        </div>
        <p className={styles.prompt}>{item.prompt}</p>
        {item.issue && <p className={styles.issue}>{item.issue}</p>}
        {runs.length > 0 && <details className={styles.history}>
          <summary>执行记录 · {runs.length}</summary>
          <div className={styles.historyList}>
            {runs.map(task =>
              <button className={styles.historyItem} key={task.id} onClick={() => openTask(task.id)} type="button">
                <span className={styles.historyStatus + ' ' + statusClass(task.status)}>{taskStatusLabels[task.status]}</span>
                <span className={styles.historyTime}>{new Date(task.createdAt).toLocaleString()}</span>
                <span className={styles.historyArrow}>→</span>
              </button>
            )}
          </div>
        </details>}
      </section>
    })}</div>}
    <p className={panelStyles.muted}>上次任务仍在运行时会跳过本次。离线错过超过 90 秒的计划不会补跑。</p>
  </main>
}
