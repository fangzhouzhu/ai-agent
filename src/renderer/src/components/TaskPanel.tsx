import { SwitchButton } from './Switch'
import { MarkdownPre, AnswerTable } from './AnswerMarkdown'
import { UIMessage, OpenUISurface, UIHost, type Surface, type Fields } from './OpenUISurface'
import { DraftAction } from './MessageBlocks'
import { showModalWithFocusReturn } from './AppDialogProvider'
import ResultFile from './ResultFile'
import { literalAnswer } from '../../../shared/literalAnswer'
import { taskOutcome } from '../taskOutcome'
import AppIcon, { type IconName } from './AppIcon'
import AppMenu, { ActionMenu } from './AppMenu'
import type { Schedule } from '../../../shared/automation'
import ModelSelect, { modelLabel, type ModelSource } from './ModelSelect'
import { defaultConversationModel } from '../modelSettings'
import AutomationPanel, { activeRun, describe, planMenu, useSchedules } from "./AutomationPanel"
import { DisclosureChevron, TaskAction } from './TaskAction'
import { PrimaryButton, FormButton, FormInput, FormSelect, FormTextarea } from './FormField'
import React, { useCallback, useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Task, TaskStep } from '../../../preload/index';
import { TASK_PHASES } from '../../../shared/taskWorkflow';
import { useAppDialog } from './AppDialogProvider';
import { ApprovalAction, type useApprovals } from './ApprovalInbox';
import styles from './TaskPanel.module.css';
const labels: Record<Task['status'], string> = { pending: '等待开始', running: '进行中', paused: '已暂停', waiting_for_approval: '待审批', waiting_for_input: '待补充', blocked: '需要处理', completed: '已完成', failed: '执行中断', cancelled: '已停止' };
const active = new Set<Task['status']>(['running', 'pending', 'paused', 'waiting_for_approval']);
const attention = new Set<Task['status']>(['failed', 'blocked', 'waiting_for_input', 'waiting_for_approval']);

const formatOptions = [
  { value: 'auto', label: '自动' },
  { value: 'PDF', label: 'PDF' },
  { value: 'Markdown', label: 'Markdown' },
  { value: 'PPTX', label: 'PPTX' },
]
function taskRequest(goal: string, format: string) {
  return format === 'auto' ? goal.trim() : `${goal.trim()}\n\n请生成 ${format} 文件。`
}

function taskModel(task: Task) {
  return task.draftPrompt && task.draftModelSelection !== undefined ? task.draftModelSelection ?? undefined : task.modelSelection
}

function TaskEditor({ task, close, source }: { source: ModelSource; task: Task; close: (result?: 'saved' | 'started') => void }) {
  const dialog = React.useRef<HTMLDialogElement>(null)
  const prompt = task.draftPrompt ?? task.prompt
  const suffix = /\n\n请生成 (PDF|Markdown|PPTX) 文件。$/.exec(prompt)
  const [goal, setGoal] = useState(() => suffix ? prompt.slice(0, suffix.index) : prompt)
  const [format, setFormat] = useState(suffix?.[1] ?? 'auto')
  const [selection, setSelection] = useState(() => taskModel(task))
  const [run, setRun] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  React.useLayoutEffect(() => {
    const restore = showModalWithFocusReturn(dialog.current!)
    dialog.current!.querySelector('textarea')?.focus()
    return restore
  }, [])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (saving || !goal.trim()) return
    setSaving(true)
    setError('')
    try {
      if (!await window.electronAPI.task.edit(task.id, taskRequest(goal, format), run, selection ?? null)) {
        setError('任务状态已变化，暂时无法保存。请检查任务状态后重试。')
        return
      }
      close(run ? 'started' : 'saved')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSaving(false)
    }
  }

  return <dialog className={styles.editor} aria-labelledby="edit-task-title" ref={dialog}
    onCancel={event => { event.preventDefault(); if (!saving) close() }}>
    <form onSubmit={submit} aria-busy={saving}>
      <h2 id="edit-task-title">编辑任务</h2>
      <div className={styles.editorBody}>
        <label htmlFor="edit-task-goal">任务要求</label>
        <FormTextarea id="edit-task-goal" rows={8} required maxLength={100000} disabled={saving}
          value={goal} onChange={event => setGoal(event.target.value)} />
        <label htmlFor="edit-task-format">输出格式</label>
        <FormSelect id="edit-task-format" ariaLabel="输出格式" options={formatOptions}
          disabled={saving} value={format} onChange={setFormat} />
        <label htmlFor="edit-task-model">执行模型</label>
        <ModelSelect {...source} task id="edit-task-model" disabled={saving} selection={selection} onChange={setSelection} />
        <label className={styles.autoRun}><input type="checkbox" checked={run} disabled={saving}
          onChange={event => setRun(event.target.checked)} />保存后自动执行</label>
        <p>{run ? '将从头执行并重置上次执行记录，已生成的文件会保留。' : '保存后保留上次结果，稍后可点击“开始执行”。'}
          {task.scheduleId && '仅修改本次任务，不影响定时计划。'}</p>
      </div>
      {error && <p role="alert">{error}</p>}
      <footer>
        <FormButton variant="cancel" disabled={saving} onClick={() => close()}>取消</FormButton>
        <PrimaryButton icon={run ? 'play' : 'check'} type="submit" disabled={saving || !goal.trim()}>
          {saving ? '正在保存…' : run ? '保存并执行' : '保存修改'}
        </PrimaryButton>
      </footer>
    </form>
  </dialog>
}

