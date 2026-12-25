import { OpenUISurface, UIMessage } from './OpenUISurface'
import React, { createContext, useContext, useMemo, useState } from 'react'
import type { Components } from 'react-markdown'
import { parseMessageBlock, type MessageBlock } from '../../../shared/messageBlocks'
import { PrimaryButton, FormButton, FormInput, FormNumberInput, FormSelect, FormTextarea } from './FormField'
import styles from './MessageBlocks.module.css'

export const DraftAction = createContext<((text: string) => void) | null>(null)
type Block<T extends MessageBlock['type']> = Extract<MessageBlock, { type: T }>

function DataTable({ columns, rows }: Pick<Block<'table'>, 'columns' | 'rows'>) {
  const [sort, setSort] = useState({ column: -1, ascending: true })
  const [page, setPage] = useState(0)
  const ordered = useMemo(() => {
    if (sort.column === -1) return rows
    const collator = new Intl.Collator('zh-CN', { numeric: true })
    return [...rows].sort((a, b) => {
      const x = a[sort.column], y = b[sort.column]
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      const delta = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
      return sort.ascending ? delta : -delta
    })
  }, [rows, sort])
  if (!rows.length) return <span role="status">暂无数据</span>
  const pages = Math.ceil(rows.length / 8)
  return <>
    <div className={styles.scroll} tabIndex={0} role="region" aria-label="表格数据">
      <table><thead><tr>{columns.map((label, column) => {
        const active = sort.column === column
        return <th key={column} scope="col" aria-sort={!active ? 'none' : sort.ascending ? 'ascending' : 'descending'}>
          <button type="button" onClick={() => {
            setSort({ column, ascending: !active || !sort.ascending })
            setPage(0)
          }}>{label} <span aria-hidden="true">{active ? sort.ascending ? '↑' : '↓' : '↕'}</span></button>
        </th>
      })}</tr></thead><tbody>{ordered.slice(page * 8, page * 8 + 8).map((row, index) =>
        <tr key={index}>{row.map((cell, i) => <td key={i}>{cell ?? '—'}</td>)}</tr>)}</tbody></table>
    </div>
    {pages > 1 && <div className={styles.tools}>
      <FormButton disabled={!page} onClick={() => setPage(page - 1)}>上一页</FormButton>
      <span role="status">{page + 1} / {pages}</span>
      <FormButton disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>下一页</FormButton>
    </div>}
  </>
}

export function Chart({ block, columns }: { block: Block<'chart'>; columns?: string[] }) {
  const { points, unit = '' } = block
  const [index, setIndex] = useState(points.length - 1)
  const [table, setTable] = useState(false)
  const values = points.map(point => point[1])
  const low = Math.min(0, ...values), high = Math.max(0, ...values)
  const y = (value: number) => 150 - (value - low) / (high - low || 1) * 140
  const step = 480 / points.length
  const x = (i: number) => (i + .5) * step
  const width = Math.min(54, step * .64)
  const current = points[index]
  const format = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumSignificantDigits: 3 })
  const toggle = table ? '查看图表' : '查看数据'
  return <>
    <div className={styles.tools}>
      <strong>{current[0]}　{current[1]}{unit}</strong>
      <FormButton onClick={() => setTable(!table)}>{toggle}</FormButton>
    </div>
    {table ? <DataTable columns={columns ?? ['项目', unit ? '数值（' + unit + '）' : '数值']} rows={points} /> : <>
      <svg className={styles.chart} viewBox="0 -15 480 190" role="img" aria-label={block.title + (block.kind === 'bar' ? '柱状图' : '折线图')}>
        {[10, 80, 150].map(row => <path key={row} d={'M0 ' + row + 'h480'} stroke="var(--ui-border)" strokeDasharray="4 4" />)}
        <path d={'M0 ' + y(0) + 'h480'} stroke="var(--ui-color-muted)" />
        {block.kind === 'line' && <polyline points={values.map((value, i) => x(i) + ',' + y(value)).join(' ')}
          stroke="currentColor" fill="none" strokeWidth="2.5" />}
        {values.map((value, i) => <g key={i} fill="currentColor" opacity={i === index ? 1 : .55}>
          {block.kind === 'bar'
            ? <rect x={x(i) - width / 2} y={Math.min(y(value), y(0))} width={width} height={Math.abs(y(value) - y(0))} rx="2" />
            : <circle cx={x(i)} cy={y(value)} r={i === index ? 5 : 3} />}
          {values.length <= 6 && <text x={x(i)} y={y(value) + (value < 0 ? 20 : -8)}
            className={styles.amount} textAnchor="middle">{format.format(value)}</text>}
          <rect x={step * i} width={step} height="160" fill="transparent" onPointerEnter={() => setIndex(i)} onClick={() => setIndex(i)}>
            <title>{points[i][0]}　{value}{unit}</title>
          </rect>
        </g>)}
      </svg>
      <div className={styles.ticks}>{points.map(([name], i) =>
        <span key={i} title={name}>{points.length <= 6 || i === 0 || i === points.length - 1 ? name : ''}</span>)}</div>
      {points.length > 1 && <input className={styles.range} type="range" min={0} max={points.length - 1} value={index}
        aria-label="查看数据点" aria-valuetext={current[0] + ' ' + current[1] + unit} onChange={e => setIndex(Number(e.target.value))} />}
    </>}
  </>
}

