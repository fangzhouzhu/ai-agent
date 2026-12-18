import React, { useState } from 'react'
import { FREE_MODELS } from '../../../shared/freeModels'
import { selectProfileModel, type ModelRouteConfig, type SavedOnlineProfile } from '../modelSettings'
import { profileModels } from '../../../shared/modelAvailability'
import { FormButton, FormInput, FormSelect } from './FormField'
import ProviderIcon from './ProviderIcon'
import styles from './ModelSettings.module.css'

const options = FREE_MODELS.map(({ model, label }) => ({ value: model, label }))

export default function FreeModelSetup({ config, onUse }: {
  config: ModelRouteConfig
  onUse: (config: ModelRouteConfig) => void
}) {
  const [preset, setPreset] = useState(FREE_MODELS[0])
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string }>()
  const { baseUrl, provider, model } = preset

  const test = async () => {
    if (busy || !key.trim()) return
    setBusy(true)
    setResult(undefined)
    try { setResult(await window.electronAPI.testFreeModel(model, key.trim())) }
    catch { setResult({ ok: false, message: '测试失败，请重启应用后重试。' }) }
    finally { setBusy(false) }
  }

  const useModel = () => {
    if (!result?.ok || busy) return
    const apiKey = key.trim()
    const previous = config.onlineProfiles.find(p => p.provider === provider && p.baseUrl === baseUrl &&
      p.apiKey === apiKey && profileModels(p).length === 1 && profileModels(p)[0] === model)
    let name = preset.label
    for (let n = 2; config.onlineProfiles.some(p => p.name === name); n++) name = preset.label + ' (' + n + ')'
    const now = Date.now()
    const profile: SavedOnlineProfile = {
      id: previous?.id ?? crypto.randomUUID(), name: previous?.name ?? name, provider, baseUrl, apiKey,
      enabled: true, models: [model], disabledModels: [], chatModel: model, agentModel: model, ragModel: model,
      createdAt: previous?.createdAt ?? now, updatedAt: now,
    }
    const onlineProfiles = previous ? config.onlineProfiles.map(p => p.id === profile.id ? profile : p)
      : [...config.onlineProfiles, profile]
    onUse(selectProfileModel({ ...config, onlineProfiles }, profile, model))
  }

  return <section className={styles.freeSetup} aria-label="免费模型测试">
    <div className={styles.grid}>
      <div className={styles.field}>
        <label htmlFor="free-model">测试模型</label>
        <FormSelect id="free-model" ariaLabel="测试模型" className={styles.select} value={model}
          options={options} disabled={busy}
          renderValue={option => <span className={styles.providerOption}><ProviderIcon provider={provider} /><span>{option.label}</span></span>}
          onChange={value => {
            const next = FREE_MODELS.find(item => item.model === value)!
            if (next.provider !== provider) setKey('')
            setResult(undefined)
            setPreset(next)
          }} />
      </div>
      <div className={styles.field}>
        <div className={styles.keyLabel}><label htmlFor="free-key">API Key</label>
          <a href={preset.keyUrl} target="_blank" rel="noopener noreferrer">获取 {provider} 密钥 ↗</a>
        </div>
        <FormInput quiet type="password" id="free-key" autoComplete="off" spellCheck={false}
          placeholder="粘贴个人 API Key" disabled={busy} value={key}
          onChange={event => { setKey(event.target.value); setResult(undefined) }} />
      </div>
    </div>
    <p>{preset.usage}。{preset.hint} <a href={preset.pricing} target="_blank" rel="noopener noreferrer">查看免费规则 ↗</a></p>
    <p>测试只发送一条固定短句，不含对话历史。保存后，聊天、任务和知识库问答将使用该在线模型。</p>
    {result && <p role={result.ok ? 'status' : 'alert'}>{result.message}</p>}
    <div className={styles.freeActions}>
      <FormButton variant={result?.ok ? 'outline' : 'primary'} disabled={busy || !key.trim()} onClick={() => void test()}>
        {busy ? '测试中…' : '测试连接'}
      </FormButton>
      {result?.ok && <FormButton variant="primary" onClick={useModel}>保存并使用</FormButton>}
    </div>
  </section>
}
