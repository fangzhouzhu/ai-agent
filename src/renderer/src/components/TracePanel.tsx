import React, { useEffect, useMemo, useState } from 'react'
import styles from './Diagnostics.module.css'
import AppIcon from './AppIcon'
import { FormButton } from './FormField'
import OperationError from './OperationError'

export type TraceSummary = {
  traceId: string
  startedAt: number
  updatedAt: number
  eventCount: number
  lastEventType: string
}

type TraceEvent =
  | { type: 'request_end'; traceId: string; outcome: 'done' | 'failed' | 'aborted'; at: number }
  | { type: 'model_start'; traceId: string; model: string; messages: number; at: number }
  | { type: 'model_end'; traceId: string; model: string; durationMs: number; at: number }
  | { type: 'route_decision'; traceId: string; route: string; routeMs: number; forcedAgent: boolean; at: number }
  | { type: 'first_token'; traceId: string; model: string; latencyMs: number; at: number }
  | { type: 'tool_start'; traceId: string; tool: string; args: unknown; at: number }
  | { type: 'tool_end'; traceId: string; tool: string; durationMs: number; resultPreview: string; at: number }
  | { type: 'error'; traceId: string; error: { message?: string; code?: string; details?: unknown }; at: number }

type TraceInsight = {
  status: 'success' | 'error' | 'running' | 'idle'
  statusText: string
  startedAt: number | null
  finishedAt: number | null
  totalDurationMs: number | null
  models: string[]
  tools: string[]
  toolCount: number
  messageCount: number | null
  lastError: string | null
}

function formatTraceEventTitle(event: TraceEvent): string {
  if (event.type === 'request_end') return '请求结束'
  if (event.type === 'model_start') return `模型开始：${event.model}`
  if (event.type === 'model_end') return `模型结束：${event.model}`
  if (event.type === 'route_decision') return `路由决策：${event.route}`
  if (event.type === 'first_token') return `首字到达：${event.model}`
  if (event.type === 'tool_start') return `工具开始：${event.tool}`
  if (event.type === 'tool_end') return `工具结束：${event.tool}`
  return `异常：${event.error?.code || event.error?.message || '未知错误'}`
}

function formatTraceEventDetail(event: TraceEvent): string {
  if (event.type === 'request_end') return { done: '执行完成', aborted: '用户已停止', failed: '执行失败' }[event.outcome]
  if (event.type === 'model_start') return `消息数：${event.messages}`
  if (event.type === 'model_end') return `耗时：${event.durationMs} ms`
  if (event.type === 'route_decision') return `路由耗时：${event.routeMs} ms\n强制 Agent：${event.forcedAgent ? '是' : '否'}`
  if (event.type === 'first_token') return `首字耗时：${event.latencyMs} ms`
  if (event.type === 'tool_start') {
    return `参数：${typeof event.args === 'string' ? event.args : JSON.stringify(event.args, null, 2) || '-'}`
  }
  if (event.type === 'tool_end') return `耗时：${event.durationMs} ms\n结果预览：${event.resultPreview || '-'}`
  return `错误信息：${event.error?.message || '未知错误'}${
    event.error?.details ? `\n详细信息：${JSON.stringify(event.error.details, null, 2)}` : ''
  }`
}

function buildTraceInsight(events: TraceEvent[]): TraceInsight {
  if (events.length === 0) {
    return {
      status: 'idle',
      statusText: '暂无数据',
      startedAt: null,
      finishedAt: null,
      totalDurationMs: null,
      models: [],
      tools: [],
      toolCount: 0,
      messageCount: null,
      lastError: null,
    }
  }

  const firstAt = events[0]?.at ?? null
  const lastAt = events[events.length - 1]?.at ?? null
  const models = Array.from(
    new Set(
      events
        .filter((event): event is Extract<TraceEvent, { model: string }> => 'model' in event)
        .map((event) => event.model)
        .filter(Boolean)
    )
  )
  const tools = Array.from(
    new Set(
      events
        .filter((event): event is Extract<TraceEvent, { tool: string }> => 'tool' in event)
        .map((event) => event.tool)
        .filter(Boolean)
    )
  )
  const modelStart = events.find((event): event is Extract<TraceEvent, { type: 'model_start' }> => event.type === 'model_start')
  const lastErrorEvent = [...events]
    .reverse()
    .find((event): event is Extract<TraceEvent, { type: 'error' }> => event.type === 'error')
  const lastEvent = events[events.length - 1]

  let status: TraceInsight['status'] = 'running'
  let statusText = '暂无结束记录'
  if (lastEvent.type === 'request_end') {
    status = lastEvent.outcome === 'failed' ? 'error' : lastEvent.outcome === 'done' ? 'success' : 'idle'
    statusText = formatTraceEventDetail(lastEvent)
  } else if (lastErrorEvent) {
    status = 'error'
    statusText = '执行失败'
  } else if (lastEvent?.type === 'model_end' || lastEvent?.type === 'tool_end') {
    status = 'success'
    statusText = '执行完成'
  }

  return {
    status,
    statusText,
    startedAt: firstAt,
    finishedAt: status === 'running' ? null : lastAt,
    totalDurationMs: status !== 'running' && firstAt !== null && lastAt !== null ? Math.max(lastAt - firstAt, 0) : null,
    models,
    tools,
    toolCount: events.filter(event => event.type === 'tool_start').length,
    messageCount: modelStart?.messages ?? null,
    lastError: lastErrorEvent?.error?.message || lastErrorEvent?.error?.code || null,
  }
}

