import React from 'react'
import type { ModelRouteConfig } from '../modelSettings'
import CustomSelect from './CustomSelect'
import { FormInput } from './FormField'
import fields from './FormField.module.css'
import styles from '../App.module.css'

type Props = { config: ModelRouteConfig; onChange: (config: ModelRouteConfig) => void }

export default function RetrievalSettings({ config, onChange }: Props) {
  const retrieval = config.retrieval
  const retrievalProvider = retrieval?.provider === 'online'
    ? 'profile:' + retrieval.profileId : retrieval?.provider ?? 'keyword'
  const retrievalOptions = [
    { value: 'keyword', label: '仅关键词检索（本地）' },
    { value: 'ollama', label: 'Ollama（本地）', disabled: config.localEnabled === false },
    ...config.onlineProfiles.map(p => ({ value: 'profile:' + p.id, label: p.name, disabled: p.enabled === false })),
  ]
  const retrievalAvailable = retrievalOptions.some(o => o.value === retrievalProvider && !o.disabled)
  const selectProvider = (value: string) => {
    if (value === retrievalProvider) return
    onChange({
      ...config,
      retrieval: value === 'keyword' ? { provider: 'keyword' }
        : value === 'ollama' ? { provider: 'ollama', model: 'nomic-embed-text' }
        : { provider: 'online', profileId: value.slice(8), model: '' },
    })
  }
  return (
    <div className={styles.modalSection}>
      <div className={styles.modalLabel}>知识库检索</div>
      <CustomSelect rootClassName={styles.retrievalSelect} ariaLabel="检索服务" value={retrievalAvailable ? retrievalProvider : 'keyword'}
        options={retrievalOptions} onChange={selectProvider} />
      {retrievalAvailable && retrieval && retrieval.provider !== 'keyword' && <>
        <label className={styles.embedNote} style={{ display: 'block', marginTop: 12 }} htmlFor="retrieval-model">向量模型 ID</label>
        <FormInput id="retrieval-model" className={fields.inlineField} aria-label="向量模型 ID" placeholder="输入向量模型 ID，例如 embedding-3"
          value={retrieval.model ?? ''} onChange={event => onChange({
            ...config, retrieval: { ...retrieval, model: event.target.value },
          })} />
        {retrieval.provider === 'online' && <div className={styles.embedNote}>
          请使用兼容 OpenAI /embeddings 的服务。建索引时会发送文档片段，检索时会发送问题。
        </div>}
      </>}
      <div className={styles.embedNote} style={{ marginTop: 8 }}>
        向量模型未配置或不可用时使用关键词检索。切换模型后，已有文档需重建索引才能使用新模型。
        普通附件随提问发送给当前聊天模型。
      </div>
    </div>
  )
}