function TaskStatus({ task }: { task: Task }) {
    if (task.draftPrompt) return <span className={styles.status} data-state="draft">待执行</span>
    const outcome = taskOutcome(task)
    const state = task.status === 'completed' && outcome ? 'partial' : task.status
    return <span className={styles.status} data-state={state}>
        {state === 'completed' && <AppIcon name="check" size={14}/>}
        {state === 'partial' && <span className={styles.halfCircle} aria-hidden="true"/>}
        {outcome ?? labels[task.status]}
    </span>
}

function TaskTypeIcon({ task }: { task: Task }) {
    const icon = task.scheduleId ? 'clock' : task.outputFiles.some(path => /\.pptx$/i.test(path)) ? 'slides' : 'document'
    const label = icon === 'clock' ? '定时任务' : icon === 'slides' ? '演示文稿任务' : '普通任务'
    return <span className={styles.taskType} role="img" aria-label={label} title={label}>
        <AppIcon name={icon} size={18} className={icon === 'clock' ? styles.scheduled : styles[icon]}/>
    </span>
}
function matchesFilter(task: Task, filter: string) {
    if (task.draftPrompt) return filter === 'all' || filter === 'attention'
    return filter === 'all'
        || filter === 'active' && active.has(task.status)
        || filter === 'attention' && attention.has(task.status)
        || filter === 'done' && task.status === 'completed';
}
const time = (value: number) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const phaseName = (task: Task) => TASK_PHASES.find(phase => phase.id === task.workflow?.phase)?.label || (task.status === 'completed' ? taskOutcome(task) ?? '验收完成' : task.status === 'pending' ? '等待调度' : '任务记录');
const stepKinds = { plan: '计划', thinking: '进度', tool_call: '执行', tool_result: '返回', output: '成果', error: '异常' };
const stepIcons: Record<TaskStep['type'], IconName> = {
    plan: 'list', thinking: 'activity', tool_call: 'code', tool_result: 'document', output: 'check', error: 'alert',
};
function Markdown({ text, task }: { text:string; task?:Task }) {
    const [panel,open] = useState<Surface>()
    const [fields,save] = useState<Record<string,Fields>>({})
    const [draft,setDraft] = useState<string | null>(null)
    const dialog = React.useRef<HTMLDialogElement>(null)
    React.useLayoutEffect(()=>{
        if (panel && dialog.current) return showModalWithFocusReturn(dialog.current)
    },[panel])
    const message = {id:task?.id ?? '',answerView:task?.answerView ?? 'markdown',openUIState:fields}
    const host = {open,save:(surface:Surface,value:Fields)=>save(old=>({...old,[surface.key]:value}))}
    return <UIHost.Provider value={host}><UIMessage.Provider value={message}>
      <div className="markdown-body">
        {task && /^\s*root\s*=\s*Stack\s*\(/.test(text)
          ? <OpenUISurface code={text}/>
          : <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
              pre:MarkdownPre, table:AnswerTable,
              a:({children,href})=><a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
            }}>{text}</ReactMarkdown>}
      </div>
      {panel && <dialog className={styles.interactive} ref={dialog} aria-label="任务交互工作区" onCancel={()=>open(undefined)}>
        <header><strong>{panel.title}</strong><FormButton onClick={()=>open(undefined)}>关闭</FormButton></header>
        <div>
          <DraftAction.Provider value={setDraft}><OpenUISurface code={panel.code} panel={panel}/></DraftAction.Provider>
          {draft !== null && <label>操作草稿<FormTextarea value={draft} onChange={event=>setDraft(event.target.value)}/></label>}
        </div>
      </dialog>}
    </UIMessage.Provider></UIHost.Provider>
}
type Attempt = NonNullable<Task['attempts']>[number];

function duration(ms: number) {
    if (ms < 1000) return '不足 1 秒';
    const seconds = Math.floor(ms / 1000);
    return [seconds >= 3600 && Math.floor(seconds / 3600) + ' 小时',
        seconds >= 60 && Math.floor(seconds / 60) % 60 + ' 分', seconds % 60 + ' 秒'].filter(Boolean).join(' ');
}

function Elapsed({ attempt, live }: { attempt: Attempt; live: boolean }) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (!live || attempt.endedAt != null) return;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [live, attempt.startedAt, attempt.endedAt]);
    const end = attempt.endedAt ?? (live ? now : undefined);
    if (end == null || end < attempt.startedAt) return null;
    return <span title="从提交本次执行起计时，包含排队与暂停">本次耗时 {duration(end - attempt.startedAt)}</span>;
}