const eventNames: Record<TraceEvent['type'], string> = {
  request_end: '请求结束', model_start: '开始调用模型', model_end: '模型返回',
  route_decision: '路由决策', first_token: '首字到达', tool_start: '开始调用工具',
  tool_end: '工具返回', error: '执行异常',
}

function timestamp(at: number | null) {
  return at === null ? '—' : new Date(at).toLocaleString('zh-CN', { hour12: false })
}

type Props = { traceSummaries: TraceSummary[]; loading?: boolean; failed?: boolean }

export default function TracePanel({ traceSummaries, loading, failed }: Props) {
  const [selected, setActiveTraceId] = useState('')
  const activeTraceId = traceSummaries.find(trace => trace.traceId === selected)?.traceId ?? traceSummaries[0]?.traceId
  const [revision, refresh] = useState(0)
  const [detail, setDetail] = useState<{ id: string; events: TraceEvent[]; error?: string; busy?: boolean }>()
  const current = detail?.id === activeTraceId ? detail : undefined
  const busy = !current || current.busy
  const insight = useMemo(() => buildTraceInsight(current?.events ?? []), [current?.events])
  const reload = () => refresh(n => n + 1)
  useEffect(() => {
    if (!activeTraceId) return
    let live = true
    setDetail(prev => ({ id: activeTraceId, events: prev?.id === activeTraceId ? prev.events : [], busy: true }))
    window.electronAPI.diagnostics.getTrace(activeTraceId).then(events => {
      if (live) setDetail({ id: activeTraceId, events: events as TraceEvent[] })
    }).catch(error => {
      if (live) setDetail(prev => ({ id: activeTraceId, events: prev?.events ?? [], error: error?.message || '无法读取运行记录。' }))
    })
    return () => { live = false }
  }, [activeTraceId, revision, traceSummaries])

  if (!activeTraceId) return failed ? null : <div className={styles.empty} role="status">
    <AppIcon name="activity" size={22} />
    {loading ? '正在加载运行记录…' : '暂无运行记录。发送消息或执行任务后，可在这里查看详情。'}
  </div>

  return <div className={styles.workspace}>
    <section className={styles.list} aria-label="运行记录">
      <h3>运行记录 <span>{traceSummaries.length}</span></h3>
      <div className={styles.rows}>
        {traceSummaries.map(trace => (
          <button key={trace.traceId} aria-pressed={trace.traceId === activeTraceId}
            type="button" className={styles.row} onClick={() => setActiveTraceId(trace.traceId)}>
            <span className={styles.rowTitle}>
              <strong>{trace.eventCount ? eventNames[trace.lastEventType as TraceEvent['type']] || trace.lastEventType : '等待事件'}</strong>
              <span>{trace.eventCount} 个事件</span>
            </span>
            <code title={trace.traceId}>{trace.traceId}</code>
            <span>{trace.updatedAt ? `更新于 ${timestamp(trace.updatedAt)}` : '暂无更新时间'}</span>
          </button>
        ))}
      </div>
    </section>
    <section className={styles.detail} aria-label="运行记录详情">
      <div className={styles.toolbar}>
        <h3>运行详情</h3>
        <FormButton className={styles.refresh} disabled={busy} aria-busy={!!busy} onClick={reload}>
          <AppIcon name="refresh" size={16} />{busy ? '刷新中…' : '刷新详情'}
        </FormButton>
      </div>
      <div className={styles.scroll} key={activeTraceId} tabIndex={0} aria-label="详情与原始事件">
        <div className={styles.id}>Trace ID <code>{activeTraceId}</code></div>
        {current?.error && <OperationError error={current.error} retry={reload} />}
        {current?.events.length ? <>
          <div className={styles.summary}>
            <span className={styles.status} data-status={insight.status}>{insight.statusText}</span>
            <span>总耗时 <strong>{insight.totalDurationMs === null ? '—' : `${insight.totalDurationMs} ms`}</strong></span>
            <span>消息数 <strong>{insight.messageCount ?? '—'}</strong></span>
            <span>工具调用 <strong>{insight.toolCount}</strong></span>
          </div>
          <dl className={styles.facts}>
            <div><dt>开始时间</dt><dd>{timestamp(insight.startedAt)}</dd></div>
            <div><dt>结束时间</dt><dd>{timestamp(insight.finishedAt)}</dd></div>
            <div><dt>涉及模型</dt><dd>{insight.models.join('、') || '无'}</dd></div>
            <div><dt>涉及工具</dt><dd>{insight.tools.join('、') || '无'}</dd></div>
          </dl>
          {insight.lastError && <p className={styles.error}>最近错误：{insight.lastError}</p>}
          <h3>原始事件 <span>{current.events.length}</span></h3>
          <ol className={styles.timeline}>
            {current.events.map((event, index) => (
              <li key={index} data-type={event.type}>
                <div className={styles.eventMeta}><code>{event.type}</code><time>{timestamp(event.at)}</time></div>
                <strong>{formatTraceEventTitle(event)}</strong>
                <pre>{formatTraceEventDetail(event)}</pre>
              </li>
            ))}
          </ol>
        </> : !current?.error && <div className={styles.empty} role="status">
          {busy ? '正在加载运行详情…' : '这条记录暂无事件详情。'}
        </div>}
      </div>
    </section>
  </div>
}
