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
const time = (value: number) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const phaseName = (task: Task) => TASK_PHASES.find(phase => phase.id === task.workflow?.phase)?.label || (task.status === 'completed' ? '验收完成' : task.status === 'pending' ? '等待调度' : '任务记录');
function ActionIcon({ kind }: { kind: 'pause' | 'resume' | 'stop' | 'restart' | 'delete' }) {
    const paths = { pause: 'M8 5v14M16 5v14', resume: 'm8 5 11 7-11 7V5Z', stop: 'M6 6h12v12H6Z', restart: 'M20 7v5h-5M20 12a8 8 0 1 0-2 5', delete: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5' };
    return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d={paths[kind]} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
function CheckIcon() {
    return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
const stepKinds = { plan: '计划', thinking: '进度', tool_call: '执行', tool_result: '返回', output: '成果', error: '异常' };
function StepIcon({ type }: { type: keyof typeof stepKinds }) {
    if (type === 'output') return <CheckIcon />;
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
    const [filter, setFilter] = useState('all');
    const [tab, setTab] = useState('overview');
    const [goal, setGoal] = useState('');
    const [requirements, setRequirements] = useState('');
    const [format, setFormat] = useState('text');
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const selectedId = selectedTaskId ?? localId;
    const selected = tasks.find(task => task.id === selectedId);
    const select = useCallback((id: string | null) => { setLocalId(id); onSelectedTaskIdChange?.(id); setComposing(!id); setTab('overview'); setInput(''); setError(''); }, [onSelectedTaskIdChange]);
    useEffect(() => {
        let disposed = false;
        void window.electronAPI.task.list().then(list => {
            if (disposed)
                return;
            setTasks(list);
            if (!selectedTaskId && list.length)
                setLocalId(list[0].id);
            if (!list.length)
                setComposing(true);
        }).catch(reason => { if (!disposed)
            setError(String(reason)); });
        const remove = window.electronAPI.task.onUpdate(updated => setTasks(current => current.some(task => task.id === updated.id) ? current.map(task => task.id === updated.id ? updated : task) : [updated, ...current]));
        return () => { disposed = true; remove(); };
    }, []);
    useEffect(() => { if (selectedTaskId) {
        setComposing(false);
        setTab('overview');
        setInput('');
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
        select(id);
        setGoal('');
        setRequirements('');
    });
    const filtered = tasks.filter(task => filter === 'all' || filter === 'active' && active.has(task.status) || filter === 'attention' && attention.has(task.status) || filter === 'done' && task.status === 'completed');
    const lastError = selected?.steps.filter(step => step.type === 'error').at(-1)?.content;
    const recoverable = selected?.workflow?.recoverable && ['failed', 'blocked'].includes(selected.status);
    const phaseIndex = TASK_PHASES.findIndex(phase => phase.id === selected?.workflow?.phase);
    return <div className={styles.workspace}>
    <aside className={styles.sidebar}>
      <div className={styles.sidebarHeading}><div><span className={styles.eyebrow}>WORKSPACE</span><h2>任务</h2></div><span className={styles.count}>{tasks.length}</span></div>
      <button className={styles.newButton} onClick={() => select(null)}>＋ 新建任务</button>
      <div className={styles.filters} aria-label="筛选任务">{[['all', '全部'], ['active', '进行中'], ['attention', '需处理'], ['done', '完成']].map(([id, title]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{title}</button>)}</div>
      <div className={styles.taskList}>{filtered.sort((a, b) => b.createdAt - a.createdAt).map(task => <button key={task.id} className={`${styles.taskCard} ${!composing && task.id === selectedId ? styles.selected : ''}`} onClick={() => select(task.id)}>
        <div className={styles.cardMeta}><span className={`${styles.dot} ${styles[task.status]}`}/>{labels[task.status]}<time>{time(task.updatedAt)}</time></div>
        <strong>{task.title.replace(/^>\s*/, '')}</strong>
        <span className={styles.cardFoot}>{phaseName(task)}<span>{task.evidence?.length || 0} 份资料 · {task.outputFiles.length} 个文件</span></span>
      </button>)}{!filtered.length && <p className={styles.muted}>这里还没有任务。</p>}</div>
      <div className={styles.sidebarFoot}>进度自动保存 · 完成后可查看成果</div>
    </aside>
    <main className={styles.main}>
      {error && <div className={styles.error} role="alert">{error}<button onClick={() => setError('')} aria-label="关闭提示">×</button></div>}
      {composing || !selected ? <div className={styles.compose}>
        <span className={styles.eyebrow}>NEW TASK</span><h1>把目标变成成果</h1><p className={styles.lead}>描述要完成的事。任务会按需研究、执行、核对，并保留每一步进度。</p>
        <form onSubmit={event => { event.preventDefault(); void create(); }}>
          <label htmlFor="task-goal">需要完成什么？</label>
          <textarea id="task-goal" value={goal} maxLength={24000} onChange={event => setGoal(event.target.value)} placeholder="例如：比较两种方案，列出依据、差异与适用条件……" rows={5} required onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void create();
        } }}/>
          <label htmlFor="task-scope">范围与要求 <span>选填</span></label>
          <textarea id="task-scope" value={requirements} maxLength={24000} onChange={event => setRequirements(event.target.value)} placeholder="时间、地区、已有资料、重点问题，或希望避开的内容" rows={3}/>
          <div className={styles.composeBottom}><label>交付方式<select aria-label="交付方式" value={format} onChange={event => setFormat(event.target.value)}><option value="text">按目标交付</option><option value="PDF">PDF 报告</option><option value="Markdown">Markdown 文档</option><option value="PPTX">PPT 演示文稿</option></select></label><button className={styles.primary} disabled={busy || !goal.trim()} type="submit">{busy ? '正在创建…' : '开始任务 →'}</button></div>
        </form>
        <div className={styles.examples}>{['整理资料并注明来源', '分析问题与比较方案', '基于现有内容生成报告'].map(example => <button key={example} onClick={() => setGoal(example)}>{example} ↗</button>)}</div>
      </div> : <>
        <header className={styles.header}><div><div className={styles.breadcrumb}>任务工作台 <span>/ {labels[selected.status]}</span></div><h1>{selected.title.replace(/^>\s*/, '')}</h1><div className={styles.meta}><span className={`${styles.status} ${styles[selected.status]}`}>{labels[selected.status]}</span><span>创建于 {time(selected.createdAt)}</span></div></div>
          <div className={styles.actions} aria-label="任务操作">
            {selected.status === 'running' && <button className={styles.controlButton} title="暂停后保留进度，可随时继续" disabled={busy} onClick={() => void action(() => window.electronAPI.task.pause(selected.id))}><ActionIcon kind="pause" /><span>暂停任务<small>保留当前进度</small></span></button>}
            {(selected.status === 'paused' || recoverable) && <button className={`${styles.primary} ${styles.controlButton}`} title="继续处理，复用已完成的工作" disabled={busy} onClick={() => void action(() => window.electronAPI.task.resume(selected.id))}><ActionIcon kind="resume" /><span>{selected.status === 'paused' ? '继续任务' : '从断点继续'}<small>复用已有进度</small></span></button>}
            {['pending', 'running', 'paused', 'waiting_for_approval', 'waiting_for_input', 'blocked'].includes(selected.status) && <button className={`${styles.controlButton} ${styles.stopButton}`} title="结束本次执行，已有资料和文件会保留" disabled={busy} onClick={() => void action(async () => { if (await confirm({ title: '停止任务', message: '结束本次执行？已取得的资料和文件会保留；暂停可稍后继续。', confirmText: '停止执行' })) return window.electronAPI.task.cancel(selected.id); })}><ActionIcon kind="stop" /><span>停止执行<small>结束本次运行</small></span></button>}
            {!active.has(selected.status) && <button className={styles.controlButton} title="从头执行，重新建立执行记录" disabled={busy} onClick={() => void action(async () => { if (!await confirm({ message: '从头开始执行此任务？已生成的文件会保留，当前执行记录将重新建立。' }))
            return; return window.electronAPI.task.rerun(selected.id); })}><ActionIcon kind="restart" /><span>重新开始<small>从头执行目标</small></span></button>}
            <button className={`${styles.quiet} ${styles.deleteButton}`} title="仅删除任务记录，保留已生成文件" disabled={busy} onClick={() => void action(async () => { if (!await confirm({ message: '删除此任务记录？已生成的文件不会删除。', tone: 'danger' }))
            return; await window.electronAPI.task.delete(selected.id); setTasks(current => current.filter(task => task.id !== selected.id)); select(null); })}><ActionIcon kind="delete" /><span>删除记录</span></button>
          </div>
        </header>
        <div className={styles.progress} aria-label="任务阶段">{TASK_PHASES.map((phase, index) => {
            const done = index < phaseIndex || selected.status === 'completed';
            const current = index === phaseIndex && selected.status !== 'completed';
            const stateLabel = selected.status === 'paused' ? '已暂停' : attention.has(selected.status) ? '待处理' : '进行中';
            return <div key={phase.id} className={`${styles.phase} ${done ? styles.phaseDone : ''} ${current ? styles.phaseCurrent : ''}`} aria-current={current ? 'step' : undefined}>
                <span className={styles.phaseIcon}>{done ? <CheckIcon /> : current ? <span className={styles.currentDot} /> : index + 1}</span>
                <div className={styles.phaseText}><strong>{phase.label}</strong><small>{done ? '已完成' : current ? stateLabel : '待开始'}</small></div>
            </div>;
        })}</div>
        {selected.persistenceError && <div className={styles.notice} role="alert"><strong>进度尚未保存</strong><p>{selected.persistenceError}</p><button onClick={() => void action(() => window.electronAPI.task.retrySave())}>重试保存</button></div>}
        {attention.has(selected.status) && <section className={styles.notice} role="status"><strong>{selected.status === 'waiting_for_input' ? '补充条件后继续' : selected.status === 'waiting_for_approval' ? '等待工具操作确认' : `${phaseName(selected)}阶段需要处理`}</strong><p>{selected.inputRequest || selected.workflow?.failure?.message || lastError || '请检查已有资料与任务范围。'}</p>{recoverable && <small>已完成的资料与工具结果已保存，继续时将复用。</small>}</section>}
        <nav className={styles.tabs} aria-label="任务内容">{[['overview', '概览'], ['result', selected.status === 'completed' ? '成果' : '草稿与成果'], ['sources', `资料 ${selected.evidence?.length || 0}`], ['activity', '执行记录']].map(([id, title]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{title}</button>)}</nav>
        <div className={styles.content}>
          {tab === 'overview' && <>
            <div className={styles.summaryGrid}><div><span>当前阶段</span><strong>{phaseName(selected)}</strong></div><div><span>工具调用</span><strong>{selected.workflow?.calls ?? selected.checkpoint?.toolCallCount ?? 0}<small> / {selected.strategy?.budget.calls ?? '—'}</small></strong></div><div><span>已保留资料</span><strong>{selected.evidence?.length || 0}<small> 份</small></strong></div></div>
            <section className={styles.section}><h3>任务目标</h3><p className={styles.request}>{selected.prompt}</p></section>
            <section className={styles.section}><h3>执行计划</h3>{selected.steps.some(step => step.type === 'plan') ? <div className={styles.planSteps}><Markdown text={selected.steps.filter(step => step.type === 'plan').at(-1)!.content}/></div> : <p className={styles.muted}>{selected.status === 'running' ? '正在理解目标并制定计划…' : '暂无计划。'}</p>}</section>
            {selected.evidenceIssues?.length ? <section className={styles.section}><h3>待核对事项</h3><ul>{selected.evidenceIssues.map(issue => <li key={issue}>{issue}</li>)}</ul></section> : null}
          </>}
          {tab === 'result' && <>
            {selected.status !== 'completed' && selected.result && <p className={styles.draftNote}>以下是尚未完成验收的草稿，请结合资料与待核对事项查看。</p>}
            {selected.outputFiles.length > 0 && <section className={styles.section}><h3>交付文件</h3>{selected.outputFiles.map(file => <button key={file} className={styles.file} onClick={() => void action(async () => { const failure = await window.electronAPI.openPath(file); if (failure)
                throw new Error(failure); })}><span>↗</span><div><strong>{file.split(/[\\/]/).at(-1)}</strong><small>{file}</small></div><span>打开</span></button>)}</section>}
            {selected.result ? <section className={styles.section}><Markdown text={selected.result}/></section> : <div className={styles.empty}><h3>成果会出现在这里</h3><p>完成资料整理与核对后，任务将生成正文及所需文件。</p></div>}
            {selected.verification && <section className={styles.section}><h3>{selected.verification.passed ? '成果验收通过' : '成果尚未通过验收'}</h3>{selected.verification.checks.map((check, index) => <p key={index}>{check.ok ? '✓' : '·'} {check.message}</p>)}</section>}
          </>}
          {tab === 'sources' && <><p className={styles.muted}>这里只收录提取到正文的来源。搜索摘要和检索接口不计为原文证据；发布日期仍需核对。</p>{selected.evidence?.length ? selected.evidence.map(source => <article className={styles.source} key={source.url}><div className={styles.sourceMeta}><span>{source.authority === 'official-candidate' ? '官方来源候选' : '网页来源'}</span><time>抓取于 {time(source.fetchedAt)}</time></div><h3><a href={source.url} target="_blank" rel="noreferrer">{source.title} ↗</a></h3><small>{source.host} · 发布日期未核实</small><p>{source.excerpt.slice(0, 420)}</p></article>) : <div className={styles.empty}><h3>暂无原文资料</h3><p>无需外部研究的任务可以直接交付；研究任务会在此保留抓取的来源。</p></div>}</>}
          {tab === 'activity' && <div className={styles.activity}>{selected.steps.map((step, index) => <details key={step.id} className={`${styles.activityStep} ${step.type === 'error' ? styles.activityError : ''} ${step.type === 'output' ? styles.activitySuccess : ''}`}>
              <summary><span className={styles.eventIcon}><StepIcon type={step.type} /></span><div className={styles.eventTitle}><small>步骤 {String(index + 1).padStart(2, '0')} · {stepKinds[step.type]}</small><strong>{step.label}</strong></div><time>{time(step.timestamp)}</time><svg className={styles.chevron} viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m8 10 4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></summary>
              <div className={styles.eventBody}>{step.type === 'plan' || step.type === 'output' ? <Markdown text={step.content} /> : <pre>{step.content}</pre>}</div>
          </details>)}{!selected.steps.length && <p className={styles.muted}>任务正在准备中。</p>}</div>}

          {(selected.status === 'waiting_for_input' || selected.status === 'blocked') && <form className={styles.inputCard} onSubmit={event => { event.preventDefault(); void action(async () => { const accepted = await window.electronAPI.task.submitInput(selected.id, input); if (accepted)
            setInput(''); return accepted; }); }}><h3>补充信息或调整范围</h3><p>{selected.inputRequest || '可以提供来源、说明范围或补充其他条件。修改目标后将重新规划。'}</p><textarea aria-label="补充任务信息" rows={3} value={input} maxLength={64000} onChange={event => setInput(event.target.value)}/><button className={styles.primary} disabled={busy || !input.trim()} type="submit">补充并重新规划</button></form>}
        </div>
      </>}
    </main>
  </div>;
}
