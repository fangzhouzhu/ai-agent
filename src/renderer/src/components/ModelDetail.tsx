import { useEffect, useRef, useState } from 'react'
import { requiresThinking, THINKING_LEVEL_OPTIONS, type ThinkingLevel } from '../../../shared/modelAvailability'
import type { ModelMetadata } from '../../../shared/modelMetadata'
import {
  SILICONFLOW_CATALOG_DATE, siliconFlowBilling, siliconFlowModelSource, type SiliconFlowModelInfo,
} from '../siliconFlowModels'
import ProviderIcon from './ProviderIcon'
import styles from './ModelDetail.module.css'

export const modelBillingLabels = { free: '免费', paid: '收费', unknown: '价格待确认' }

const tokenFormat = new Intl.NumberFormat('zh-CN')
const priceFormat = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 6 })
const rateLabels = [['input', '输入'], ['output', '输出'], ['cache', '缓存命中']] as const
const docs: Record<string, string> = {
  'https://openrouter.ai': 'https://openrouter.ai/models',
  'https://api.openai.com': 'https://developers.openai.com/api/docs/models',
  'https://api.deepseek.com': 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/',
  'https://generativelanguage.googleapis.com': 'https://aistudio.google.com/docs/models',
  'https://api.mistral.ai': 'https://docs.mistral.ai/api/endpoint/models',
}

interface Props {
  model: string
  brand?: string
  providerName: string
  profileId?: string
  baseUrl?: string
  siliconFlow?: { info?: SiliconFlowModelInfo; billing: ReturnType<typeof siliconFlowBilling> }
  level: ThinkingLevel
  onChangeThinking?: (level: ThinkingLevel) => void
}

type LoadState =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; data?: ModelMetadata }

export default function ModelDetail({ model, brand, providerName, profileId, baseUrl, siliconFlow, level, onChangeThinking }: Props) {
  const detailRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(async () => {
      try {
        const data = await window.electronAPI.getModelDetails({ model, profileId })
        if (active) setState({ status: 'ready', data })
      } catch {
        if (active) setState({ status: 'error' })
      }
    }, attempt ? 0 : 160)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [model, profileId, attempt])

  const snapshot = siliconFlow?.info
  const data = state.status === 'ready' ? state.data : undefined
  const type = snapshot?.type ?? data?.type
  const capabilities = [...new Set([...(snapshot?.capabilities ?? []), ...(data?.capabilities ?? [])])]
  const context = data?.context ?? snapshot?.context
  const billing = siliconFlow && modelBillingLabels[siliconFlow.billing]
  const pricing: ModelMetadata['pricing'] = snapshot?.rates
    ? { currency: 'CNY', ...snapshot.rates }
    : data?.pricing
  const showRates = pricing && siliconFlow?.billing !== 'free'
  const showThinking = onChangeThinking && (!type || type === '对话' || type === '内容生成') &&
    (!snapshot?.capabilities || snapshot.capabilities.includes('思考'))
  const alwaysThinking = requiresThinking(model)
  const title = data?.name || model
  const specs = [
    ['类型', type],
    ['上下文', context && `${tokenFormat.format(context)} tokens`],
    ['最大输入', data?.maxInput && `${tokenFormat.format(data.maxInput)} tokens`],
    ['最大输出', data?.maxOutput && `${tokenFormat.format(data.maxOutput)} tokens`],
    ['参数量', data?.parameterSize],
    ['量化', data?.quantization],
    ['模型归属', data?.owner && data.owner !== providerName ? data.owner : undefined],
  ].filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  const origin = baseUrl && URL.canParse(baseUrl) ? new URL(baseUrl).origin : undefined
  const sourceUrl = siliconFlow ? siliconFlowModelSource(model, snapshot) : origin && docs[origin]

  return (
    <div className={styles.detail} ref={detailRef} tabIndex={-1}>
      <header className={styles.header}>
        <span className={styles.icon}><ProviderIcon provider={brand} size={19} /></span>
        <div className={styles.identity}>
          <div className={styles.provider}>{providerName}</div>
          <div className={styles.name}>{title}</div>
          {title !== model && <div className={styles.modelId}>{model}</div>}
        </div>
      </header>

      {(specs.length > 0 || capabilities.length > 0) && <div className={styles.section}>
        {specs.length > 0 && <dl className={styles.specs}>
          {specs.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
        </dl>}
        {capabilities.length > 0 && <ul className={styles.capabilities} aria-label="模型能力">
          {capabilities.map(capability => <li key={capability}>{capability}</li>)}
        </ul>}
      </div>}

      {(billing || pricing) && <div className={styles.section}>
        <div className={styles.sectionHeading}>
          <span>计费</span>
          {billing && <span className={styles.billing} data-billing={siliconFlow.billing}>{billing}</span>}
          {showRates && <span className={styles.unit}>{pricing.currency === 'CNY' ? '人民币' : '美元'} / 百万 tokens</span>}
        </div>
        {showRates && <dl className={styles.rates}>
          {rateLabels.map(([key, label]) => {
            const rate = pricing[key]
            return rate === undefined ? null : <div key={key}><dt>{label}</dt><dd>{pricing.currency === 'CNY' ? '¥' : '$'}{priceFormat.format(rate)}</dd></div>
          })}
        </dl>}
        {(snapshot?.variablePricing || pricing?.note) && <p className={styles.note}>{snapshot?.variablePricing ?? pricing?.note}</p>}
      </div>}

      {showThinking && <div className={styles.section}>
        <div className={styles.sectionHeading}>思考级别</div>
        <div className={styles.thinking} role="group" aria-label="思考级别">
          {THINKING_LEVEL_OPTIONS.filter(option => !alwaysThinking || option.value !== 'disabled').map(option => (
            <button type="button" key={option.value} aria-pressed={level === option.value} onClick={() => onChangeThinking(option.value)}>
              {option.label}
            </button>
          ))}
        </div>
        {alwaysThinking && <p className={styles.note}>该模型始终思考，自动时使用低级别</p>}
      </div>}

      <footer className={styles.footer}>
        {state.status === 'loading' && <span role="status">正在读取模型信息…</span>}
        {state.status === 'error' && <div className={styles.source}><span role="status">模型信息读取失败</span><button type="button" onClick={event => {
          if (event.currentTarget === document.activeElement) detailRef.current?.focus({ preventScroll: true })
          setState({ status: 'loading' })
          setAttempt(value => value + 1)
        }}>重试</button></div>}
        {state.status === 'ready' && !snapshot && specs.length === 0 && capabilities.length === 0 && !pricing &&
          <span role="status">此接口未提供更多模型信息</span>}
        {(sourceUrl || data || snapshot) && <div className={styles.source}>
          {snapshot ? <span>{SILICONFLOW_CATALOG_DATE} 核对</span> : data && <span>{profileId ? '服务商 API' : 'Ollama API'}</span>}
          {sourceUrl && <a href={sourceUrl} target="_blank" rel="noreferrer">{siliconFlow ? '查看官方价格' : '官方目录'}</a>}
        </div>}
      </footer>
    </div>
  )
}