function EventList({ steps, highlights }: { steps: TaskStep[]; highlights: boolean }) {
    const visible = highlights ? steps.filter((step, index) =>
        (step.type !== 'tool_result' && step.type !== 'thinking') || index === steps.length - 1
    ) : steps;
    return <div className={styles.events}>
      {visible.map(step => <details key={step.id} className={styles.event} data-kind={step.type}>
        <summary>
          <time dateTime={new Date(step.timestamp).toISOString()} title={new Date(step.timestamp).toLocaleString()}>
            {new Date(step.timestamp).toLocaleTimeString('zh-CN', { hour12: false })}
          </time>
          <span className={styles.eventIcon}><AppIcon name={stepIcons[step.type]} size={16} /></span>
          <strong>{step.label}</strong><small>{stepKinds[step.type]}</small><DisclosureChevron />
        </summary>
        <div className={styles.eventBody}>{step.type === 'plan' || step.type === 'output'
          ? <Markdown text={step.content} /> : <pre>{step.content}</pre>}</div>
      </details>)}
    </div>;
}

function Activity({ task, config }: { config: ModelSource['modelConfig']; task: Task }) {
    const [highlights, setHighlights] = useState(false);
    const attempts = task.attempts ?? [];
    const legacy = task.steps.slice(0, attempts[0]?.firstStep ?? task.steps.length);
    const calls = task.workflow?.calls ?? task.checkpoint?.toolCallCount;
    return <section className={styles.activity} aria-label="执行时间线">
      <div className={styles.timelineMeta}>
        <strong>共 {task.steps.length} 条事件</strong>
        <button type="button" aria-pressed={highlights} className={styles.highlightToggle}
          title="显示计划、工具调用、成果、异常和每段的最后一条事件"
          onClick={() => setHighlights(value => !value)}>只看关键事件</button>
        {calls != null && <span>工具调用 {calls} 次</span>}
        {task.checkpoint && <span>检查点 {time(task.checkpoint.updatedAt)} · 第 {task.checkpoint.round} 轮 · {phaseName(task)}</span>}
      </div>
      {attempts.map((attempt, index) => {
        const steps = task.steps.slice(attempt.firstStep, attempts[index + 1]?.firstStep);
        const errors = steps.filter(step => step.type === 'error').length;
        const latest = index === attempts.length - 1;
        return <details key={index} className={styles.run} open={latest}>
          <summary>
            <DisclosureChevron />
            <strong>{attempt.resumed ? '断点继续' : '开始执行'}</strong>
            <time>{new Date(attempt.startedAt).toLocaleString('zh-CN', {
              month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
            })}</time>
            <Elapsed attempt={attempt} live={latest && active.has(task.status)} />
            {errors > 0 && <span className={styles.failure}>{errors} 条异常</span>}
          </summary>
          {attempt.modelSelection && <p className={styles.modelName}>执行模型 · {modelLabel(config, attempt.modelSelection)}</p>}
          <EventList highlights={highlights} steps={steps} />
        </details>;
      }).reverse()}
      {!!legacy.length && <section className={styles.legacy}>
        <h3>历史事件</h3>
        <p className={styles.muted}>未记录运行边界，按原顺序显示。{legacy.length > 1 && legacy.at(-1)!.timestamp >= legacy[0].timestamp &&
          '首末事件相隔 ' + duration(legacy.at(-1)!.timestamp - legacy[0].timestamp)}</p>
        <EventList highlights={highlights} steps={legacy} />
      </section>}
      {!task.steps.length && <p className={styles.muted}>暂无执行事件</p>}
    </section>;
}

interface Props {
    source: ModelSource
    approvals?: ReturnType<typeof useApprovals>;
    taskJump?: number;
    selectedTaskId?: string | null;
    onSelectedTaskIdChange?: (id: string | null) => void;
}
type PlanContext = { id: string; position: { top: number; left: number }; trigger: HTMLButtonElement }

const PlanRow = React.memo(function PlanRow({ item, selected, disabled, pending, currentItem, choose, toggle, openMenu }: {
  item: Schedule
  selected: boolean
  disabled: boolean
  pending: boolean
  currentItem: React.RefObject<HTMLButtonElement>
  choose: (id: string) => void
  toggle: (id: string) => void
  openMenu: (context: PlanContext) => void
}) {
  return <div className={styles.planRow}
    onContextMenu={event => {
      event.preventDefault()
      if (disabled || pending) return
      const trigger = (event.target as Element).closest('button') ?? event.currentTarget.querySelector('button')!
      const rect = trigger.getBoundingClientRect()
      openMenu({ id: item.id, trigger, position: { left: event.clientX || rect.left, top: event.clientY || rect.bottom } })
    }}>
    <button className={styles.taskCard} disabled={disabled} onClick={() => choose(item.id)}
      aria-current={selected || undefined} ref={selected ? currentItem : undefined}>
      <AppIcon name="clock" size={18} className={styles.scheduled}/><strong title={item.name}>{item.name}</strong>
      <span className={styles.cardMeta}>{describe(item)}{item.issue && <span title={item.issue} className={styles.failure}><AppIcon name="alert" size={14}/></span>}</span>
    </button>
    <SwitchButton checked={item.enabled} aria-label={(item.enabled ? '暂停' : '启用') + item.name}
      disabled={disabled} aria-busy={pending} aria-disabled={pending} onClick={() => toggle(item.id)}/>
  </div>
})

