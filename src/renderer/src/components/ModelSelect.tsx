import { Switch } from './Switch'
import { FormInput } from './FormField'
import ProviderIcon from './ProviderIcon'
import type { CustomSelectGroup } from './CustomSelect'
import { enabledProfileModels, isModelAvailable, modelThinkingLevel, type ThinkingLevel } from '../../../shared/modelAvailability'
import { getModelProvider } from '../../../shared/modelProviders'
import React, { useMemo, useState } from 'react'
import CustomSelect from './CustomSelect'
import styles from './InputBar.module.css'
import AppIcon from './AppIcon'
import { isSiliconFlowChina, siliconFlowBilling, siliconFlowModelInfo, type SiliconFlowModelInfo } from '../siliconFlowModels'
import ModelDetail, { modelBillingLabels } from './ModelDetail'
import type { ModelProvider, ModelRouteConfig } from '../modelSettings'
import type { ConversationModel } from '../../../shared/conversationModel'

type ModelOptionKind = 'local-model' | 'online-model' | 'global'

type ModelOption = {
  value: string
  label: string
  kind: ModelOptionKind
  provider: ModelProvider
  model?: string
  displayModel?: string
  profileId?: string
  brand?: string
  free?: boolean
  disabled?: boolean
  group?: CustomSelectGroup
  siliconFlow?: { info?: SiliconFlowModelInfo; billing: ReturnType<typeof siliconFlowBilling> }
}

function modelConfigTab(option: ModelOption): string {
  return option.provider === 'ollama' ? 'ollama' : `profile-${option.profileId}`
}

function modelBrand(model: string, provider?: string): string | undefined {
  const parts = model.toLowerCase().split('/')
  const family = parts.at(-1) ?? ''
  const publisher = parts.at(-2)
  if (publisher === 'thudm' || publisher === 'zai-org') return '智谱 AI'
  if (publisher === 'deepseek-ai' || publisher === 'deepseek') return 'DeepSeek'
  if (publisher === 'moonshotai') return 'Moonshot'
  if (publisher === 'google') return 'Gemini'
  if (publisher === 'mistralai') return 'Mistral'
  const knownPublisher = publisher && getModelProvider(publisher)
  if (knownPublisher) return knownPublisher.id
  if (/^qwen/.test(family)) return '阿里百炼'
  if (/^deepseek/.test(family)) return 'DeepSeek'
  if (/^(kimi|moonshot)/.test(family)) return 'Moonshot'
  if (/^(glm|chatglm)/.test(family)) return '智谱 AI'
  if (/^(gemini|gemma)/.test(family)) return 'Gemini'
  if (/^(mistral|mixtral|codestral)/.test(family)) return 'Mistral'
  if (/^grok/.test(family)) return 'xAI'
  if (/^(gpt-|o[1-9](?:-|$))/.test(family)) return 'OpenAI'
  return publisher ? undefined : provider
}

function encodeOption(option: Omit<ModelOption, 'value' | 'label'>): string {
  return JSON.stringify(option)
}

export type ModelSource = { modelConfig: ModelRouteConfig; localModels: string[] }

export function modelLabel(config: ModelRouteConfig, selection?: ConversationModel | null) {
  if (!selection) return '跟随全局模型'
  if (selection.provider === 'ollama') return 'Ollama · ' + selection.model
  const profile = config.onlineProfiles.find(item => item.id === selection.profileId)
  return (profile?.name || profile?.provider || '配置已删除') + ' · ' + (profile?.modelLabels?.[selection.model] || selection.model)
}

type Props = ModelSource & {
  task?: boolean
  id?: string
  selection?: ConversationModel
  disabled?: boolean
  onChange: (selection?: ConversationModel) => void
  onUpdateModelThinking?: (profileId: string, model: string, level: ThinkingLevel) => void | Promise<void>
}

