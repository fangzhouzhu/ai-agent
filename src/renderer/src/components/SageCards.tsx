import React, { useContext } from 'react'
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudSun, ExternalLink, Globe, Snowflake, Sun, Wind } from 'lucide-react'
import { defineComponent, useIsStreaming } from '@openuidev/react-lang'
import { z } from 'zod/v4'
import { UIHost } from './OpenUISurface'
import styles from './SageCards.module.css'

// Rows are positional arrays in OpenUI Lang. An unfinished row may arrive one cell at a time.
const rows = z.array(z.array(z.string().max(300)).max(4)).max(14)
function ready(value: string[][], min: number) {
  return Array.isArray(value) ? value.filter(row => Array.isArray(row) && row.length >= min &&
    row.every(cell => typeof cell === 'string') && row.slice(0, min).every(cell => cell.trim())) : []
}

function Sky({ condition, size }: { condition: string; size: number }) {
  const Icon = /雷|thunder/i.test(condition) ? CloudLightning : /雪|snow/i.test(condition) ? Snowflake
    : /雨|rain|drizzle/i.test(condition) ? CloudDrizzle : /雾|霾|fog/i.test(condition) ? CloudFog
    : /多云|partly/i.test(condition) ? CloudSun : /阴|cloud/i.test(condition) ? Cloud
    : /晴|sun|clear/i.test(condition) ? Sun : /风|wind/i.test(condition) ? Wind : null
  return Icon && <Icon size={size} strokeWidth={1.55} aria-hidden className={Icon === Sun || Icon === CloudSun ? styles.sun : styles.cloud} />
}
const degrees = (text: string) => text.trim().replace(/\s*(?:℃|°C|°|摄氏度)$/i, '') + '°'
const weather = defineComponent({
  name: 'SageWeather',
  description: 'A local forecast in Celsius. Rows are date, condition, high and low.',
  props: z.object({ city: z.string(), days: rows, advice: z.string().optional() }),
  component: ({ props }) => {
    const streaming = useIsStreaming()
    const days = ready(props.days, 4).filter(row => row.slice(2).every(cell => /^[-+−]?\d+(\.\d+)?\s*(℃|°C|°|摄氏度)?$/i.test(cell.trim()))).slice(0, 14)
    if (!days.length || days[0] !== props.days[0]) return <span role="status">{streaming ? '正在整理预报…' : '暂未获取到可靠的天气预报。'}</span>
    const [[date, condition, high, low], ...rest] = days
    return <section className={styles.weather} aria-label={props.city + '天气'}>
      <div className={styles.location}><strong>{props.city}</strong><span>{date}</span></div>
      <div className={styles.today}>
        <Sky condition={condition} size={42} />
        <strong aria-label={'最高 ' + degrees(high) + '，最低 ' + degrees(low)}>{degrees(high)} <span>/ {degrees(low)}</span></strong>
        <span>{condition}</span>
      </div>
      {rest.length > 0 && <div className={styles.days}>{rest.map(([day, sky, max, min], index) =>
        <div key={index}><span>{day}</span><Sky condition={sky} size={21} /><span>{sky}</span>
          <strong>{degrees(max)} <span>{degrees(min)}</span></strong></div>)}</div>}
      {props.advice && <div className={styles.advice}>{props.advice}</div>}
    </section>
  },
})

const metrics = defineComponent({
  name: 'SageMetrics',
  description: 'Key figures with optional changes.',
  props: z.object({ items: rows }),
  component: ({ props }) => <dl className={styles.metrics}>
    {ready(props.items, 2).slice(0, 8).map(([label, value, change], i) =>
      <div key={i}><dt>{label}</dt><dd>{value}</dd>{change && <dd className={styles.delta}>{change}</dd>}</div>)}
  </dl>,
})

const comparison = defineComponent({
  name: 'SageCompare',
  description: 'Product cards with price, benefit and optional trade-off.',
  props: z.object({ products: rows }),
  component: ({ props }) => <div className={styles.compare} role="group" aria-label="商品对比">
    {ready(props.products, 3).slice(0, 8).map(([name, price, benefit, limit], i) =>
      <article key={i}><strong>{name}</strong><div>{price}</div><div>{benefit}</div>
        {limit && <div className={styles.limit}>{limit}</div>}</article>)}
  </div>,
})

function sourceURL(value?: string) {
  if (!value || !/^https:\/\//i.test(value)) return
  try {
    const url = new URL(value)
    if (!url.username && !url.password) return url
  } catch { /* Partial or malformed source. Keep the original title as text. */ }
}

const source = defineComponent({
  name: 'SageSource',
  description: 'Cited search result with an optional excerpt. Never fetch on render.',
  props: z.object({ title: z.string(), url: z.string(), excerpt: z.string().optional() }),
  component: ({ props }) => {
    const host = useContext(UIHost)
    const live = useIsStreaming()
    const url = sourceURL(props.url)
    return <article className={styles.source}>
      {url && host?.source && !live
        ? <button type="button" title={url.href} onClick={() => host.source?.(url.href)}>
            <Globe size={14} aria-hidden />{props.title}<span>{url.host}</span><ExternalLink size={13} aria-hidden />
          </button>
        : <span>{props.title}</span>}
      {props.excerpt && <div>{props.excerpt}</div>}
    </article>
  },
})

export const sageCards = [weather, metrics, comparison, source]
