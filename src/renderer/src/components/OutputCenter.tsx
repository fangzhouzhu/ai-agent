import { FormInput, FormSelect } from './FormField'
import React, { useEffect, useState } from 'react'
import type { Output, OutputPreview } from '../../../shared/automation'
import { Action } from './Workbench'
import styles from './Workbench.module.css'

const kinds = { task: '任务结果', project: '项目变更', file: '生成文件', image: '生成图片' }
const outputKey = (item: Output) => JSON.stringify([item.kind, item.taskId, item.conversationId, item.messageId, item.changeId, item.attachmentId, item.path])

function Preview({ item }: { item: Output }) {
  const [preview, setPreview] = useState<OutputPreview>()
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void window.electronAPI.automation.preview(item).then(value => { if (live) setPreview(value) })
      .catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [item])
  if (error) return <p role="alert" className={styles.error}>{error}</p>
  if (!preview) return <p role="status">正在加载预览…</p>
  if (preview.format === 'image') return <img src={preview.content} alt={item.title} style={{ maxWidth:'100%', maxHeight:'55vh' }} />
  return <>
    <p className={styles.muted}>{preview.format === 'diff' ? '快照中的增删行' : '文本预览'}{preview.content.length >= 100000 ? ' · 仅显示前 10 万字符' : ''}</p>
    <pre className={styles.code}>{preview.content || '暂无内容'}</pre>
  </>
}

export default function OutputCenter({ openSource }: { openSource: (item: Output) => void }) {
  const [items, setItems] = useState<Output[]>([])
  const [selected, setSelected] = useState<string>()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [count, setCount] = useState(40)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true
    setBusy(true); setError('')
    void window.electronAPI.automation.outputs().then(rows => {
      if (!live) return
      setItems(rows)
      setSelected(current => rows.some(item => outputKey(item) === current) ? current : undefined)
    })
      .catch(e => { if (live) setError(e.message) }).finally(() => { if (live) setBusy(false) })
    return () => { live = false }
  }, [revision])
  const matches = items.filter(item => (kind === 'all' || item.kind === kind) &&
    [item.title,item.source,item.path].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <main className={styles.page}>
    <h1>成果中心</h1>
    <div className={styles.row}>
      <FormInput type="search" aria-label="搜索成果" style={{ flex: '1 1 200px' }} placeholder="搜索文件、路径或来源" value={query} onChange={e => { setCount(40); setQuery(e.target.value) }} />
      <FormSelect ariaLabel="成果类型" value={kind} onChange={value => { setKind(value); setCount(40) }}
        options={[{ value: 'all', label: '全部成果' }, ...Object.entries(kinds).map(([value,label]) => ({ value,label }))]} />
      <Action icon="refresh" label="刷新成果" disabled={busy} onClick={() => refresh(n => n + 1)} />
    </div>
    <p className={styles.muted} role="status">{busy ? '正在读取成果…' : `${matches.length} 项成果`}</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {!busy && !error && matches.length === 0 && <section className={styles.card}>
      <h3>{items.length ? '没有匹配的成果' : '暂无成果'}</h3>
      {!items.length ? <p className={styles.muted}>任务结果、生成文件和项目变更会显示在这里。</p>
        : <Action label="清除筛选" onClick={() => { setQuery(''); setKind('all'); setCount(40) }} />}
    </section>}
    {matches.slice(0,count).map(item => {
      const key = outputKey(item)
      const expanded = selected === key
      return <section key={key} className={styles.card}>
        <div className={styles.row}>
          <span className={styles.muted}>{kinds[item.kind]}</span><strong>{item.title}</strong>
          <Action className={styles.toggle} label={expanded ? '收起' : '预览'} aria-expanded={expanded} onClick={() => setSelected(expanded ? undefined : key)} />
          {(item.taskId || (item.conversationId && item.messageId)) && <Action label={item.taskId ? '查看任务' : '定位对话'} onClick={() => openSource(item)} />}
          {item.path && <Action label="打开目录" icon="folder" onClick={async () => {
            try { setError(await window.electronAPI.revealInFolder(item.path!) || '') } catch (e) { setError((e as Error).message) }
          }} />}
        </div>
        <p className={styles.muted}>{new Date(item.updated).toLocaleString()} · {item.source}</p>
        {item.path && <p>{item.path}</p>}
        {expanded && <Preview key={item.updated} item={item} />}
      </section>
    })}
    {matches.length > count && <Action label="加载更多" onClick={() => setCount(n => n + 40)} />}
  </main>
}
