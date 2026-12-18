import AppIcon from './AppIcon'
import { FormButton, FormInput, FormSelect, FormTextarea } from './FormField'
import React, { useCallback, useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Task } from '../../../preload/index';
import { TASK_PHASES } from '../../../shared/taskWorkflow';
import { useAppDialog } from './AppDialogProvider';
import styles from './TaskPanel.module.css';
const labels: Record<Task['status'], string> = { pending: '等待开始', running: '进行中', paused: '已暂停', waiting_for_approval: '待确认', waiting_for_input: '待补充', blocked: '需要处理', completed: '已完成', failed: '执行中断', cancelled: '已停止' };
const active = new Set<Task['status']>(['running', 'pending', 'paused', 'waiting_for_approval']);
const attention = new Set<Task['status']>(['failed', 'blocked', 'waiting_for_input', 'waiting_for_approval']);
function matchesFilter(task: Task, filter: string) {
    return filter === 'all'
        || filter === 'active' && active.has(task.status)
        || filter === 'attention' && attention.has(task.status)
        || filter === 'done' && task.status === 'completed';
}
const time = (value: number) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const phaseName = (task: Task) => TASK_PHASES.find(phase => phase.id === task.workflow?.phase)?.label || (task.status === 'completed' ? '验收完成' : task.status === 'pending' ? '等待调度' : '任务记录');
function ActionIcon({ kind }: { kind: 'pause' | 'resume' | 'stop' | 'restart' | 'delete' }) {
    const paths = { pause: 'M8 5v14M16 5v14', resume: 'm8 5 11 7-11 7V5Z', stop: 'M6 6h12v12H6Z', restart: 'M20 7v5h-5M20 12a8 8 0 1 0-2 5', delete: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5' };
    return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d={paths[kind]} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
const stepKinds = { plan: '计划', thinking: '进度', tool_call: '执行', tool_result: '返回', output: '成果', error: '异常' };
function StepIcon({ type }: { type: keyof typeof stepKinds }) {
    if (type === 'output') return <AppIcon name="check" size={16} />;
    const paths = { plan: 'M8 6h12M8 12h12M8 18h8M4 6h.01M4 12h.01M4 18h.01', thinking: 'm12 3 2.8 6.2L21 12l-6.2 2.8L12 21l-2.8-6.2L3 12l6.2-2.8L12 3Z', tool_call: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16', tool_result: 'M14 3H5v18h14V8l-5-5ZM14 3v5h5M8 12h8M8 16h6', error: 'M12 8v5m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z' };
    return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d={paths[type]} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
function Markdown({ text }: {
    text: string;
}) {
    return <div className={styles.markdown}><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{text}</ReactMarkdown></div>;
}
interface Props {
    selectedTaskId?: string | null;
    onSelectedTaskIdChange?: (id: string | null) => void;
}
export default function TaskPanel({ selectedTaskId, onSelectedTaskIdChange }: Props) {
    const { confirm } = useAppDialog();
    const [tasks, setTasks] = useState<Task[]>([]);
    const [localId, setLocalId] = useState<string | null>(null);
    const [composing, setComposing] = useState(false);
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('all');
    const [requestedTab, setTab] = useState('result');
    const [goal, setGoal] = useState('');
    const [requirements, setRequirements] = useState('');
    const [format, setFormat] = useState('text');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
    const [listRevision, refreshList] = useState(0);
    const selectedId = selectedTaskId ?? localId;
    const sorted = [...tasks].sort((a, b) => b.createdAt - a.createdAt);
    const filtered = sorted.filter(task => matchesFilter(task, filter));
    const term = query.trim().toLocaleLowerCase();
    const visible = term ? filtered.filter(task => task.title.toLocaleLowerCase().includes(term)) : filtered;
    const selected = tasks.find(task => task.id === selectedId) ?? filtered[0];
    const tab = requestedTab === 'sources' && !selected?.evidence?.length ? 'result' : requestedTab;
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
        void window.electronAPI.task.list().then(list => {
            if (disposed)
                return;
            setTasks(list);
            setListState('ready');
            if (!selectedTaskId && list.length)
                setLocalId(list[0].id);
            if (!list.length)
                setComposing(true);
        }).catch(() => { if (!disposed) setListState('error'); });
        const remove = window.electronAPI.task.onUpdate(updated => setTasks(current => current.some(task => task.id === updated.id) ? current.map(task => task.id === updated.id ? updated : task) : [updated, ...current]));
        return () => { disposed = true; remove(); };
    }, [listRevision]);
    useEffect(() => { if (selectedTaskId) {
        setComposing(false);
        setTab('result');
        setError('');
    } }, [selectedTaskId]);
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
        const request = [goal.trim(), requirements.trim() ? `范围与要求：\n${requirements.trim()}` : '', format !== 'text' ? `请生成 ${format} 文件。` : ''].filter(Boolean).join('\n\n');
        const id = await window.electronAPI.task.create(request);
        const list = await window.electronAPI.task.list();
        setTasks(list);
        setQuery('');
        setFilter('all');
        select(id);
        setGoal('');
        setRequirements('');
        setFormat('text');
    });
    const rerun = async (id: string) => {
        if (!await confirm({ title: '重新执行任务', message: '将按原任务要求从头执行，当前执行记录会重置，已生成的文件会保留。', confirmText: '重新执行' }))
            return;
        await action(() => window.electronAPI.task.rerun(id));
    };
    const lastError = selected?.steps.filter(step => step.type === 'error').at(-1)?.content;
    const recoverable = selected?.workflow?.recoverable && ['failed', 'blocked'].includes(selected.status);
    const plan = selected?.steps.filter(step => step.type === 'plan').at(-1)?.content;
    const hasOutput = selected && (selected.result || selected.outputFiles.length > 0);
    const resultLabel = selected?.status === 'completed' ? '成果' : hasOutput ? '草稿与成果' : '进度';
    return <div className={styles.workspace}>
    <aside className={styles.sidebar} aria-label="任务列表">
      <div className={styles.sidebarHeading}>
        <h2>任务中心</h2>
        <FormButton variant="primary" className={styles.createButton} onClick={() => {
          select(null, true)
          requestAnimationFrame(() => document.getElementById('task-goal')?.focus())
        }} aria-label="新建任务">
          <AppIcon name="plus" size={15} />新建任务
        </FormButton>
      </div>
      {!!tasks.length && <div className={styles.search}>
        <AppIcon name="search" size={16} aria-hidden="true" />
        <FormInput search aria-label="搜索任务" placeholder="搜索任务标题" value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') setQuery('')
            if (event.key === 'Enter' && visible.length) select(visible[0].id)
          }} />
      </div>}
      {!!tasks.length && <div className={styles.filters} role="group" aria-label="筛选任务">{[['all', '全部'], ['active', '进行中'], ['attention', '需处理'], ['done', '完成']].map(([id, title]) => <button key={id} aria-pressed={filter === id} onClick={() => changeFilter(id)}>{title}</button>)}</div>}
      <div className={styles.taskList}>
      {listState === 'ready' && !visible.length && <p className={styles.listNote} role="status">{tasks.length ? '没有匹配的任务' : '暂无任务'}</p>}
      {visible.map(task => <button type="button" key={task.id} aria-current={!composing && task.id === selected?.id ? 'true' : undefined} className={`${styles.taskCard} ${!composing && task.id === selected?.id ? styles.selected : ''}`} onClick={() => select(task.id)}>
        <strong title={task.title}>{task.title.replace(/^>\s*/, '')}</strong>
        <span className={styles.cardMeta}><span className={`${styles.dot} ${styles[task.status]}`}/>{labels[task.status]}<time dateTime={new Date(task.updatedAt).toISOString()}>{time(task.updatedAt)}</time></span>
      </button>)}</div>
      {!!tasks.length && <div className={styles.queue}>
        <AppIcon name="activity" size={15} />
        <span>执行 {tasks.filter(t => ['running', 'waiting_for_approval'].includes(t.status)).length}/2</span>
        <span>排队 {tasks.filter(t => t.status === 'pending').length}</span>
        <span>可恢复 {tasks.filter(t => ['blocked', 'failed'].includes(t.status) && t.workflow?.recoverable).length}</span>
      </div>}
    </aside>
    <main className={styles.main}>
      {error && <div className={styles.error} role="alert">{error}<button onClick={() => setError('')} aria-label="关闭提示">×</button></div>}
      {!composing && listState !== 'ready' ? <div className={styles.empty}>
        {listState === 'loading' ? <p role="status">正在读取任务…</p> : <>
          <h3 role="alert">无法读取任务</h3>
          <FormButton onClick={() => { setListState('loading'); refreshList(value => value + 1) }}>重试</FormButton>
        </>}
      </div> : !composing && !selected && tasks.length > 0 ? <div className={styles.empty}><h3>没有符合条件的任务</h3><button className={styles.newButton} onClick={() => changeFilter('all')}>查看全部任务</button></div> : composing || !selected ? <div className={styles.compose}>
        <h1>新建任务</h1>
        <form onSubmit={event => { event.preventDefault(); void create(); }}>
          <label htmlFor="task-goal">需要完成什么？</label>
          <FormTextarea id="task-goal" spellCheck={false} value={goal} maxLength={24000} onChange={event => setGoal(event.target.value)} placeholder="例如：比较两种方案，列出依据、差异与适用条件……" rows={5} required onKeyDown={event => { if (!event.nativeEvent.isComposing && goal.trim() && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void create();
        } }}/>
          <details className={styles.extra}><summary>补充要求（选填）</summary>
          <FormTextarea id="task-scope" aria-label="范围与要求" spellCheck={false} value={requirements} maxLength={24000} onChange={event => setRequirements(event.target.value)} placeholder="时间、地区、已有资料、重点问题，或希望避开的内容" rows={3}/>
          </details>
          <div className={styles.composeBottom}><div><label htmlFor="task-delivery-format">交付方式</label><FormSelect id="task-delivery-format" ariaLabel="交付方式" className={styles.formatSelect} value={format} onChange={setFormat} options={[{value:"text",label:"按目标交付"},{value:"PDF",label:"PDF 报告"},{value:"Markdown",label:"Markdown 文档"},{value:"PPTX",label:"PPT 演示文稿"}]} /></div><button className={styles.primary} disabled={busy || !goal.trim()} type="submit" title="Ctrl / ⌘ + Enter 开始任务">{busy ? '正在创建…' : '开始任务'}</button></div>
        </form>
      </div> : <React.Fragment key={selected.id}>
        <header className={styles.header}>
          <h1>{selected.title.replace(/^>\s*/, '')}</h1>
          <div className={styles.meta}>
            <span className={`${styles.status} ${styles[selected.status]}`}>{labels[selected.status]}</span>
            {selected.workflow && active.has(selected.status) && <span>{phaseName(selected)}</span>}
            <time>创建于 {time(selected.createdAt)}</time>
          </div>
          {selected.status === 'completed' && <FormButton variant="primary" className={styles.controlButton} disabled={busy} onClick={() => void rerun(selected.id)}>
            <ActionIcon kind="restart" />重新执行
          </FormButton>}
          <div className={styles.actions} aria-label="任务操作">
            {selected.status === 'running' && <button className={styles.controlButton} title="暂停后保留进度，可随时继续" disabled={busy} onClick={() => void action(() => window.electronAPI.task.pause(selected.id))}><ActionIcon kind="pause" /><span>暂停任务</span></button>}
            {(selected.status === 'paused' || recoverable) && <button className={`${styles.primary} ${styles.controlButton}`} title="继续处理，复用已完成的工作" disabled={busy} onClick={() => void action(() => window.electronAPI.task.resume(selected.id))}><ActionIcon kind="resume" /><span>{selected.status === 'paused' ? '继续任务' : '从断点继续'}</span></button>}
            {['pending', 'running', 'paused', 'waiting_for_approval', 'waiting_for_input', 'blocked'].includes(selected.status) && <button className={`${styles.controlButton} ${styles.stopButton}`} title="结束本次执行，已有资料和文件会保留" disabled={busy} onClick={() => void action(async () => { if (await confirm({ title: '停止任务', message: '结束本次执行？已取得的资料和文件会保留；暂停可稍后继续。', confirmText: '停止执行' })) return window.electronAPI.task.cancel(selected.id); })}><ActionIcon kind="stop" /><span>停止执行</span></button>}
          </div>
        </header>
        <nav className={styles.tabs} aria-label="任务内容">
          <button aria-pressed={tab === 'result'} onClick={() => setTab('result')}>{resultLabel}</button>
          {!!selected.evidence?.length && <button aria-pressed={tab === 'sources'} onClick={() => setTab('sources')}>资料 {selected.evidence.length}</button>}
          <button aria-pressed={tab === 'activity'} onClick={() => setTab('activity')}>执行记录</button>
        </nav>
        <div className={styles.content} key={tab}>
        {selected.persistenceError && <div className={styles.notice} role="alert"><strong>进度尚未保存</strong><p>{selected.persistenceError}</p><button onClick={() => void action(() => window.electronAPI.task.retrySave())}>重试保存</button></div>}
        {attention.has(selected.status) && <section className={styles.notice} role="status"><strong>{selected.status === 'waiting_for_input' ? '旧任务已暂停' : selected.status === 'waiting_for_approval' ? '等待工具操作确认' : `${phaseName(selected)}阶段需要处理`}</strong><p>{selected.inputRequest || selected.workflow?.failure?.message || lastError || '执行遇到异常，已有进度已保留。'}</p>{recoverable && <small>已完成的资料与工具结果已保存，继续时将复用。</small>}</section>}
        {selected.status === 'completed' && !!selected.evidenceIssues?.length && <section className={styles.notice} role="status"><strong>已交付有限范围结果</strong><p>自动补查后仍有无法核实的事项，成果已列明缺口，未核实草稿未作为结论。无需补充输入。</p></section>}
          {tab === 'result' && <>
            {selected.status !== 'completed' && selected.result && <p className={styles.draftNote}>以下是尚未完成验收的草稿，请结合资料与待核对事项查看。</p>}
            {selected.outputFiles.length > 0 && <section className={styles.section}>{selected.outputFiles.map(file => <button key={file} title={file} className={styles.file} onClick={() => void action(async () => { const failure = await window.electronAPI.openPath(file); if (failure)
                throw new Error(failure); })}><AppIcon name="document" size={22} /><div><strong>{file.split(/[\\/]/).at(-1)}</strong></div><span>打开</span></button>)}</section>}
            {selected.result && <section className={styles.section}><Markdown text={selected.result}/></section>}
            {!hasOutput && active.has(selected.status) && plan && <section className={styles.section}><h3>执行计划</h3><Markdown text={plan} /></section>}
            {!hasOutput && !(plan && active.has(selected.status)) && !attention.has(selected.status) && <p className={styles.muted}>
              {selected.status === 'completed' ? '这条记录没有保存成果。' : selected.status === 'cancelled' ? '任务已停止。' : selected.status === 'paused' ? '继续任务后将恢复执行。' : selected.steps.at(-1)?.label || '正在准备任务…'}
            </p>}
            {!!selected.evidenceIssues?.length && <section className={styles.section}><h3>待核对事项</h3><ul>{selected.evidenceIssues.map(issue => <li key={issue}>{issue}</li>)}</ul></section>}
            {selected.verification && <section className={styles.section}><h3>{selected.verification.passed ? '成果验收通过' : '成果尚未通过验收'}</h3>{selected.verification.checks.map((check, index) => <p key={index}>{check.ok ? <AppIcon name="check" size={14} /> : '·'} {check.message}</p>)}</section>}
            <details className={styles.extra}>
              <summary>任务详情</summary>
              <h3>任务目标</h3>
              <p className={styles.request}>{selected.prompt}</p>
              {plan && (hasOutput || !active.has(selected.status)) && <><h3>执行计划</h3><Markdown text={plan} /></>}
              <div className={styles.actions} aria-label="管理任务">
            {selected.status !== 'completed' && !active.has(selected.status) && <button type="button" className={styles.controlButton} title="从头执行，重新建立执行记录" disabled={busy} onClick={() => void rerun(selected.id)}><ActionIcon kind="restart" /><span>重新执行</span></button>}
            <button className={`${styles.quiet} ${styles.deleteButton}`} title="仅删除任务记录，保留已生成文件" disabled={busy} onClick={() => void action(async () => { if (!await confirm({ message: '删除此任务记录？已生成的文件不会删除。', tone: 'danger' }))
            return; await window.electronAPI.task.delete(selected.id); setTasks(current => current.filter(task => task.id !== selected.id)); select(filtered.find(task => task.id !== selected.id)?.id ?? null); })}><ActionIcon kind="delete" /><span>删除记录</span></button>
              </div>
            </details>
          </>}
          {tab === 'sources' && <><p className={styles.muted}>这里只收录提取到正文的来源。搜索摘要和检索接口不计为原文证据；发布日期仍需核对。</p>{selected.evidence?.length ? selected.evidence.map(source => <article className={styles.source} key={source.url}><div className={styles.sourceMeta}><span>{source.authority === 'official-candidate' ? '官方来源候选' : '网页来源'}</span><time>抓取于 {time(source.fetchedAt)}</time></div><h3><a href={source.url} target="_blank" rel="noreferrer">{source.title} ↗</a></h3><small>{source.host} · 发布日期未核实</small><p>{source.excerpt.slice(0, 420)}</p></article>) : <div className={styles.empty}><h3>暂无原文资料</h3><p>无需外部研究的任务可以直接交付；研究任务会在此保留抓取的来源。</p></div>}</>}
          {tab === 'activity' && <div className={styles.activity}>
            {selected.checkpoint && <p className={styles.muted}>最近检查点 · {time(selected.checkpoint.updatedAt)} · 第 {selected.checkpoint.round} 轮 · {phaseName(selected)}</p>}<p className={styles.muted}>工具调用 {selected.workflow?.calls ?? selected.checkpoint?.toolCallCount ?? 0} 次</p>{selected.steps.map((step, index) => <details key={step.id} className={`${styles.activityStep} ${step.type === 'error' ? styles.activityError : ''} ${step.type === 'output' ? styles.activitySuccess : ''}`}>
              <summary><span className={styles.eventIcon}><StepIcon type={step.type} /></span><div className={styles.eventTitle}><small>步骤 {String(index + 1).padStart(2, '0')} · {stepKinds[step.type]}</small><strong>{step.label}</strong></div><time>{time(step.timestamp)}</time><svg className={styles.chevron} viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m8 10 4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></summary>
              <div className={styles.eventBody}>{step.type === 'plan' || step.type === 'output' ? <Markdown text={step.content} /> : <pre>{step.content}</pre>}</div>
          </details>)}{!selected.steps.length && <p className={styles.muted}>任务正在准备中。</p>}</div>}
        </div>
      </React.Fragment>}
    </main>
  </div>;
}
