import OperationError from './OperationError'
import { mcpGuide } from '../../../shared/mcpGuide'
import switches from './SkillsPanel.module.css'
import { PrimaryButton, FormButton, FormInput, FormSelect } from './FormField'
import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { McpConnection, ExtensionChange, McpScope, McpAuth } from '../../../shared/extensions'
import SkillsPanel from './SkillsPanel'
import { useAppDialog } from './AppDialogProvider'
import AppIcon from './AppIcon'
import styles from './ExtensionCenter.module.css'

const tabs = [
  { id: 'skills', label: '技能', icon: 'skills' },
  { id: 'mcp', label: 'MCP 服务', icon: 'server' },
] as const

export type PanelProps = {
  onSkillsSaved?: (skills: import('../../../preload').SkillConfig[]) => void
  renderPanel: (parts: {
    action: React.ReactNode
    list: React.ReactNode
    footer?: React.ReactNode
    detailKey?: string
    detail: React.ReactNode
  }) => React.ReactNode
}

type TabId = (typeof tabs)[number]['id']

export default function ExtensionCenter({ onSkillsSaved }: Pick<PanelProps, "onSkillsSaved">) {
  const [tab, setTab] = useState<TabId>('skills')
  const baseId = useId()
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({})
  const focusTab = useRef(false)
  React.useLayoutEffect(() => {
    if (focusTab.current) tabRefs.current[tab]?.focus()
    focusTab.current = false
  }, [tab])

  function selectTab(next: TabId) {
    if (next === tab) return
    focusTab.current = true
    setTab(next)
  }

  function onTabKey(event: React.KeyboardEvent) {
    const index = tabs.findIndex(item => item.id === tab)
    let next = index
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    selectTab(tabs[next].id)
  }
  const renderPanel: PanelProps['renderPanel'] = ({ action, list, footer, detailKey, detail }) => (
    <div className={styles.split}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1>插件中心</h1>
          {action}
        </div>
        <div role="tablist" aria-label="插件类型" className={styles.tabs} onKeyDown={onTabKey}>
          {tabs.map(item => {
            const selected = item.id === tab
            return (
              <button
                key={item.id}
                ref={element => { tabRefs.current[item.id] = element }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${item.id}`}
                aria-selected={selected}
                aria-controls={`${baseId}-panel-${item.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectTab(item.id)}
              >
                <AppIcon name={item.icon} size={16} />{item.label}
              </button>
            )
          })}
        </div>
      </header>
      <div role="tabpanel" id={`${baseId}-panel-${tab}`} aria-labelledby={`${baseId}-tab-${tab}`} className={styles.panel}>
        <div className={styles.rail}>
          <div className={styles.list}>{list}</div>
          {footer && <div className={styles.footer}>{footer}</div>}
        </div>
        <div key={detailKey} className={styles.detail}>{detail}</div>
      </div>
    </div>
  )

  const Panel = tab === 'skills' ? SkillsPanel : McpPanel
  return <div className={styles.container}><Panel renderPanel={renderPanel} onSkillsSaved={onSkillsSaved} /></div>
}

const scopes = [
  { value: 'local', label: '本机' },
  { value: 'lan', label: '局域网' },
  { value: 'public', label: '公网 HTTPS' },
]
const authOptions = [
  { value: '', label: '无需认证' },
  { value: 'bearer', label: 'Bearer Token' },
  { value: 'apiKey', label: 'X-API-Key' },
]

function McpSwitch({ label, checked, disabled, onChange }: {
  label: string; checked: boolean; disabled: boolean; onChange: (enabled: boolean) => void
}) {
  return <label className={switches.enableSwitch}>
    <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled}
      onChange={event => onChange(event.target.checked)} />
    <span className={switches.enableSwitchTrack} aria-hidden="true" />
    <span>{label}</span>
  </label>
}

