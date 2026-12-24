import PictureSettingsPanel from './PictureSettingsPanel'
import ProviderIcon from './ProviderIcon'
import { MODEL_PROVIDERS, getModelProvider } from '../../../shared/modelProviders'
import type { ModelSaveState } from '../modelSettingsAutoSave'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ModelRouteConfig, OnlineProviderConfig, SavedOnlineProfile } from '../modelSettings'
import { reconcileModelSelection, selectProfileModel, validateOnlineConnection } from '../modelSettings'
import { enabledProfileModels, profileModels } from '../../../shared/modelAvailability'
import styles from './ModelSettings.module.css'
import { FormInput, FormSelect } from './FormField'
import AppIcon from './AppIcon'
import { showModalWithFocusReturn, useAppDialog } from './AppDialogProvider'

type Props = {
  config: ModelRouteConfig
  saveState?: ModelSaveState
  onRetrySave?: () => void
  models: string[]
  onChange: (config: ModelRouteConfig) => void
  onRefreshModels: (models: string[]) => void
}
type Editor = OnlineProviderConfig & { id?: string; models: string[]; disabledModels: string[]; modelLabels?: Record<string,string> }

function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: () => void }) {
  return <button type="button" className={styles.toggle} role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={onChange}><span /></button>
}

export default function ModelSettings({ config, saveState, onRetrySave, models, onChange, onRefreshModels }: Props) {
  const { confirm } = useAppDialog()
  const [expanded, setExpanded] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [editor, setEditor] = useState<Editor | null>(null)
  const [showKey, setShowKey] = useState(false)
  const [editingKey, setEditingKey] = useState(false)
  const [editorSearch, setEditorSearch] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef(0)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const needsAuthorization = editor?.provider === 'ChatGPT Plan' && !editor.apiKey
  const editing = editor !== null
  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!editing || !dialog) return
    const close = showModalWithFocusReturn(dialog)
    nameRef.current?.focus({ preventScroll: true })
    return close
  }, [editing])
  useEffect(() => () => { request.current++ }, [])
  const localModels = models.filter(m => !/embed/i.test(m))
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
    request.current++; setError(''); setMessage(''); setShowKey(false); setEditingKey(!profile?.apiKey); setEditorSearch(''); setBusy(false)
    setEditor(profile ? { ...profile, models: profileModels(profile), disabledModels: profile.disabledModels ?? [] } : {
      name: '', provider: 'OpenAI', baseUrl: getModelProvider('OpenAI')!.baseUrl, apiKey: '', models: [], disabledModels: [],
    })
  }
  const closeEditor = () => {
    if(editor?.provider==='ChatGPT Plan' && editor.apiKey && !config.onlineProfiles.some(p=>p.apiKey===editor.apiKey)) void window.electronAPI.chatgptSignOut(editor.apiKey).catch(()=>undefined)
    request.current++
    setEditor(null)
    setBusy(false)
    setError('')
    setMessage('')
  }
  const saveEditor = () => {
    if (!editor) return
    const invalid = validateOnlineConnection(editor)
    if (invalid) { setError(invalid); return }
    const name = editor.name.trim() || editor.provider
    if (config.onlineProfiles.some(p => p.id !== editor.id && p.name === name)) { setError('配置名称已存在，请换一个名称。'); return }
    const listed = [...new Set(editor.models)]
    const old = config.onlineProfiles.find(p => p.id === editor.id)
    const profile: SavedOnlineProfile = {
      ...old, name, provider: editor.provider, baseUrl: editor.baseUrl.trim().replace(/\/+$/, ''), apiKey: editor.apiKey.trim(),
      id: editor.id ?? crypto.randomUUID(), enabled: old?.enabled ?? true, models: listed, disabledModels: editor.disabledModels, modelLabels:editor.provider==='ChatGPT Plan'?editor.modelLabels:undefined,
      createdAt: old?.createdAt ?? Date.now(), updatedAt: Date.now(),
      chatModel: old?.chatModel && listed.includes(old.chatModel) ? old.chatModel : listed[0],
      agentModel: old?.agentModel && listed.includes(old.agentModel) ? old.agentModel : listed[0],
      ragModel: old?.ragModel && listed.includes(old.ragModel) ? old.ragModel : listed[0],
    }
    let next = { ...config, onlineProfiles: old ? config.onlineProfiles.map(p => p.id === profile.id ? profile : p) : [...config.onlineProfiles, profile] }
    if (!old && config.chat.provider === 'ollama' && !localModels.includes(config.chat.model)) next = { ...next, chat: { ...next.chat, model: '' } }
    if (config.activeOnlineProfileId === profile.id) {
      next = { ...next, online: { name: profile.name, provider: profile.provider, baseUrl: profile.baseUrl, apiKey: profile.apiKey } }
      if (!enabledProfileModels(profile).includes(config.chat.model)) next = { ...next, chat: { provider: 'openai-compatible', model: '' } }
    }
    commit(next); setExpanded(profile.id); setEditor(null); setError(''); setMessage('')
  }
  const loginChatGPT = async () => {
    if(!editor || editor.provider !== 'ChatGPT Plan') return
    const version=++request.current; setBusy(true); setError(''); setMessage('请在系统浏览器完成 ChatGPT 登录授权…')
    try {
      const result=await window.electronAPI.chatgptSignIn(editor.apiKey || undefined)
      if(version!==request.current) {if(!editor.apiKey)void window.electronAPI.chatgptSignOut(result.ref).catch(()=>undefined);return}
      const next={...editor, name:editor.name || `ChatGPT 订阅${result.email ? ' · '+result.email : ''}`,apiKey:result.ref,models:[],disabledModels:[]}
      setEditor(next)
      const catalog=await window.electronAPI.testOnlineApi(next)
      if(version!==request.current)return
      if(!catalog.ok){setMessage('已授权，模型列表尚未读取。');setError(catalog.message);return}
      setEditor({...next,models:catalog.models??[],modelLabels:catalog.modelLabels});setMessage('授权成功，已获取订阅模型。')
    }catch(e){if(version===request.current){setMessage('');setError(e instanceof Error?e.message:'ChatGPT 登录失败')}}
    finally{if(version===request.current)setBusy(false)}
  }
  const testEditor = async () => {
    if (!editor) return
    const invalid = validateOnlineConnection(editor)
    if (invalid) { setError(invalid); return }
    const version = ++request.current
    setBusy(true); setError(''); setMessage('正在获取模型列表…')
    try {
      const result = await window.electronAPI.testOnlineApi(editor)
      if (version !== request.current) return
      if (!result.ok) { setError(result.message); setMessage(''); return }
      setEditor(current => current && { ...current, models: [...new Set(result.models ?? [])], modelLabels:result.modelLabels })
      setEditorSearch(''); setMessage(result.message)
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
      <div className={styles.modelToolbar}><span>{listed.length} 个模型 · {listed.filter(m => !disabled.includes(m)).length} 个已启用</span><FormInput type="search" aria-label="搜索模型" placeholder="搜索模型…" value={search} onChange={e => setSearch(e.target.value)} /></div>
      {!enabled && <p className={styles.notice}>配置已停用，模型开关状态会保留，重新启用配置后生效。</p>}
      {filtered.length ? <div className={styles.modelList}>{filtered.map(model => {
        const isCurrent = config.chat.model === model && (profile ? config.chat.provider === 'openai-compatible' && config.activeOnlineProfileId === profile.id : config.chat.provider === 'ollama')
        const active = !disabled.includes(model)
        return <div className={styles.modelRow} key={model}><span className={styles.modelName} title={model}>{profile?.modelLabels?.[model] || model}</span>{isCurrent ? <span className={styles.currentBadge}><AppIcon name="check" size={13} />使用中</span> : <button type="button" className={styles.textBtn} aria-label={`使用模型 ${profile?.name ?? 'Ollama'}：${model}`} disabled={!enabled || !active} onClick={() => chooseModel(profile, model)}>使用此模型</button>}<Toggle label={`${profile?.name ?? 'Ollama'}：${model}`} checked={active} disabled={!enabled} onChange={() => toggleModel(profile, model)} /></div>
      })}</div> : <p className={styles.empty}>{listed.length ? '没有匹配的模型' : '暂无模型，请编辑配置并点击“获取模型”。'}</p>}
    </div>
  }
  return <div className={styles.page} spellCheck={false}>
    <header className={styles.heading}><div><h2>模型与连接</h2><p>管理 API 配置及可用模型，聊天、任务和知识库问答共用。</p></div><button type="button" className={styles.primaryBtn} onClick={() => openEditor()}>＋ 新增配置</button></header>
    <div className={styles.saveStatus} role={saveState?.status === 'error' ? 'alert' : 'status'}>
      {saveState?.status === 'error' ? <><span>自动保存失败：{saveState.error}</span><button type="button" className={styles.textBtn} onClick={onRetrySave}>重试保存</button></> : saveState?.status === 'saving' ? '正在保存…' : '自动保存'}
    </div>
    <div className={styles.connections}>
      <PictureSettingsPanel />
      {config.onlineProfiles.map(profile => <article className={styles.connection} key={profile.id}>
        <div className={styles.connectionHeader}><button type="button" className={styles.expandButton} aria-label={`展开配置 ${profile.name}`} aria-expanded={expanded === profile.id} onClick={() => { setExpanded(expanded === profile.id ? null : profile.id); setSearch('') }}><span className={`${styles.chevron} ${expanded === profile.id ? styles.open : ''}`}>›</span><span className={styles.providerBadge}><ProviderIcon provider={profile.provider} size={22} /></span><span className={styles.identity}><strong>{profile.name}</strong><small>{profile.provider} · {profile.baseUrl}</small></span></button><span className={styles.count}>{profile.enabled === false ? '已停用 · ' : ''}{enabledProfileModels(profile).length}/{profileModels(profile).length} 模型</span><Toggle label={`启用配置 ${profile.name}`} checked={profile.enabled !== false} onChange={() => updateProfile(profile, { enabled: profile.enabled === false })} /><button type="button" className={styles.textBtn} aria-label={`编辑配置 ${profile.name}`} onClick={() => openEditor(profile)}>编辑</button><button type="button" className={styles.deleteBtn} aria-label={`删除配置 ${profile.name}`} onClick={async () => { if (await confirm({ message: `删除配置“${profile.name}”？`, description: '删除后自动保存，其他配置不受影响。', tone: 'danger' })) { if(profile.provider==='ChatGPT Plan'){try{const result=await window.electronAPI.chatgptSignOut(profile.apiKey);if(!result.revoked)setError('本地授权已清除，但远程撤销未确认。可在 ChatGPT 设置中断开 Sage。')}catch(e){setError(e instanceof Error?e.message:'授权解除失败');return}} commit({ ...config, onlineProfiles: config.onlineProfiles.filter(p => p.id !== profile.id) }) } }}>删除</button></div>
        {expanded === profile.id && renderModels(profile)}
      </article>)}
      {!config.onlineProfiles.length && <div className={styles.empty}>尚未添加 API 配置，点击“新增配置”连接模型服务。</div>}
      <article className={styles.connection}><div className={styles.connectionHeader}><button type="button" className={styles.expandButton} aria-label="展开配置 Ollama" aria-expanded={expanded === 'local'} onClick={() => { setExpanded(expanded === 'local' ? null : 'local'); setSearch('') }}><span className={`${styles.chevron} ${expanded === 'local' ? styles.open : ''}`}>›</span><span className={styles.providerBadge}><ProviderIcon provider="ollama" size={22} /></span><span className={styles.identity}><strong>Ollama <span className={styles.localBadge}>本地</span></strong><small>本地运行，无需 API Key</small></span></button><Toggle label="启用配置 Ollama" checked={config.localEnabled !== false} onChange={() => commit({ ...config, localEnabled: config.localEnabled === false })} /><button type="button" className={styles.textBtn} disabled={busy} onClick={() => void refreshLocal()}>刷新模型</button></div>{expanded === 'local' && renderModels(null)}</article>
    </div>
    {!editor && error && <p role="alert" className={styles.error}>{error}</p>}
    <p className={styles.saveHint}>{config.onlineProfiles.some(p=>p.provider==='ChatGPT Plan') && <><a href="https://chatgpt.com/settings/usage" target="_blank" rel="noreferrer">管理 ChatGPT 订阅额度</a> · </>}停用或删除正在使用的项时会切换到其他已启用模型；全部停用后无法发起新请求。更改自动保存。</p>
    {editor && createPortal(<dialog ref={dialogRef} className={styles.editor} role="dialog" aria-label={editor.id ? '编辑 API 配置' : '新增 API 配置'} onCancel={event => { event.preventDefault(); closeEditor() }}>
      <header className={styles.sectionTitle}><h3>{editor.id ? '编辑 API 配置' : '新增 API 配置'}</h3><button type="button" className={styles.textBtn} aria-label="关闭配置编辑" onClick={closeEditor}><AppIcon name="close" size={18} /></button></header>
      <div className={styles.editorBody}>
      <fieldset className={styles.grid} disabled={busy}><label className={styles.field}><span>配置名称</span><FormInput aria-label="配置名称" ref={nameRef} value={editor.name} onChange={e => setEditor({ ...editor, name: e.target.value })} placeholder="例如：工作 API" /></label><div className={styles.field}><label htmlFor="online-provider">服务商</label><FormSelect id="online-provider" ariaLabel="服务商" className={styles.select} value={editor.provider} options={[...MODEL_PROVIDERS.map(provider => ({ value: provider.id, label: provider.label })), ...(!getModelProvider(editor.provider) ? [{ value: editor.provider, label: editor.provider }] : [])]} renderValue={option => <span className={styles.providerOption}><ProviderIcon provider={option.value} size={18} /><span>{option.label}</span></span>} renderOption={option => <span className={styles.providerOption}><ProviderIcon provider={option.value} size={20} /><span>{option.label}</span></span>} disabled={busy || (editor.provider === 'ChatGPT Plan' && Boolean(editor.apiKey))} onChange={provider => { request.current++; setEditingKey(true); setShowKey(false); setEditor({ ...editor, provider, baseUrl: getModelProvider(provider)?.baseUrl ?? '', apiKey: '', models: [], disabledModels: [], modelLabels:undefined }); setEditorSearch(''); setMessage(''); setError('') }} /></div><label className={`${styles.field} ${styles.full}`}><span>接口地址</span><FormInput aria-label="接口地址" type="url" disabled={editor.provider === 'ChatGPT Plan'} value={editor.baseUrl} onChange={e => { request.current++; setEditor({ ...editor, baseUrl: e.target.value, models: [], disabledModels: [] }); setBusy(false); setMessage('') }} placeholder="https://api.example.com/v1" />{getModelProvider(editor.provider)?.hint && <small className={styles.providerHint}>{getModelProvider(editor.provider)?.hint}</small>}</label><div className={`${styles.field} ${styles.full}`}>{editor.provider === 'ChatGPT Plan' ? <div className={styles.savedKey}><span>{editor.apiKey ? 'ChatGPT 已授权（使用订阅额度）' : '尚未授权 ChatGPT 订阅'}</span><button type="button" className={styles.outlineBtn} disabled={busy} onClick={() => void loginChatGPT()}>{editor.apiKey ? '重新授权' : 'Continue with ChatGPT'}</button></div> : editingKey ? <><label htmlFor="model-api-key">API Key</label><div className={styles.secretInput}><FormInput id="model-api-key" type={showKey ? 'text' : 'password'} autoComplete="off" value={editor.apiKey} onChange={e => { request.current++; setEditor({ ...editor, apiKey: e.target.value, models: [], disabledModels: [] }); setBusy(false); setMessage('') }} /><button type="button" aria-label={showKey ? '隐藏 API Key' : '显示 API Key'} onClick={() => setShowKey(!showKey)}>{showKey ? '隐藏' : '显示'}</button></div></> : <div className={styles.savedKey}><span><AppIcon name="shield" size={15} />API Key 已配置</span><button type="button" className={styles.textBtn} aria-label="更换 API Key" onClick={() => { request.current++; setShowKey(false); setEditingKey(true); setEditor({ ...editor, apiKey: '' }); setMessage(''); setError('') }}>更换</button></div>}</div></fieldset>
      <div className={styles.editorActions}><button type="button" className={styles.outlineBtn} disabled={busy || needsAuthorization} onClick={() => void testEditor()}>{busy && !needsAuthorization ? '正在获取…' : '获取模型'}</button><span className={styles.notice}>{editor.provider === 'ChatGPT Plan' ? '授权后读取当前账户模型；额度与其他 ChatGPT 使用共享。' : '填写接口地址和 API Key 后，即可读取模型列表。'}</span></div>
      <section className={styles.editorModels} aria-label="API 模型列表">
        <div className={styles.modelToolbar}><span>{editor.models.length} 个模型 · {editor.models.filter(model => !editor.disabledModels.includes(model)).length} 个已启用</span><FormInput type="search" aria-label="搜索 API 模型" placeholder="搜索模型…" value={editorSearch} onChange={event => setEditorSearch(event.target.value)} /></div>
        {editor.models.length ? <div className={styles.editorModelList}>{editor.models.filter(model => model.toLowerCase().includes(editorSearch.toLowerCase())).map(model => <div className={styles.modelRow} key={model}><span className={styles.modelName} title={model}>{editor.modelLabels?.[model] || model}</span><Toggle label={`编辑模型：${model}`} checked={!editor.disabledModels.includes(model)} disabled={busy} onChange={() => setEditor(current => current && { ...current, disabledModels: current.disabledModels.includes(model) ? current.disabledModels.filter(item => item !== model) : [...current.disabledModels, model] })} /></div>)}{!editor.models.some(model => model.toLowerCase().includes(editorSearch.toLowerCase())) && <p className={styles.empty}>没有匹配的模型</p>}</div> : <p className={styles.empty}>{needsAuthorization ? '点击“Continue with ChatGPT”完成授权后，将自动获取模型。' : '暂无模型，点击“获取模型”读取接口支持的模型。'}</p>}
      </section>
      {message && <p role="status" className={styles.notice}>{message}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}
      </div>
      <footer className={styles.editorActions}><button type="button" className={styles.outlineBtn} onClick={closeEditor}>取消</button><button type="button" className={styles.primaryBtn} disabled={busy || needsAuthorization} onClick={saveEditor}>{editor.id ? '保存配置' : '添加配置'}</button></footer>
    </dialog>, document.body)}
  </div>
}