function Questions({ block }: { block: Block<'form'> }) {
  const append = useContext(DraftAction)
  const [values, setValues] = useState<string[]>([])
  const [error, setError] = useState('')
  const [added, setAdded] = useState(false)
  return <form className={styles.form} onSubmit={event => {
    event.preventDefault()
    if (!append) return
    const missing = block.fields.find((field, i) => field.required && !values[i]?.trim())
    if (missing) return setError('请填写“' + missing.label + '”')
    const lines = block.fields.flatMap((field, i) => values[i]?.trim() ? [field.label + '：' + values[i].trim()] : [])
    if (!lines.length) return setError('请至少填写一项')
    append([block.title, ...lines].join('\n'))
    setAdded(true)
  }}>
    {block.fields.map((field, i) => {
      const value = values[i] ?? ''
      const update = (next: string) => {
        const copy = [...values]
        copy[i] = next
        setValues(copy)
        setError('')
        setAdded(false)
      }
      const shared = { value, disabled: !append, 'aria-label': field.label, required: field.required,
        onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(event.target.value) }
      return <div key={i} className={styles.field}>
        <span>{field.label}{field.required && '（必填）'}</span>
        {field.type === 'select' ? <FormSelect value={value} ariaLabel={field.label} disabled={!append}
          options={[{ label: '请选择', value: '', disabled: field.required }, ...field.options.map(label => ({ label, value: label }))]} onChange={update} />
          : field.type === 'number' ? <FormNumberInput {...shared} step="any" />
          : field.type === 'textarea' ? <FormTextarea {...shared} rows={3} maxLength={2000} />
          : <FormInput {...shared} maxLength={500} />}
      </div>
    })}
    {error && <span role="alert">{error}</span>}
    <div className={styles.tools}>
      <PrimaryButton icon="edit" type="submit" disabled={!append}>填入输入框</PrimaryButton>
      {added && <span role="status">已填入，确认后发送</span>}
    </div>
  </form>
}

function Choices({ block }: { block: Block<'choices'> }) {
  const append = useContext(DraftAction)
  return <div className={styles.tools}>{block.options.map(option =>
    <FormButton key={option} disabled={!append} onClick={() => append?.(option)}>{option}</FormButton>)}</div>
}

const registry: { [K in MessageBlock['type']]: React.ComponentType<{ block: Block<K> }> } = {
  chart: Chart,
  table: ({ block }) => <DataTable {...block} />,
  form: Questions,
  choices: Choices,
}

function renderBlock<T extends MessageBlock['type']>(block: Block<T>) {
  const Component = registry[block.type] as React.ComponentType<{ block: Block<T> }>
  return <section className={styles.block} aria-label={block.title}>
    <header>{block.title}</header>
    <Component block={block} />
  </section>
}

export function withMessageBlocks(fallback: NonNullable<Components['pre']>, streaming = false): Components['pre'] {
  return function MessagePre(props) {
    const view = useContext(UIMessage)?.answerView
    const code = props.node?.children[0]
    if (code?.type === 'element' && code.tagName === 'code' && Array.isArray(code.properties.className)
      && code.properties.className.some(name => ['language-openui', 'language-openui-lang', 'language-sage-ui'].includes(String(name).toLowerCase()))) {
      const text = code.children[0]
      const raw = text?.type === 'text' ? text.value : ''
      if (!code.properties.className.some(name => String(name).toLowerCase() === 'language-sage-ui')) {
        return <OpenUISurface code={raw} offset={props.node?.position?.start.offset} streaming={streaming} />
      }
      if (view && view !== 'literal') {
        if (streaming) return <span role="status">正在整理回答…</span>
        return <details className={styles.pending}><summary>查看原始数据</summary><pre>{raw}</pre></details>
      }
      if (view) {
        const Literal = fallback
        return <Literal {...props} />
      }
      const block = parseMessageBlock(raw)
      if (block) return <React.Fragment key={raw}>{renderBlock(block)}</React.Fragment>
      if (streaming) return <div className={styles.pending} role="status">正在生成交互内容…</div>
      return <details className={styles.pending} open>
        <summary>无法显示交互内容，查看原始数据</summary><pre>{raw}</pre>
      </details>
    }
    const Fallback = fallback
    return <Fallback {...props} />
  }
}