function McpPanel({ renderPanel }: PanelProps) {
  const [selected, setSelected] = useState('')
  const { confirm } = useAppDialog()
  const [servers, setServers] = useState<McpConnection[] | null>(null)
  const [chatEnabled, setChatEnabled] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [scope, setScope] = useState<McpScope>('local')
  const [auth, setAuth] = useState<McpAuth | ''>('')
  const [secret, setSecret] = useState('')
  const secure = scope === 'public' || (scope === 'lan' && /^https:\/\//i.test(url))
  function clearAuth() { setSecret(''); setAuth('') }

  async function connect() {
    if (scope === 'lan' && !await confirm({
      title: '允许访问此局域网服务？',
      message: url + '\n仅连接你信任的设备。启用后，自动选择工具时也会连接此地址。' +
        (secure ? '' : 'HTTP 明文传输，网络中的其他人可能看到或篡改参数和结果。'),
      confirmText: '允许并连接', tone: 'danger',
    })) return
    void change({ action: 'connect', name: name.trim(), url, scope, allowLan: scope === 'lan',
      ...(secure && auth ? { auth, secret } : {}) })
  }

  async function refresh(target: McpConnection) {
    if (await confirm({
      title: '重新信任此服务的工具？',
      message: target.url + '\n刷新会接受最新的工具说明和参数定义。请确认你信任该服务及其变更。',
      confirmText: '信任并刷新',
    })) void change({ action: 'refresh', name: target.name })
  }
  const [adding, setAdding] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [copied, setCopied] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const [list, enabled] = await Promise.all([window.electronAPI.extensions.list(), window.electronAPI.extensions.chatEnabled()])
      setServers(list)
      setChatEnabled(enabled)
    } catch (e) {
      setLoadError((e as Error).message)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  async function changeGlobal(enabled: boolean) {
    if (pending) return
    setPending('global'); setError(''); setNotice('')
    try {
      setChatEnabled(await window.electronAPI.extensions.setChatEnabled(enabled))
    } catch (e) {
      setError((e as Error).message)
    } finally { setPending(null) }
  }

  async function change(request: ExtensionChange) {
    if (pending) return
    const key = request.action === 'connect' ? 'connect' : request.name
    setPending(key); setError(''); setNotice('')
    try {
      const next = await window.electronAPI.extensions.change(request)
      setServers(next)
      if (request.action === 'connect') {
        setSelected(request.name.trim())
        clearAuth(); setName(''); setUrl(''); setAdding(null)
        setNotice(`已连接 ${request.name.trim()}，读取到 ${next.find(server => server.name === request.name.trim())?.tools.length ?? 0} 个工具。`)
      } else if (request.action === 'refresh') {
        const revoked = servers?.find(item => item.name === request.name)?.automatic &&
          !next.find(item => item.name === request.name)?.automatic
        setNotice(revoked ? '工具定义已变化，已关闭此服务的自主调用。请核对后重新授权。' : `已刷新 ${request.name} 的工具。`)
      } else if (request.action === 'remove') {
        setNotice(`已移除 ${request.name}。`)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(null)
    }
  }

  async function remove(server: McpConnection) {
    const accepted = await confirm({
      title: `移除 MCP 服务“${server.name}”？`,
      message: '移除后，对话中将无法再通过 /mcp 调用它的工具。',
      confirmText: '移除',
      tone: 'danger',
    })
    if (accepted) void change({ action: 'remove', name: server.name })
  }

  async function copyCommand(server: McpConnection) {
    try {
      await navigator.clipboard.writeText(`/mcp ${server.name} `)
      setCopied(server.name)
      setTimeout(() => setCopied(current => (current === server.name ? '' : current)), 1500)
    } catch { setError('复制失败，请手动复制命令。') }
  }

  const formOpen = adding ?? servers?.length === 0
  const server = servers?.find(item => item.name === selected) ?? servers?.[0]
  const guide = server && mcpGuide(server)
  return renderPanel({
    action: server && (
      <PrimaryButton icon={formOpen ? 'close' : 'plus'} variant={formOpen ? 'cancel' : 'primary'} disabled={!!pending} onClick={() => { clearAuth(); setAdding(!formOpen); setError('') }} aria-expanded={formOpen}>
        {formOpen ? '取消' : '添加服务'}
      </PrimaryButton>
    ),
    list: <>
      {servers === null && !loadError && <p role="status" className={styles.status}>正在读取 MCP 服务…</p>}
      {loadError && <OperationError error={loadError} retry={() => void load()} />}
      {servers && <p className={styles.status}>{servers.length} 个服务 · {servers.filter(item => item.enabled).length} 个已启用</p>}
      {servers?.map(item => (
        <button key={item.name} className={styles.row} type="button" disabled={!!pending}
          aria-current={!formOpen && item === server}
          onClick={() => { clearAuth(); setSelected(item.name); setAdding(false); setNotice(''); setError('') }}>
          <AppIcon name="server" size={24} />
          <span>
            <strong title={item.name}>{item.name}</strong>
            <small className={styles.purpose}>{mcpGuide(item).preview}</small>
            <small>{item.enabled ? '已启用' : '已停用'} · {item.tools.length} 个工具
              {item.enabled && item.automatic && chatEnabled && ' · 可自主调用'}</small>
          </span>
        </button>
      ))}
    </>,
    footer: servers && <div aria-busy={pending === 'global'}>
      <McpSwitch label="普通对话自主调用 MCP" checked={chatEnabled} disabled={!!pending}
        onChange={enabled => void changeGlobal(enabled)} />
      <p className={styles.autoHint} role="status">{pending === 'global' ? '保存中…' : chatEnabled
        ? `已允许 ${servers.filter(s => s.enabled && s.automatic).length} 个服务。可在服务详情中调整授权。`
        : '关闭时仍可用 /mcp 命令。'}</p>
    </div>,
    detailKey: formOpen ? undefined : server?.name,
    detail: <section aria-label="MCP 服务详情">
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {error && <OperationError error={error} />}
      {formOpen && servers !== null && (
        <form className={styles.form} onSubmit={event => { event.preventDefault(); void connect() }}>
          <div className={styles.formHead}>
            <h3>连接 Streamable HTTP 服务</h3>
            <p>仅连接可信服务。启用后可自动读取工具。调用参数经你确认后发送给服务，工具定义和结果会发给模型。</p>
          </div>
          <div className={styles.formFields}>
            <label>连接类型<FormSelect ariaLabel="连接类型" options={scopes} value={scope} disabled={!!pending}
              onChange={value => { clearAuth(); setUrl(''); setError(''); setScope(value as McpScope) }} /></label>
            <label>服务名<FormInput aria-label="服务名" placeholder="例如 docs" value={name} required disabled={pending !== null} maxLength={32} onChange={e => setName(e.target.value)} /></label>
            <label>MCP 地址<FormInput aria-label="MCP 地址" placeholder={scope === 'public' ? 'https://example.com/mcp' : scope === 'lan' ? 'http://192.168.1.10:8080/mcp' : 'http://127.0.0.1:端口/mcp'} value={url} required disabled={pending !== null} type="url" onChange={e => { setSecret(''); setUrl(e.target.value) }} /></label>
            {secure && <label>认证方式<FormSelect ariaLabel="认证方式" options={authOptions} value={auth} disabled={!!pending}
              onChange={value => { setSecret(''); setAuth(value as McpAuth | '') }} /></label>}
            {secure && auth && <label>凭据<FormInput type="password" aria-label="凭据" autoComplete="off"
              placeholder="仅填密钥，系统加密保存" maxLength={4096} required disabled={!!pending}
              value={secret} onChange={e => setSecret(e.target.value)} /></label>}
            {scope === 'lan' && !secure && <p className={styles.warning}>请填写私有 IP。HTTP 明文传输，无法使用认证凭据。</p>}
            <div className={styles.formButtons}>
              <PrimaryButton type="submit" icon="server" disabled={pending !== null || !name.trim() || !url.trim()}>
                {pending === 'connect' ? '连接中…' : '连接并读取工具'}
              </PrimaryButton>
            </div>
          </div>
        </form>
      )}

      {!formOpen && server && guide && (
        <div key={server.name}>
          <h2 className={styles.detailTitle}>{server.name}</h2>
          {guide.purpose && <p className={styles.overview}>{guide.purpose}</p>}
          <p className={styles.status}>{server.enabled ? '已启用' : '已停用'} · {scopes.find(s => s.value === (server.scope ?? 'local'))?.label} · {server.url}
            {server.auth && ' · ' + authOptions.find(a => a.value === server.auth)?.label}</p>
          {pending && <p role="status">处理中…</p>}
          <div className={styles.serverActions}>
            <FormButton disabled={pending !== null} onClick={() => void refresh(server)}>
              <AppIcon name="refresh" size={14} />刷新工具
            </FormButton>
            <FormButton disabled={pending !== null} onClick={() => change({ action: 'toggle', name: server.name })}>
              {server.enabled ? '停用' : '启用'}
            </FormButton>
            <FormButton className={styles.danger} disabled={pending !== null} onClick={() => void remove(server)}>
              移除
            </FormButton>
          </div>
          <McpSwitch label="允许在普通对话中自主选择此服务" checked={server.automatic === true}
            disabled={!!pending || !server.generation || (!server.enabled && !server.automatic)}
            onChange={enabled => void change({ action: 'automatic', name: server.name, generation: server.generation!, enabled })} />
          <p className={styles.autoHint}>
            {!chatEnabled && '全局开关已关闭。'}
            需要支持工具调用的在线兼容模型。选择服务会额外请求一次模型。选中后会连接服务读取工具，每次发送参数前仍需确认。
          </p>
          <button type="button" className={styles.command} onClick={() => void copyCommand(server)} aria-label={`复制 /mcp ${server.name} 命令`}>
            <strong>/mcp {server.name}</strong>
            <span role="status">{copied === server.name ? '已复制' : '复制'}</span>
          </button>
          {guide.example && <p className={styles.example}>示例　/mcp {server.name} {guide.example}</p>}
          <p className={styles.status}>在对话中输入命令和请求。模型需支持工具调用，每次调用前请核对参数。</p>
          <h3>工具功能（{server.tools.length}）</h3>
          {server.tools.length === 0
            ? <p>{server.enabled ? '尚未读取到工具，可点击“刷新工具”重试。' : '启用后可读取工具。'}</p>
            : <dl className={styles.tools}>
              {guide.tools.map(({ name, summary, original }) => (
                <div key={name}>
                  <dt><code>{name}</code></dt>
                  <dd>
                    {summary || original || (server.toolDescriptions ? '服务未提供此工具的说明。' : '点击“刷新工具”获取服务提供的说明。')}
                    {summary && original && <details>
                      <summary>服务原文</summary>
                      {original}
                    </details>}
                  </dd>
                </div>
              ))}
            </dl>}
        </div>
      )}
    </section>,
  })
}
