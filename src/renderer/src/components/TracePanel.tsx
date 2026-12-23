import React, { useEffect, useMemo, useState } from 'react'
import styles from '../App.module.css'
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

export default function TracePanel({ traceSummaries }: { traceSummaries: TraceSummary[] }) {
  const [selected, setActiveTraceId] = useState('')
  const activeTraceId = traceSummaries.find(trace => trace.traceId === selected)?.traceId ?? traceSummaries[0]?.traceId
  const [revision, refresh] = useState(0)
  const [detail, setDetail] = useState<{ id: string; events: TraceEvent[]; error?: string }>()
  const isTraceDetailLoading = detail?.id !== activeTraceId
  const activeTraceEvents = useMemo(() => isTraceDetailLoading ? [] : detail?.events ?? [], [isTraceDetailLoading, detail])
  const activeTraceInsight = useMemo(() => buildTraceInsight(activeTraceEvents), [activeTraceEvents])
  useEffect(() => {
    if (!activeTraceId) return
    let live = true
    setDetail(undefined)
    window.electronAPI.diagnostics.getTrace(activeTraceId).then(events => {
      if (live) setDetail({ id: activeTraceId, events: events as TraceEvent[] })
    }).catch(error => {
      if (live) setDetail({ id: activeTraceId, events: [], error: error.message || '无法读取运行记录。' })
    })
    return () => { live = false }
  }, [activeTraceId, revision, traceSummaries])

  return <div className={styles.traceWorkspace}>
    <div className={styles.traceList} aria-label="运行记录">
      {traceSummaries.map((trace) => (
        <button
          key={trace.traceId} aria-pressed={trace.traceId === activeTraceId}
          type="button"
          className={`${styles.traceCard} ${styles.traceListItem} ${
            activeTraceId === trace.traceId ? styles.traceCardActive : ''
          }`}
          onClick={() => setActiveTraceId(trace.traceId)}
        >
          <div className={styles.traceHeader}>
            <code>{trace.traceId}</code>
            <span>{trace.lastEventType}</span>
          </div>
          <div className={styles.traceMeta}>
            <span>{trace.eventCount} 个事件</span>
            <span>更新于 {new Date(trace.updatedAt).toLocaleString('zh-CN')}</span>
          </div>
        </button>
      ))}
      {traceSummaries.length === 0 && (
        <div className={styles.emptyHint}>暂无 Trace。执行一次聊天、RAG 或任务后会出现在这里。</div>
      )}
    </div>
    {traceSummaries.length > 0 && (
      <div className={styles.traceDetailCard} key={activeTraceId} tabIndex={0} aria-label="运行记录详情">
        <div className={styles.traceDetailHeader}>
          <button type="button" className={styles.routeTitle} onClick={() => refresh(n => n + 1)}>刷新详情</button>
          <div className={styles.routeHint}>
            {activeTraceId ? `当前 Trace：${activeTraceId}` : '请选择一条 Trace'}
          </div>
        </div>
        {isTraceDetailLoading ? (
          <div className={styles.emptyHint}>正在加载 Trace 详情...</div>
        ) : detail?.error ? <OperationError error={detail.error} retry={() => refresh(n => n + 1)} /> : activeTraceEvents.length > 0 ? (
          <>
            <div className={styles.traceInsightGrid}>
              <div className={styles.metricCard}>
                <div className={styles.metricLabel}>执行状态</div>
                <div
                  className={`${styles.metricValue} ${
                    activeTraceInsight.status === 'error'
                      ? styles.traceStatusError
                      : activeTraceInsight.status === 'success'
                        ? styles.traceStatusSuccess
                        : styles.traceStatusRunning
                  }`}
                >
                  {activeTraceInsight.statusText}
                </div>
              </div>
              <div className={styles.metricCard}>
                <div className={styles.metricLabel}>总耗时</div>
                <div className={styles.metricValue}>
                  {activeTraceInsight.totalDurationMs !== null
                    ? `${activeTraceInsight.totalDurationMs} ms`
                    : '—'}
                </div>
              </div>
              <div className={styles.metricCard}>
                <div className={styles.metricLabel}>涉及模型</div>
                <div className={styles.metricValue}>
                  {activeTraceInsight.models.join('、') || '无'}
                </div>
              </div>
              <div className={styles.metricCard}>
                <div className={styles.metricLabel}>涉及工具</div>
                <div className={styles.metricValue}>
                  {activeTraceInsight.tools.join('、') || '无'}
                </div>
              </div>
            </div>
            <div className={styles.traceSummaryCard}>
              <div className={styles.traceSummaryRow}>
                <span className={styles.metricLabel}>开始时间</span>
                <span className={styles.metricValue}>
                  {activeTraceInsight.startedAt
                    ? new Date(activeTraceInsight.startedAt).toLocaleString('zh-CN')
                    : '—'}
                </span>
              </div>
              <div className={styles.traceSummaryRow}>
                <span className={styles.metricLabel}>结束时间</span>
                <span className={styles.metricValue}>
                  {activeTraceInsight.finishedAt
                    ? new Date(activeTraceInsight.finishedAt).toLocaleString('zh-CN')
                    : '—'}
                </span>
              </div>
              <div className={styles.traceSummaryRow}>
                <span className={styles.metricLabel}>消息数</span>
                <span className={styles.metricValue}>
                  {activeTraceInsight.messageCount ?? '—'}
                </span>
              </div>
              <div className={styles.traceSummaryRow}>
                <span className={styles.metricLabel}>工具数</span>
                <span className={styles.metricValue}>
                  {activeTraceInsight.toolCount}
                </span>
              </div>
              {activeTraceInsight.lastError && (
                <div className={styles.traceErrorBanner}>
                  最近错误：{activeTraceInsight.lastError}
                </div>
              )}
            </div>
            <div className={styles.traceEventSectionTitle}>原始事件</div>
            <div className={styles.traceEventList}>
              {activeTraceEvents.map((event, index) => (
                <div
                  key={`${event.traceId}-${event.type}-${event.at}-${index}`}
                  className={styles.traceEventItem}
                >
                  <div className={styles.traceEventTop}>
                    <span className={styles.traceEventType}>{event.type}</span>
                    <span className={styles.traceEventTime}>
                      {new Date(event.at).toLocaleString('zh-CN')}
                    </span>
                  </div>
                  <div className={styles.traceEventTitle}>
                    {formatTraceEventTitle(event)}
                  </div>
                  <pre className={styles.traceEventDetail}>
                    {formatTraceEventDetail(event)}
                  </pre>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className={styles.emptyHint}>当前 Trace 暂无可展示的事件详情。</div>
        )}
      </div>
    )}
  </div>
}
