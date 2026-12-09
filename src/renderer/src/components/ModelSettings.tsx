import React, { useState } from 'react'
import type { ModelRouteConfig, OnlineProviderConfig, RouteModelConfig } from '../modelSettings'
import styles from './ModelSettings.module.css'
import CustomSelect from './CustomSelect'
import AppIcon from './AppIcon'

type Props = {
  config: ModelRouteConfig
  saved: ModelRouteConfig
  models: string[]
  candidates: string[]
  presets: Record<string, string>
  providerModels: Record<string, string[]>
  test: { status: string; message: string; latencyMs?: number }
  onConnection: (patch: Partial<OnlineProviderConfig>) => void
  onRoute: (route: RouteModelConfig) => void
  onSelect: (id: string) => void
  onCreate: () => void
  onDelete: (id: string) => void
  onTest: () => void
  onRefreshModels: (models: string[]) => void
}

export default function ModelSettings({ config, saved, models, candidates, presets, providerModels, test, onConnection, onRoute, onSelect, onCreate, onDelete, onTest, onRefreshModels }: Props) {
  const [showKey, setShowKey] = useState(false)
  const [search, setSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [localError, setLocalError] = useState('')
  const online = config.chat.provider === 'openai-compatible'
  const active = config.onlineProfiles.find((p) => p.id === config.activeOnlineProfileId)
  const available = online ? candidates : models.filter((m) => !/embed/i.test(m))
  const filtered = available.filter((m) => m.toLowerCase().includes(search.toLowerCase()))
  const busy = test.status === 'testing'
  const resetView = () => { setShowKey(false); setSearch(''); setLocalError('') }

  return (
    <div className={styles.page} spellCheck={false}>
      <header className={styles.heading}>
        <div><h2>模型与连接</h2><p>配置一次，聊天、任务和知识库问答共用。</p></div>
        <span className={styles.badge}>{JSON.stringify(config) === JSON.stringify(saved) ? '已保存' : '有未保存修改'}</span>
      </header>

      <div className={styles.settingsGrid}>
        <section className={styles.section}>
          <div className={styles.sectionTitle}><div><h3>连接</h3><p>在线服务与本地 Ollama，统一管理和切换。</p></div><button type="button" className={styles.textBtn} onClick={() => { resetView(); onCreate() }}>＋ 添加连接</button></div>
          <div className={styles.profileRow}>
            <label htmlFor="saved-model-profile">当前连接</label>
            <CustomSelect rootClassName={styles.profileSelect} triggerClassName={styles.select} id="saved-model-profile" ariaLabel="连接配置" value={!online ? 'local' : config.activeOnlineProfileId ? `profile:${config.activeOnlineProfileId}` : 'new'} onChange={(value) => {
              resetView()
              if (value === 'local') {
                onRoute({ provider: 'ollama', model: saved.chat.provider === 'ollama' ? saved.chat.model : models.find((m) => !/embed/i.test(m)) || '' })
              } else if (value === 'new') onCreate()
              else onSelect(value.slice('profile:'.length))
            }} options={[
              { value: 'local', label: 'Ollama · 本地连接' },
              ...config.onlineProfiles.map(p => ({ value: `profile:${p.id}`, label: `${p.name} · ${p.provider}` })),
              { value: 'new', label: '新连接 · 在线服务 / 自定义 API' },
            ]} />
            {online && active && <button type="button" className={styles.deleteBtn} onClick={() => onDelete(active.id)} aria-label={`删除配置 ${active.name}`}>删除</button>}
          </div>
          {online ? <>
          <div className={styles.grid}>
            <div className={styles.field}><label htmlFor="online-provider">服务商</label><CustomSelect id="online-provider" ariaLabel="服务商" triggerClassName={styles.select} value={config.online.provider} onChange={(provider) => {
              resetView()
              onConnection({ provider, baseUrl: provider === 'Custom' ? '' : presets[provider], apiKey: '', name: active ? config.online.name : '' })
              onRoute({ provider: 'openai-compatible', model: providerModels[provider]?.[0] || '' })
            }} options={Object.keys(presets).map(p => ({ value: p, label: p === 'Custom' ? '自定义（OpenAI 兼容）' : p }))} /></div>
            <label className={styles.field}><span>配置名称 <em>选填</em></span><input value={config.online.name} onChange={(e) => onConnection({ name: e.target.value })} placeholder={`默认使用 ${config.online.provider}，可自定义名称`} /></label>
            <label className={`${styles.field} ${styles.full}`}><span>接口地址 <em>Base URL</em></span><input type="url" spellCheck={false} title="填写 API 根地址，无需添加 /chat/completions" value={config.online.baseUrl} onChange={(e) => onConnection({ baseUrl: e.target.value })} placeholder="https://api.example.com/v1" /></label>
            <div className={`${styles.field} ${styles.full}`}><label htmlFor="model-api-key">API Key</label><div className={styles.secretInput}><input id="model-api-key" type={showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={config.online.apiKey} onChange={(e) => onConnection({ apiKey: e.target.value })} placeholder="粘贴服务商提供的 API Key" /><button aria-label={showKey ? '隐藏 API Key' : '显示 API Key'} aria-pressed={showKey} onClick={() => setShowKey(!showKey)}>{showKey ? '隐藏' : '显示'}</button></div></div>
          </div>
          <div className={styles.testRow}>
            <button className={styles.outlineBtn} onClick={onTest} disabled={busy || !config.online.baseUrl.trim() || !config.online.apiKey.trim() || !config.chat.model.trim()}>{busy ? '正在测试…' : '测试连接并获取模型'}</button>
            <span role="status" className={test.status === 'error' ? styles.error : test.status === 'success' ? styles.success : styles.muted}>{test.message || '先填写连接信息和默认模型，再测试。'}{test.status === 'success' && test.latencyMs !== undefined ? ` · ${test.latencyMs} ms` : ''}</span>
          </div>
          </> : <div className={styles.localNote}>
            <div><strong>Ollama 本地连接</strong><p>启动 Ollama 并下载模型后，刷新列表即可选择，无需 API Key。</p><span role="status" className={localError ? styles.error : styles.muted}>{localError || (refreshing ? '正在获取本地模型…' : `已发现 ${available.length} 个聊天模型`)}</span></div>
            <button type="button" className={styles.outlineBtn} disabled={refreshing} onClick={async () => {
              setRefreshing(true); setLocalError('')
              try { onRefreshModels(await window.electronAPI.listModels()) } catch { setLocalError('获取失败，请检查 Ollama 是否已启动。') } finally { setRefreshing(false) }
            }}>{refreshing ? '刷新中…' : '刷新模型'}</button>
          </div>}
        </section>

      <section className={styles.section}>
        <div className={styles.sectionTitle}><div><h3>默认模型</h3><p>聊天、任务和知识库问答共用，也可在聊天中切换。</p></div><span className={styles.muted}>保存后生效</span></div>
        <label className={styles.field}><span className={styles.srOnly}>默认模型名称</span><input value={config.chat.model} spellCheck={false} onChange={(e) => onRoute({ provider: config.chat.provider, model: e.target.value })} placeholder={online ? '选择下方模型，或输入服务商的模型 ID' : '选择下方模型，或输入本地模型名称'} /></label>
        {available.length > 0 ? <>
          <div className={styles.listHeader}><span>{online ? '可选模型' : '已安装模型'} · {available.length}</span>{available.length > 6 && <input type="search" aria-label="搜索模型" placeholder="搜索模型…" value={search} onChange={(e) => setSearch(e.target.value)} />}</div>
          <div className={styles.modelList}>{filtered.map((model) => <button key={model} title={model} aria-pressed={config.chat.model === model} className={config.chat.model === model ? styles.modelActive : ''} onClick={() => onRoute({ provider: config.chat.provider, model })}>{model}{config.chat.model === model && <span><AppIcon name="check" size={14} /></span>}</button>)}{!filtered.length && <span className={styles.muted}>没有匹配的模型，可在上方直接填写。</span>}</div>
          {online && <p className={styles.footnote}>列表包含服务商预设和已获取的模型，实际可用性以连接测试为准。</p>}
        </> : <p className={styles.empty}>{online ? '暂无模型列表，可手动填写模型 ID 后测试连接。' : '尚未检测到聊天模型。安装模型后点击“刷新模型”，或手动填写名称。'}</p>}
      </section>
      </div>
      <p className={styles.saveHint}>连接与默认模型将在点击“保存并应用”后一起生效。</p>
    </div>
  )
}