export default function ModelSelect({ id, modelConfig, localModels, task, selection, disabled, onChange, onUpdateModelThinking }: Props) {
  const [modelQuery, setModelQuery] = useState('')
  const [modelTab, setModelTab] = useState('all')
  const [freeModelsOnly, setFreeModelsOnly] = useState(false)
  const unifiedRoute = selection ?? (task ? modelConfig.agent : modelConfig.chat)
  const profileId = selection?.provider === 'openai-compatible' ? selection.profileId : modelConfig.activeOnlineProfileId
  const activeOnlineProfile = modelConfig.onlineProfiles.find(item => item.id === profileId)
  const follow = task && !selection
  const { normalizedOptions, currentValue, modelOptionByValue, modelTabs } = useMemo(() => {
    const localGroup: CustomSelectGroup = { id: 'ollama', label: 'Ollama', description: '本地模型', icon: <ProviderIcon provider="ollama" /> }
    const modelOptions: ModelOption[] = [
      ...localModels.filter(model => modelConfig.localEnabled !== false && !modelConfig.localDisabledModels?.includes(model)).map(model => {
        const option = { kind: 'local-model' as const, provider: 'ollama' as const, model }
        return { ...option, value: encodeOption(option), label: `本地模型 · ${model}`, brand: modelBrand(model, 'ollama'), group: localGroup, free: true }
      }),
      ...modelConfig.onlineProfiles.flatMap(profile => {
        const siliconFlowChina = isSiliconFlowChina(profile.baseUrl)
        const openRouter = profile.baseUrl?.trim().replace(/\/+$/, '') === 'https://openrouter.ai/api/v1'
        return enabledProfileModels(profile).map(model => {
          const option = { kind: 'online-model' as const, provider: 'openai-compatible' as const, profileId: profile.id, model }
          const info = siliconFlowChina ? siliconFlowModelInfo(model) : undefined
          const billing = siliconFlowChina ? siliconFlowBilling(info) : undefined
          return {
            ...option, value: encodeOption(option), label: `${profile.name || profile.provider} · ${profile.modelLabels?.[model] || model}`, displayModel:profile.modelLabels?.[model], brand: modelBrand(model, profile.provider),
            group: { id: profile.id, label: profile.name || profile.provider, description: profile.name !== profile.provider ? profile.provider : undefined, icon: <ProviderIcon provider={profile.provider} /> },
            siliconFlow: billing ? { info, billing } : undefined,
            free: billing === 'free' || (openRouter && (model.endsWith(':free') || model === 'openrouter/free')),
          }
        })
      }),
    ]

    const currentOptionBase =
      unifiedRoute.provider === 'ollama'
        ? { kind: 'local-model' as const, provider: 'ollama' as const, model: unifiedRoute.model }
        : {
            kind: 'online-model' as const,
            provider: 'openai-compatible' as const,
            profileId: activeOnlineProfile?.id,
            model: unifiedRoute.model,
          }
    const currentValue = encodeOption(currentOptionBase)
    const normalizedOptions: ModelOption[] = (task && !selection) || modelOptions.some((option) => option.value === currentValue)
      ? modelOptions
      : [
          {
            ...currentOptionBase,
            value: currentValue,
            disabled: task || !isModelAvailable(modelConfig, unifiedRoute.provider, unifiedRoute.model),
            label:
              unifiedRoute.provider === 'ollama'
                ? `本地 Ollama · ${unifiedRoute.model || '未选择模型'}`
                : `${activeOnlineProfile?.name || '在线 API'} · ${unifiedRoute.model || '未选择模型'}`,
          },
          ...modelOptions,
        ]

    if (task) normalizedOptions.unshift({
      value: 'global', kind: 'global', provider: modelConfig.agent.provider,
      label: '跟随全局模型' + (modelConfig.agent.model ? ' · ' + modelConfig.agent.model : '（未配置）'),
    })
    const modelOptionByValue = new Map<string, ModelOption>(normalizedOptions.map(option => [option.value, option]))
    const tabs = new Map([['all', '全部']])
    for (const option of modelOptions) {
      if (option.group) tabs.set(modelConfigTab(option), option.group.label)
    }
    const modelTabs = Array.from(tabs, ([value, label]) => ({ value, label }))
    return { normalizedOptions, currentValue, modelOptionByValue, modelTabs }
  }, [modelConfig, localModels, activeOnlineProfile, unifiedRoute, task, selection])

  const activeModelTab = modelTabs.some(tab => tab.value === modelTab) ? modelTab : 'all'
  const matchingModels = useMemo(() => {
    const searchTerms = modelQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return normalizedOptions.filter(option => {
      if (activeModelTab !== 'all' && modelConfigTab(option) !== activeModelTab) return false
      if (freeModelsOnly && !option.free) return false
      if (!searchTerms.length) return true
      const brand = option.brand && getModelProvider(option.brand)
      const billing = option.free ? modelBillingLabels.free : option.siliconFlow && modelBillingLabels[option.siliconFlow.billing]
      const searchable = [option.label, option.group?.description, option.brand, brand && brand.label, billing, option.siliconFlow?.info?.type].filter(Boolean).join(' ').toLowerCase()
      return searchTerms.every(term => searchable.includes(term))
    })
  }, [activeModelTab, freeModelsOnly, modelQuery, normalizedOptions])


  const value = follow ? 'global' : currentValue
  const current = modelOptionByValue.get(value)
  const handleModelChange = (key: string) => {
    const option = modelOptionByValue.get(key)
    if (!option || option.disabled) return
    if (option.kind === 'global') return onChange(undefined)
    const { provider, model, profileId } = option
    if (!model) return
    if (provider === 'ollama') onChange({ provider, model })
    else if (profileId) onChange({ provider, model, profileId })
  }

  return <CustomSelect id={id}
    rootClassName={task ? styles.taskModel : styles.modelSelectWrap}
    size={task ? 'default' : 'compact'}
    ariaLabel={task ? '执行模型' : '聊天模型'}
    menuClassName={`${styles.selectMenu} ${styles.modelMenu}`}
    optionClassName={styles.selectOption}
    renderValue={option => {
      const model = modelOptionByValue.get(option.value)
      if (model?.kind === 'global') return <span className={styles.modelValue}><span>{option.label}</span></span>
      const profile = modelConfig.onlineProfiles.find(profile => profile.id === model?.profileId)
      return <span className={styles.modelValue}><ProviderIcon provider={model?.provider === 'ollama' ? 'ollama' : profile?.provider} size={15} /><span>{task ? (model?.disabled ? '不可用 · ' : '') + option.label : model?.displayModel || model?.model || option.label}</span></span>
    }}
    fixedHeader
    tabs={{ items: modelTabs, value: activeModelTab, onChange: setModelTab }}
    search={{
      reset: () => setModelQuery(''),
      options: matchingModels,
      field: (
        <div className={styles.modelFilters}>
          <label className={styles.modelSearch}>
            <AppIcon name="search" size={15} />
            <FormInput search aria-label="搜索模型" placeholder="搜索模型或厂商" value={modelQuery} onChange={event => setModelQuery(event.target.value)} />
          </label>
          <label className={styles.modelFreeFilter}>
            <Switch compact={!task} checked={freeModelsOnly} onChange={event => setFreeModelsOnly(event.target.checked)} />
            <span>仅免费</span>
          </label>
        </div>
      ),
      empty: !matchingModels.length && <p className={styles.modelSearchEmpty} role="status">{freeModelsOnly ? '未找到匹配的免费模型' : '未找到匹配的模型'}</p>,
    }}
    renderOption={option => {
      const model = modelOptionByValue.get(option.value)
      if (model?.kind === 'global') return <span className={styles.modelOptionName}>{option.label}</span>
      const billing = model?.free ? 'free' : model?.siliconFlow?.billing
      return (
        <>
          <ProviderIcon provider={model?.brand} size={14} />
          <span className={styles.modelOptionName}>{model?.displayModel || model?.model || option.label}</span>
          {billing && <span className={styles.modelBilling} data-billing={billing}>{modelBillingLabels[billing]}</span>}
        </>
      )
    }}
    detailLabel="模型配置"
    renderDetail={task ? undefined : (detailOption, close) => {
      const item = modelOptionByValue.get(detailOption.value)
      const model = item?.model
      if (!item || !model || item.disabled) return null
      const profile = modelConfig.onlineProfiles.find(p => p.id === item.profileId)
      if (item.provider === 'openai-compatible' && !profile) return null
      return (
        <ModelDetail
          key={JSON.stringify([item.value, profile?.baseUrl])}
          model={model}
          brand={item.brand}
          providerName={profile?.name || profile?.provider || 'Ollama'}
          profileId={profile?.id}
          baseUrl={profile?.baseUrl}
          siliconFlow={item.siliconFlow}
          level={modelThinkingLevel(profile, model) ?? 'auto'}
          onChangeThinking={profile ? level => {
            close()
            void onUpdateModelThinking?.(profile.id, model, level)
          } : undefined}
        />
      )
    }}
    value={value}
    onChange={handleModelChange}
    disabled={disabled || !normalizedOptions.some(option => !option.disabled)}
    title={current?.label}
    options={normalizedOptions}
  />
}