export default function TaskPanel({ source, approvals, taskJump, selectedTaskId, onSelectedTaskIdChange }: Props) {
    const { confirm } = useAppDialog();
    const [tasks, setTasks] = useState<Task[]>([]);
    const [localId, setLocalId] = useState<string | null>(null);
    const currentItem = React.useRef<HTMLButtonElement>(null);
    const [editing, setEditing] = useState<Task | null>(null)
    const [composing, setComposing] = useState(false);
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('all');
    const [tab, setTab] = useState('result');
    const [goal, setGoal] = useState('');
    const [format, setFormat] = useState('auto');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
    const [listRevision, refreshList] = useState(0);
    const [selection, setSelection] = useState<Task['modelSelection']>()
    const schedules = useSchedules(defaultConversationModel(source.modelConfig, source.modelConfig.agent))
    const [context, setContext] = useState<PlanContext | null>(null)
    const closeContext = useCallback(() => setContext(null), [])
    const [planning, setPlanning] = useState(false)
    const [planQuery, setPlanQuery] = useState('')
    const [enabled, setEnabled] = useState<boolean | null>(null)
    const [ascending, setAscending] = useState(false)
    const [byName, setByName] = useState(false)
    const plans = schedules.items.filter(item =>
        (enabled === null || item.enabled === enabled) && item.name.toLowerCase().includes(planQuery.trim().toLowerCase()))
    if (byName) plans.sort((a,b) => a.name.localeCompare(b.name,'zh-CN'))
    const schedule = plans.find(item => item.id === schedules.id) ?? plans[0]
    const names = new Map(schedules.items.map(item => [item.id, item]))
    const target = context && plans.find(item => item.id === context.id)
    const running = target && tasks.find(task => task.scheduleId === target.id && activeRun(task))
    const taskTitle = (task: Task) => task.draftPrompt?.slice(0, 60) || (task.scheduleId && names.get(task.scheduleId)?.name) || task.title
    function showPlans(id?: string) {
        setPlanQuery('')
        setEnabled(null)
        schedules.choose(id)
        setPlanning(true)
    }
    // A badge jump can target the already selected task while a plan or draft is open.
    React.useLayoutEffect(() => {
        if (!taskJump) return
        setPlanning(false)
        setComposing(false)
        setQuery('')
        setFilter('all')
        setTab('result')
        setError('')
    }, [taskJump])
    const selectedId = selectedTaskId ?? localId;
    const sorted = [...tasks].sort((a, b) => b.createdAt - a.createdAt);
    const filtered = sorted.filter(task => matchesFilter(task, filter));
    const term = query.trim().toLocaleLowerCase();
    const visible = term ? filtered.filter(task => (taskTitle(task) + task.title).toLocaleLowerCase().includes(term)) : filtered;
    // Outside search, keep a live task selected when its status changes filters.
    const selected = (term ? visible : tasks).find(task => task.id === selectedId) ?? visible[0];
    const originPlan = selected?.scheduleId ? names.get(selected.scheduleId) : undefined
    useEffect(() => {
        currentItem.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [selected?.id, composing, filter, query, planning, schedule?.id, ascending, taskJump]);

    const select = useCallback((id: string | null, createNew = false) => { setLocalId(id); onSelectedTaskIdChange?.(id); setComposing(createNew); setTab('result'); setError(''); }, [onSelectedTaskIdChange]);
    const changeFilter = (next: string) => {
        setQuery('');
        setFilter(next);
        const target = selected && matchesFilter(selected, next) ? selected : sorted.find(task => matchesFilter(task, next));
        select(target?.id ?? null);
    };
    useEffect(() => {
        if (selected && !matchesFilter(selected, filter))
            setFilter('all');
    }, [selected, filter]);
    useEffect(() => {
        let disposed = false;
        const updates = new Map<string, Task>();
        let loading = true;
        void window.electronAPI.task.list().then(list => {
            if (disposed)
                return;
            loading = false;
            setTasks([...updates.values(), ...list.filter(task => !updates.has(task.id))]);
            updates.clear();
            setListState('ready');
            if (!selectedTaskId && list.length)
                setLocalId(list[0].id);
        }).catch(() => { loading = false; if (!disposed) setListState('error'); });
        const remove = window.electronAPI.task.onUpdate(updated => {
            if (loading) updates.set(updated.id, updated)
            setTasks(current => current.some(task => task.id === updated.id) ? current.map(task => task.id === updated.id ? updated : task) : [updated, ...current]);
        });
        return () => { disposed = true; remove(); };
    }, [listRevision]);
    // Recover missed task events (e.g. after sleep) without resetting the selected plan.
    useEffect(() => {
        if (!planning || listState !== 'ready') return
        let disposed = false
        let pending = false
        const timer = window.setInterval(async () => {
            if (pending) return
            pending = true
            try {
                const list = await window.electronAPI.task.list()
                // A newer push or deletion wins over an older in-flight snapshot.
                if (!disposed) setTasks(current => current === tasks ? list : current)
            } catch { /* Keep the current snapshot and retry on the next tick. */ }
            finally { pending = false }
        }, 15000)
        return () => { disposed = true; window.clearInterval(timer) }
    }, [planning, listState, tasks])
    function openRun(task: Task) {
        setPlanning(false)
        setQuery('')
        setFilter('all')
        select(task.id)
        if (task.status !== 'completed') setTab('activity')
    }
    const retryHistory = () => { setListState('loading'); refreshList(value => value + 1) }
    const action = async (work: () => Promise<unknown>) => {
        if (busy)
            return;
        setBusy(true);
        setError('');
        try {
            if (await work() === false)
                setError('当前状态无法执行此操作，请检查最新任务状态。');
        }
        catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
        }
        finally {
            setBusy(false);
        }
    };
    const create = () => action(async () => {
        if (!goal.trim())
            return false;
        const request = taskRequest(goal, format);
        const id = await window.electronAPI.task.create(request, null, undefined, undefined, selection);
        const list = await window.electronAPI.task.list();
        setTasks(list);
        setQuery('');
        setFilter('all');
        select(id);
        setGoal('');
        setFormat('auto');
        setSelection(undefined);
    });
    const rerun = async (id: string) => {
        if (!await confirm({ title: '重新执行任务', message: '将按原任务要求从头执行，当前执行记录会重置，已生成的文件会保留。', confirmText: '重新执行' }))
            return;
        await action(() => window.electronAPI.task.rerun(id));
    };
    const attempt = selected?.attempts?.at(-1);
    const latest = selected && selected.steps.length > (attempt?.firstStep ?? 0) ? selected.steps.at(-1) : undefined;
    const lastError = latest?.type === 'error' ? latest.content : undefined;
    const recoverable = !selected?.draftPrompt && selected?.workflow?.recoverable && ['failed', 'blocked'].includes(selected.status);
    const plan = selected?.steps.filter(step => step.type === 'plan').at(-1)?.content;
    const accepted = selected?.verification?.passed && !selected.evidenceIssues?.length;
    const hasOutput = selected && (selected.result.trim() || selected.outputFiles.length > 0);
    const resultLabel = selected?.draftPrompt ? '上次结果' : selected?.status === 'completed' ? '任务结果' : hasOutput ? '草稿与成果' : '进度';
    const reason = selected?.inputRequest || selected?.workflow?.failure?.message || lastError;
    return <div className={styles.workspace}><div className={styles.layout}>
    <aside className={styles.sidebar} aria-label="任务列表">
      <div className={styles.sidebarHeading}>
        <h2>任务中心</h2>
        <ActionMenu label="新建" icon="plus" primary className={styles.create} disabled={busy || schedules.busy} items={[
          { label:'新建任务', icon:'tasks', onSelect: () => {
            setPlanning(false)
            select(null, true)
            requestAnimationFrame(() => document.getElementById('task-goal')?.focus())
          }},
          { label:'新建计划', icon:'clock', onSelect: () => {
            if (schedules.draft) setPlanning(true)
            else {
              showPlans()
              schedules.openEditor()
            }
          }}
        ]}>新建<DisclosureChevron /></ActionMenu>
      </div>
      <div className={styles.mode} role="group" aria-label="任务中心视图">
        <button aria-current={!planning ? 'page' : undefined} onClick={() => setPlanning(false)}><AppIcon name="tasks" size={18}/>任务</button>
        <button aria-current={planning ? 'page' : undefined} onClick={() => setPlanning(true)}><AppIcon name="clock" size={18}/>定时计划</button>
      </div>
      <div className={styles.toolbar}>
        <div className={styles.search}>
          <AppIcon name="search" size={16}/>
          <FormInput search aria-label={planning ? '搜索计划' : '搜索任务'} placeholder={planning ? '搜索计划' : '搜索任务'}
            value={planning ? planQuery : query} onChange={event => (planning ? setPlanQuery : setQuery)(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') (planning ? setPlanQuery : setQuery)('')
              if (event.key === 'Enter') {
                if (planning && plans.length && !schedules.draft) schedules.choose(plans[0].id)
                if (!planning && visible.length) select(visible[ascending ? visible.length - 1 : 0].id)
              }
            }}/>
        </div>
        <ActionMenu label="列表排序" icon="sliders" className={styles.sort} items={planning ? [
          {label:'默认顺序', onSelect:()=>setByName(false)}, {label:'按计划名称', onSelect:()=>setByName(true)}
        ] : [
          {label:'最新创建优先', onSelect:()=>setAscending(false)}, {label:'最早创建优先', onSelect:()=>setAscending(true)}
        ]}/>
      </div>
      {planning ? <>
        <div className={styles.filters} role="group" aria-label="筛选计划">
          {([null,true,false] as const).map(value => <button key={String(value)} aria-pressed={enabled === value}
            onClick={() => setEnabled(value)}>{value === null ? '全部' : value ? '已启用' : '已暂停'} {schedules.items.filter(item => value === null || item.enabled === value).length}</button>)}
        </div>
        <div className={styles.taskList} onScroll={closeContext}>
          {plans.map(item => <PlanRow key={item.id} item={item} selected={item === schedule && !schedules.draft}
            disabled={!!schedules.draft || schedules.busy} pending={schedules.toggling.includes(item.id)}
            currentItem={currentItem} choose={schedules.choose} toggle={schedules.toggle} openMenu={setContext}/>)}
        </div>
        {context && target && <AppMenu label="计划快捷操作" width={168}
          position={context.position} returnFocusTo={context.trigger} onClose={closeContext}
          items={[
            { label: running ? '查看本次运行' : '立即执行', icon: running ? 'activity' : 'play',
              onSelect: () => {
                if (running) return openRun(running)
                schedules.choose(target.id)
                void schedules.apply({ action: 'run', id: target.id })
              } },
            { label: '编辑计划', icon: 'edit', onSelect: () => schedules.openEditor(target) },
            ...planMenu(target, schedules.apply)
          ]}/>}
      </> : <>
        <div className={styles.filters} role="group" aria-label="筛选任务">{[['all', '全部'], ['active', '进行中'], ['attention', '需处理'], ['done', '已完成']].map(([id, title]) => <button key={id} aria-pressed={filter === id} onClick={() => changeFilter(id)}>{title}</button>)}</div>
        <div className={styles.taskList}>
          {listState === 'ready' && !visible.length && <p className={styles.listNote} role="status">{tasks.length ? '没有匹配的任务' : '暂无任务'}</p>}
          {(ascending ? [...visible].reverse() : visible).map(task => <button type="button" key={task.id} ref={!composing && task.id === selected?.id ? currentItem : undefined}
            aria-current={!composing && task.id === selected?.id || undefined} className={styles.taskCard} onClick={() => select(task.id)}>
            <TaskTypeIcon task={task}/>
            <strong title={task.draftPrompt || task.title}>{taskTitle(task).replace(/^>\s*/, '')}</strong>
            <TaskStatus task={task}/>
            <time title={time(task.updatedAt)}>{new Date(task.updatedAt).toDateString() === new Date().toDateString() ? time(task.updatedAt).slice(-5) : new Date(task.updatedAt).toLocaleDateString('zh-CN',{month:'numeric', day:'numeric'})}</time>
          </button>)}
        </div>
      </>}
      {listState === 'ready' && <div className={styles.queue}>
        <AppIcon name="activity" size={16} />
        <span>执行 {tasks.filter(t => ['running', 'waiting_for_approval'].includes(t.status)).length}/2</span>
        <span>排队 {tasks.filter(t => t.status === 'pending').length}</span>
        <span>可恢复 {tasks.filter(t => ['blocked', 'failed'].includes(t.status) && t.workflow?.recoverable).length}</span>
      </div>}
    </aside>
    {planning ? <AutomationPanel source={source} key={schedule?.id} schedules={schedules} item={schedule} tasks={sorted}
      openTask={openRun} historyState={listState} retryHistory={retryHistory}/> : <main className={styles.main}>
      {error && <div className={styles.error} role="alert">{error}<button onClick={() => setError('')} aria-label="关闭提示" title="关闭提示"><AppIcon name="close" size={16} /></button></div>}
      {!composing && listState !== 'ready' ? <div className={styles.empty}>
        {listState === 'loading' ? <p role="status">正在读取任务…</p> : <>
          <h3 role="alert">无法读取任务</h3>
          <FormButton onClick={() => { setListState('loading'); refreshList(value => value + 1) }}>重试</FormButton>
        </>}
      </div> : !composing && !selected && tasks.length > 0 ? (
        <div className={styles.noMatches}>
          <span className={styles.noMatchesIcon} aria-hidden="true"><AppIcon name="tasks" size={30} /></span>
          <h3 role="status">
            {term ? '没有匹配的任务' : filter === 'active' ? '暂无进行中的任务' : filter === 'attention' ? '暂无需要处理的任务' : '暂无已完成的任务'}
          </h3>
          <FormButton variant="outline" onClick={() => changeFilter('all')}>查看全部任务</FormButton>
        </div>
      ) : composing || !selected ? <div className={styles.compose}>
        <h1>新建任务</h1>
        <form onSubmit={event => { event.preventDefault(); void create(); }}>
          <label htmlFor="task-goal">需要完成什么？</label>
          <FormTextarea id="task-goal" spellCheck={false} value={goal} maxLength={24000} onChange={event => setGoal(event.target.value)} placeholder="描述任务目标、具体要求和期望的成果……" rows={5} required onKeyDown={event => { if (!event.nativeEvent.isComposing && goal.trim() && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void create();
        } }}/>
          <label htmlFor="task-model">执行模型</label>
          <ModelSelect {...source} task id="task-model" disabled={busy} selection={selection} onChange={setSelection} />
          <div className={styles.composeBottom}>
            <div className={styles.outputFormat}>
              <label htmlFor="task-delivery-format">输出格式</label>
              <FormSelect
                id="task-delivery-format"
                ariaLabel="输出格式"
                size="compact"
                className={styles.formatSelect}
                value={format}
                onChange={setFormat}
                options={formatOptions}
              />
            </div>
            <PrimaryButton icon="play" disabled={busy || !goal.trim()} type="submit" title="Ctrl / ⌘ + Enter 开始任务">{busy ? '正在创建…' : '开始任务'}</PrimaryButton>
          </div>
        </form>
      </div> : <React.Fragment key={selected.id}>
        <header className={styles.header}>
          <h1 title={selected.draftPrompt || selected.title}>{taskTitle(selected).replace(/^>\s*/, '')}</h1>
          <div className={styles.meta}>
            <TaskStatus task={selected}/>
            {approvals && <ApprovalAction waiting={selected.status === 'waiting_for_approval'} inbox={approvals} conversationId={`task:${selected.id}`} />}
            {selected.workflow && active.has(selected.status) && <span>{phaseName(selected)}</span>}
            <time>{time(selected.createdAt)}</time>{attempt && <Elapsed attempt={attempt} live={active.has(selected.status)} />}
          </div>
          <div className={styles.actions} role="group" aria-label="任务操作">
            {selected.draftPrompt && <PrimaryButton icon="play" disabled={busy}
              onClick={() => void action(async () => {
                if (!await window.electronAPI.task.rerun(selected.id)) return false
                setTab('result')
              })}>开始执行</PrimaryButton>}
            {!selected.draftPrompt && selected.status === 'completed' && <PrimaryButton icon="restart" aria-label="重新执行" disabled={busy} onClick={() => void rerun(selected.id)}>重新执行</PrimaryButton>}
            {selected.status === 'running' && <TaskAction icon="pause" label="暂停任务" hint="保留进度，可随时继续"
              disabled={busy} onClick={() => void action(() => window.electronAPI.task.pause(selected.id))} />}
            {(selected.status === 'paused' || recoverable) && <TaskAction icon="play"
              label={selected.status === 'paused' ? '继续任务' : '从断点继续'} hint="复用已完成的工作"
              disabled={busy} onClick={() => void action(() => window.electronAPI.task.resume(selected.id))} />}
            {!selected.draftPrompt && ['pending', 'running', 'paused', 'waiting_for_approval', 'waiting_for_input', 'blocked'].includes(selected.status) &&
              <TaskAction icon="stop" label="停止执行" hint="保留已有资料和文件" disabled={busy} onClick={() => void action(async () => {
                if (await confirm({ title: '停止任务', message: '结束本次执行？已取得的资料和文件会保留；暂停可稍后继续。', confirmText: '停止执行' }))
                  return window.electronAPI.task.cancel(selected.id);
              })} />}
            <ActionMenu icon="more" label="更多任务操作" disabled={busy} items={[
              ...(active.has(selected.status) ? [] : [
                { label:'编辑任务', icon:'edit' as const, onSelect: () => setEditing(selected) }
              ]),
              { label:'删除记录', icon:'trash', danger:true, onSelect: () => void action(async () => {
                  if (!await confirm({ message: '删除此任务记录？已生成的文件不会删除。', tone: 'danger' })) return;
                  await window.electronAPI.task.delete(selected.id);
                  setTasks(current => current.filter(task => task.id !== selected.id));
                  select(filtered.find(task => task.id !== selected.id)?.id ?? null);
                }) }
            ]}/>
          </div>
        </header>
        {originPlan && <button className={styles.origin} onClick={() => showPlans(originPlan.id)}>
          <AppIcon name="clock" size={16}/><span>来自定时计划　{originPlan.name} · {describe(originPlan)}</span>
          <strong>管理计划 <AppIcon name="openExternal" size={15}/></strong>
        </button>}
        {active.has(selected.status) && latest && <div role="status" className={styles.currentEvent}>
          <AppIcon name="activity" size={15} />最近事件 <strong>{latest.label}</strong><time>{time(latest.timestamp)}</time>
        </div>}
        <nav className={styles.tabs} aria-label="任务内容">
          <button aria-pressed={tab === 'result'} onClick={() => setTab('result')}>{resultLabel}</button>
          <button aria-pressed={tab === 'activity'} onClick={() => setTab('activity')}>{selected.draftPrompt ? '上次执行记录' : '执行记录'}</button>
          <button aria-pressed={tab === 'details'} onClick={() => setTab('details')}>任务详情</button>
        </nav>
        <div className={styles.content} key={tab}>
        {selected.persistenceError && <div className={styles.notice} role="alert"><strong>进度尚未保存</strong><p>{selected.persistenceError}</p><button onClick={() => void action(() => window.electronAPI.task.retrySave())}>重试保存</button></div>}
        {!selected.draftPrompt && attention.has(selected.status) && <section className={styles.attention} role="status">
          <div>
            <strong>{selected.status === 'waiting_for_input' ? '旧任务已暂停'
              : selected.status === 'waiting_for_approval' ? '等待工具操作确认'
              : selected.workflow ? phaseName(selected) + '阶段需要处理' : labels[selected.status]}</strong>
            {recoverable && <span>可从最近的检查点继续</span>}
          </div>
          {reason && <details><summary><DisclosureChevron />查看原因</summary><p>{reason}</p></details>}
        </section>}
          {tab === 'result' && <>
            {selected.status !== 'completed' && selected.result && <p className={styles.draftNote}>草稿尚未完成验收。</p>}
            {selected.outputFiles.length > 0 && <section className={styles.files} aria-label="生成文件">{selected.outputFiles.map(file => <ResultFile key={file} path={file} taskView/>)}</section>}
            {selected.result.trim() && <article aria-label="任务正文" className={styles.answer}>{literalAnswer(selected.prompt) !== undefined
              ? <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selected.result}</div>
              : <Markdown key={selected.id} task={selected} text={selected.result}/>}</article>}
            {!hasOutput && active.has(selected.status) && plan && <section className={styles.section}><h3>执行计划</h3><Markdown text={plan} /></section>}
            {!hasOutput && !(plan && active.has(selected.status)) && !attention.has(selected.status) && <p className={styles.muted}>
              {selected.status === 'completed' ? '这条记录没有保存成果。' : selected.status === 'cancelled' ? '任务已停止。' : selected.status === 'paused' ? '继续任务后将恢复执行。' : latest?.label || '正在准备任务…'}
            </p>}
            {!!selected.evidenceIssues?.length && <section className={styles.section}><h3>待核对事项</h3><ul>{selected.evidenceIssues.map(issue => <li key={issue}>{issue}</li>)}</ul></section>}
            {!!selected.evidence?.length && <details className={styles.extra}>
              <summary><DisclosureChevron />参考来源（{selected.evidence.length}）</summary>
              {selected.evidence.map(source => <article className={styles.source} key={source.url}><div className={styles.sourceMeta}><span>{source.authority === 'official-candidate' ? '官方来源候选' : '网页来源'}</span><time>抓取于 {time(source.fetchedAt)}</time></div><h3><a href={source.url} target="_blank" rel="noreferrer">{source.title} <AppIcon name="openExternal" size={14} /></a></h3><small>{source.host} · 发布日期未核实</small><p>{source.excerpt.slice(0, 420)}</p></article>)}
            </details>}
            {selected.verification && <details className={styles.extra}><summary><DisclosureChevron />成果验收
              <span className={accepted ? styles.completed : styles.failure}>{accepted ? '已通过' : '尚未通过'}</span></summary>{selected.verification.checks.map((check, index) => <p key={index}>{check.ok ? <AppIcon name="check" size={14} /> : '·'} {check.message}</p>)}</details>}
          </>}
          {tab === 'details' && <section className={styles.extra}>
              <time>创建于 {time(selected.createdAt)}</time><h3>任务目标</h3>
              <p className={styles.modelName}>执行模型 · {modelLabel(source.modelConfig, taskModel(selected))}</p>
              <p className={styles.request}>{selected.draftPrompt ?? selected.prompt}</p>
              {selected.draftPrompt && <p className={styles.muted}>修改已保存。开始执行后会重置上次执行记录，已生成的文件会保留。</p>}
              {!selected.draftPrompt && plan && (hasOutput || !active.has(selected.status)) && <><h3>执行计划</h3><Markdown text={plan} /></>}
              <div className={styles.actions} aria-label="管理任务">
                {!selected.draftPrompt && selected.status !== 'completed' && !active.has(selected.status) &&
                  <TaskAction icon="restart" label="重新执行" hint="从头执行，重新建立执行记录"
                    disabled={busy} onClick={() => void rerun(selected.id)} />}
              </div>
            </section>}
          {tab === 'activity' && <Activity config={source.modelConfig} task={selected} />}
        </div>
      </React.Fragment>}
    </main>}
    {editing && <TaskEditor source={source} task={editing} close={saved => {
      setEditing(null)
      if (saved) {
        setQuery('')
        setFilter('all')
        select(editing.id)
        if (saved === 'saved') setTab('details')
      }
    }}/>}
  </div></div>;
}
