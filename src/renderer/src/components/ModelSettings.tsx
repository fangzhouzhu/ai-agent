import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ModelRouteConfig, OnlineProviderConfig, SavedOnlineProfile } from '../modelSettings'
import { reconcileModelSelection, selectProfileModel, validateOnlineConnection } from '../modelSettings'
import { enabledProfileModels, profileModels } from '../../../shared/modelAvailability'
import styles from './ModelSettings.module.css'
import CustomSelect from './CustomSelect'
import AppIcon from './AppIcon'
import { useAppDialog } from './AppDialogProvider'

type Props = {
  config: ModelRouteConfig
  saved: ModelRouteConfig
  models: string[]
  presets: Record<string, string>
  providerModels: Record<string, string[]>
  onChange: (config: ModelRouteConfig) => void
  onRefreshModels: (models: string[]) => void
}
type Editor = OnlineProviderConfig & { id?: string; models: string[]; disabledModels: string[]; makeDefault: boolean }

function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: () => void }) {
  return <button type="button" className={styles.toggle} role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={onChange}><span /></button>
}

export default function ModelSettings({ config, saved, models, presets, providerModels, onChange, onRefreshModels }: Props) {
  const { confirm } = useAppDialog()
  const [expanded, setExpanded] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [editor, setEditor] = useState<Editor | null>(null)
  const [showKey, setShowKey] = useState(false)
  const [manualModel, setManualModel] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(0)
  const dialogRef = useRef<HTMLElement>(null)
  const editing = editor !== null
  useEffect(() => {
    if (!editing) return
    const previous = document.activeElement as HTMLElement | null
    const closeOrTrap = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); request.current++; setEditor(null); setBusy(false); setError(''); setMessage('')
      }
      if (event.key !== 'Tab') return
      const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? [])
      const first = items[0], last = items.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    document.addEventListener('keydown', closeOrTrap, true)
    return () => { document.removeEventListener('keydown', closeOrTrap, true); previous?.focus() }
  }, [editing])
  useEffect(() => () => { request.current++ }, [])
  const localModels = models.filter(m => !/embed/i.test(m))
  const defaultProfile = config.onlineProfiles.find(p => p.id === config.activeOnlineProfileId)
  const commit = (next: ModelRouteConfig) => onChange(reconcileModelSelection(next, localModels))
  const updateProfile = (profile: SavedOnlineProfile, patch: Partial<SavedOnlineProfile>) => commit({ ...config, onlineProfiles: config.onlineProfiles.map(p => p.id === profile.id ? { ...p, ...patch, updatedAt: Date.now() } : p) })
  const toggleModel = (profile: SavedOnlineProfile | null, model: string) => {
    const disabled = profile ? profile.disabledModels ?? [] : config.localDisabledModels ?? []
    const next = disabled.includes(model) ? disabled.filter(m => m !== model) : [...disabled, model]
    if (profile) updateProfile(profile, { disabledModels: next })
    else commit({ ...config, localDisabledModels: next })
  }
  const chooseModel = (profile: SavedOnlineProfile | null, model: string) => {
    if (profile) onChange(selectProfileModel(config, profile, model))
    else { const route = { provider: 'ollama' as const, model }; onChange({ ...config, activeOnlineProfileId: null, chat: route, agent: { ...route }, rag: { ...route } }) }
  }
  const openEditor = (profile?: SavedOnlineProfile) => {
    request.current++; setError(''); setMessage(''); setShowKey(false); setManualModel(''); setBusy(false)
    setEditor(profile ? { ...profile, models: profileModels(profile), disabledModels: profile.disabledModels ?? [], makeDefault: false } : {
      name: '', provider: 'OpenAI', baseUrl: presets.OpenAI ?? '', apiKey: '', models: [], disabledModels: [],
      makeDefault: !config.chat.model || (config.chat.provider === 'ollama' && !localModels.includes(config.chat.model)),
    })
  }
  const saveEditor = () => {
    if (!editor) return
    const invalid = validateOnlineConnection(editor)
    if (invalid) { setError(invalid); return }
    const name = editor.name.trim() || editor.provider
    if (config.onlineProfiles.some(p => p.id !== editor.id && p.name === name)) { setError('配置名称已存在，请换一个名称。'); return }
    const listed = [...new Set([...editor.models, ...manualModel.split(/[,，\n]/).map(m => m.trim()).filter(Boolean)])]
    if (editor.makeDefault && !listed.some(m => !editor.disabledModels.includes(m))) { setError('请先添加并启用至少一个模型。'); return }
    const old = config.onlineProfiles.find(p => p.id === editor.id)
    const profile: SavedOnlineProfile = {
      ...old, name, provider: editor.provider, baseUrl: editor.baseUrl.trim().replace(/\/+$/, ''), apiKey: editor.apiKey.trim(),
      id: editor.id ?? crypto.randomUUID(), enabled: old?.enabled ?? true, models: listed, disabledModels: editor.disabledModels,
      createdAt: old?.createdAt ?? Date.now(), updatedAt: Date.now(),
      chatModel: old?.chatModel && listed.includes(old.chatModel) ? old.chatModel : listed[0],
      agentModel: old?.agentModel && listed.includes(old.agentModel) ? old.agentModel : listed[0],
      ragModel: old?.ragModel && listed.includes(old.ragModel) ? old.ragModel : listed[0],
    }
    let next = { ...config, onlineProfiles: old ? config.onlineProfiles.map(p => p.id === profile.id ? profile : p) : [...config.onlineProfiles, profile] }
    if (editor.makeDefault) { profile.enabled = true; next = selectProfileModel(next, profile, enabledProfileModels(profile)[0]) }
    else if (config.activeOnlineProfileId === profile.id) {
      next = { ...next, online: { name: profile.name, provider: profile.provider, baseUrl: profile.baseUrl, apiKey: profile.apiKey } }
      if (!enabledProfileModels(profile).includes(config.chat.model)) next = { ...next, chat: { provider: 'openai-compatible', model: '' } }
    }
    commit(next); setExpanded(profile.id); setEditor(null); setError(''); setMessage('配置已加入列表，点击“保存并应用”后生效。')
  }
  const testEditor = async () => {
    if (!editor) return
    const invalid = validateOnlineConnection(editor)
    const requestedModels = manualModel.split(/[,，\n]/).map(m => m.trim()).filter(Boolean)
    const model = requestedModels[0] || editor.models.find(m => !editor.disabledModels.includes(m))
    if (invalid || !model) { setError(invalid ?? '请先填写一个用于测试的模型 ID。'); return }
    const version = ++request.current
    setBusy(true); setError(''); setMessage('正在测试连接并获取模型…')
    try {
      const result = await window.electronAPI.testOnlineApi(editor, model)
      if (version !== request.current) return
      if (!result.ok) { setError(result.message); setMessage(''); return }
      setEditor(current => current && { ...current, models: [...new Set([...current.models, ...requestedModels, model, ...(result.models ?? [])])] })
      setManualModel(''); setMessage(`${result.message}${result.models?.length ? ` · 获取 ${result.models.length} 个模型` : ' · 接口未返回模型列表，可手动添加'}`)
    } catch (e) { if (version === request.current) { setError(e instanceof Error ? e.message : '连接测试失败'); setMessage('') } }
    finally { if (version === request.current) setBusy(false) }
  }
  const refreshLocal = async () => {
    const version = ++request.current
    setBusy(true); setError('')
    try {
      const available = await window.electronAPI.listModels()
      if (version !== request.current) return
      onRefreshModels(available); setMessage('本地模型已刷新。')
    } catch { if (version === request.current) setError('获取失败，请检查 Ollama 是否已启动。') }
    finally { if (version === request.current) setBusy(false) }
  }
  const renderModels = (profile: SavedOnlineProfile | null) => {
    const listed = profile ? profileModels(profile) : localModels
    const enabled = profile ? profile.enabled !== false : config.localEnabled !== false
    const disabled = profile ? profile.disabledModels ?? [] : config.localDisabledModels ?? []
    const filtered = listed.filter(m => m.toLowerCase().includes(search.toLowerCase()))
    return <div className={styles.modelSection}>
      <div className={styles.modelToolbar}><span>{listed.length} 个模型 · {listed.filter(m => !disabled.includes(m)).length} 个已启用</span><input type="search" aria-label="搜索模型" placeholder="搜索模型…" value={search} onChange={e => setSearch(e.target.value)} /></div>
      {!enabled && <p className={styles.notice}>配置已停用，模型开关状态会保留，重新启用配置后生效。</p>}
      {filtered.length ? <div className={styles.modelList}>{filtered.map(model => {
        const isDefault = config.chat.model === model && (profile ? config.chat.provider === 'openai-compatible' && config.activeOnlineProfileId === profile.id : config.chat.provider === 'ollama')
        const active = !disabled.includes(model)
        return <div className={styles.modelRow} key={model}><span className={styles.modelName}>{model}</span>{isDefault ? <span className={styles.defaultBadge}><AppIcon name="check" size={13} />默认</span> : <button type="button" className={styles.textBtn} aria-label={`设为默认 ${profile?.name ?? 'Ollama'}：${model}`} disabled={!enabled || !active} onClick={() => chooseModel(profile, model)}>设为默认</button>}<Toggle label={`${profile?.name ?? 'Ollama'}：${model}`} checked={active} disabled={!enabled} onChange={() => toggleModel(profile, model)} /></div>
      })}</div> : <p className={styles.empty}>{listed.length ? '没有匹配的模型' : '暂无模型。编辑配置可手动添加模型 ID，并测试连接获取列表。'}</p>}
    </div>
  }
  return <div className={styles.page} spellCheck={false}>
    <header className={styles.heading}><div><h2>模型与连接</h2><p>管理 API 配置及可用模型，聊天、任务和知识库问答共用。</p></div><button type="button" className={styles.primaryBtn} onClick={() => openEditor()}>＋ 新增配置</button></header>
    <div className={styles.defaultSummary}><AppIcon name="server" size={18} /><div><span>默认模型</span><strong>{config.chat.model ? `${config.chat.provider === 'ollama' ? 'Ollama' : defaultProfile?.name ?? '在线 API'} · ${config.chat.model}` : '暂无可用模型，请启用配置和模型'}</strong></div><span className={styles.badge}>{JSON.stringify(config) === JSON.stringify(saved) ? '已保存' : '有未保存修改'}</span></div>
    {!editor && message && <p role="status" className={styles.notice}>{message}</p>}
    <div className={styles.connections}>
      {config.onlineProfiles.map(profile => <article className={styles.connection} key={profile.id}>
        <div className={styles.connectionHeader}><button type="button" className={styles.expandButton} aria-label={`展开配置 ${profile.name}`} aria-expanded={expanded === profile.id} onClick={() => { setExpanded(expanded === profile.id ? null : profile.id); setSearch('') }}><span className={`${styles.chevron} ${expanded === profile.id ? styles.open : ''}`}>›</span><span className={styles.identity}><strong>{profile.name}</strong><small>{profile.provider} · {profile.baseUrl}</small></span></button><span className={styles.count}>{profile.enabled === false ? '已停用 · ' : ''}{enabledProfileModels(profile).length}/{profileModels(profile).length} 模型</span><Toggle label={`启用配置 ${profile.name}`} checked={profile.enabled !== false} onChange={() => updateProfile(profile, { enabled: profile.enabled === false })} /><button type="button" className={styles.textBtn} aria-label={`编辑配置 ${profile.name}`} onClick={() => openEditor(profile)}>编辑</button><button type="button" className={styles.deleteBtn} aria-label={`删除配置 ${profile.name}`} onClick={async () => { if (await confirm({ message: `删除配置“${profile.name}”？`, description: '保存并应用后生效，其他配置不受影响。', tone: 'danger' })) commit({ ...config, onlineProfiles: config.onlineProfiles.filter(p => p.id !== profile.id) }) }}>删除</button></div>
        {expanded === profile.id && renderModels(profile)}
      </article>)}
      {!config.onlineProfiles.length && <div className={styles.empty}>尚未添加 API 配置，点击“新增配置”连接模型服务。</div>}
      <article className={styles.connection}><div className={styles.connectionHeader}><button type="button" className={styles.expandButton} aria-label="展开配置 Ollama" aria-expanded={expanded === 'local'} onClick={() => { setExpanded(expanded === 'local' ? null : 'local'); setSearch('') }}><span className={`${styles.chevron} ${expanded === 'local' ? styles.open : ''}`}>›</span><span className={styles.identity}><strong>Ollama <span className={styles.localBadge}>本地</span></strong><small>本地运行，无需 API Key</small></span></button><Toggle label="启用配置 Ollama" checked={config.localEnabled !== false} onChange={() => commit({ ...config, localEnabled: config.localEnabled === false })} /><button type="button" className={styles.textBtn} disabled={busy} onClick={() => void refreshLocal()}>刷新模型</button></div>{expanded === 'local' && renderModels(null)}</article>
    </div>
    {!editor && error && <p role="alert" className={styles.error}>{error}</p>}
    <p className={styles.saveHint}>停用或删除默认项时会切换到其他已启用模型；全部停用后无法发起新请求。所有更改在“保存并应用”后生效。</p>
    {editor && createPortal(<div className={styles.editorOverlay}><section ref={dialogRef} className={styles.editor} role="dialog" aria-modal="true" aria-label={editor.id ? '编辑 API 配置' : '新增 API 配置'}>
      <header className={styles.sectionTitle}><h3>{editor.id ? '编辑 API 配置' : '新增 API 配置'}</h3><button type="button" className={styles.textBtn} aria-label="关闭配置编辑" onClick={() => { request.current++; setEditor(null); setBusy(false); setError(''); setMessage('') }}><AppIcon name="close" size={18} /></button></header>
      <fieldset className={styles.grid} disabled={busy}><label className={styles.field}><span>配置名称</span><input aria-label="配置名称" autoFocus value={editor.name} onChange={e => setEditor({ ...editor, name: e.target.value })} placeholder="例如：工作 API" /></label><div className={styles.field}><label htmlFor="online-provider">服务商</label><CustomSelect id="online-provider" ariaLabel="服务商" triggerClassName={styles.select} value={editor.provider} options={Object.keys(presets).map(p => ({ value: p, label: p === 'Custom' ? '自定义（OpenAI 兼容）' : p }))} disabled={busy} onChange={provider => { request.current++; setEditor({ ...editor, provider, baseUrl: presets[provider] ?? '', apiKey: '', models: [], disabledModels: [] }); setManualModel(providerModels[provider]?.[0] ?? ''); setMessage(''); setError('') }} /></div><label className={`${styles.field} ${styles.full}`}><span>接口地址</span><input aria-label="接口地址" type="url" value={editor.baseUrl} onChange={e => { request.current++; setEditor({ ...editor, baseUrl: e.target.value, models: [], disabledModels: [] }); setBusy(false); setMessage('') }} placeholder="https://api.example.com/v1" /></label><div className={`${styles.field} ${styles.full}`}><label htmlFor="model-api-key">API Key</label><div className={styles.secretInput}><input id="model-api-key" type={showKey ? 'text' : 'password'} autoComplete="off" value={editor.apiKey} onChange={e => { request.current++; setEditor({ ...editor, apiKey: e.target.value, models: [], disabledModels: [] }); setBusy(false); setMessage('') }} /><button type="button" aria-label={showKey ? '隐藏 API Key' : '显示 API Key'} onClick={() => setShowKey(!showKey)}>{showKey ? '隐藏' : '显示'}</button></div></div><label className={`${styles.field} ${styles.full}`}><span>模型 ID <em>可手动添加，多个用逗号分隔</em></span><input aria-label="模型 ID" value={manualModel} onChange={e => setManualModel(e.target.value)} placeholder="例如：gpt-4.1" /></label></fieldset>
      <p className={styles.notice}>{editor.models.length ? `已保存 ${editor.models.length} 个模型，测试连接可补充接口返回的模型列表。` : '填写模型 ID 后可测试连接并获取模型列表；接口不提供列表时保留手动添加的模型。'}</p>
      <div className={styles.editorActions}><button type="button" className={styles.outlineBtn} disabled={busy} onClick={() => void testEditor()}>{busy ? '正在测试…' : '测试连接并获取模型'}</button><label className={styles.checkLabel}><input type="checkbox" disabled={busy} checked={editor.makeDefault} onChange={e => setEditor({ ...editor, makeDefault: e.target.checked })} />设为默认配置</label></div>
      {message && <p role="status" className={styles.notice}>{message}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}
      <footer className={styles.editorActions}><button type="button" className={styles.outlineBtn} onClick={() => { request.current++; setEditor(null); setBusy(false); setError(''); setMessage('') }}>取消</button><button type="button" className={styles.primaryBtn} disabled={busy} onClick={saveEditor}>{editor.id ? '保存配置' : '添加配置'}</button></footer>
    </section></div>, document.body)}
  </div>
}
