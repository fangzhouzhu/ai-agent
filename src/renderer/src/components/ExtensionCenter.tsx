import { FormButton, FormInput } from './FormField'
import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { McpConnection, ExtensionChange } from '../../../shared/extensions'
import SkillsPanel from './SkillsPanel'
import { useAppDialog } from './AppDialogProvider'
import AppIcon from './AppIcon'
import styles from './ExtensionCenter.module.css'

const tabs = [
  { id: 'skills', label: '技能', description: '把常用指令保存成技能，在对话中用关键词或 #技能名 调用。' },
  { id: 'mcp', label: 'MCP 服务', description: '连接本机 MCP 服务，在对话中输入 /mcp 服务名 请求 即可调用，每次调用需确认参数。' },
] as const
type TabId = (typeof tabs)[number]['id']

export default function ExtensionCenter() {
  const [tab, setTab] = useState<TabId>('skills')
  const baseId = useId()
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({})
  const current = tabs.find(item => item.id === tab)!
  function onTabKey(event: React.KeyboardEvent) {
    const index = tabs.findIndex(item => item.id === tab)
    let next = index
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    setTab(tabs[next].id)
    tabRefs.current[tabs[next].id]?.focus()
  }
  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1>插件中心</h1>
          <p>{current.description}</p>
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
                className={styles.tab}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            )
          })}
        </div>
      </header>
      <div role="tabpanel" id={`${baseId}-panel-${tab}`} aria-labelledby={`${baseId}-tab-${tab}`} tabIndex={0} className={styles.panel}>
        {tab === 'skills' ? <SkillsPanel /> : <McpPanel />}
      </div>
    </div>
  )
}

function McpPanel() {
  const { confirm } = useAppDialog()
  const [servers, setServers] = useState<McpConnection[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [adding, setAdding] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [copied, setCopied] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try {
      setServers(await window.electronAPI.extensions.list())
    } catch (e) {
      setLoadError((e as Error).message)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  async function change(request: ExtensionChange) {
    if (pending) return
    const key = request.action === 'connect' ? 'connect' : request.name
    setPending(key); setError(''); setNotice('')
    try {
      const next = await window.electronAPI.extensions.change(request)
      setServers(next)
      if (request.action === 'connect') {
        setName(''); setUrl(''); setAdding(null)
        setNotice(`已连接 ${request.name.trim()}，读取到 ${next.find(server => server.name === request.name.trim())?.tools.length ?? 0} 个工具。`)
      } else if (request.action === 'refresh') {
        setNotice(`已刷新 ${request.name} 的工具。`)
      } else if (request.action === 'remove') {
        setNotice(`已移除 ${request.name}。`)
      }
    } catch (e) {
      setError(key === 'connect' ? (e as Error).message : `${request.name}：${(e as Error).message}`)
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
    } catch { /* 剪贴板不可用时保持原状 */ }
  }

  const formOpen = adding ?? servers?.length === 0
  return (
    <section aria-label="本机 MCP 服务">
      <div className={styles.sectionHead}>
        <div>
          <h2>本机 MCP 服务</h2>
          <p>所用 Agent 模型需支持工具调用。</p>
        </div>
        {!!servers?.length && (
          <FormButton onClick={() => { setAdding(!formOpen); setError('') }} aria-expanded={formOpen}>
            <AppIcon name="plus" size={16} />
            {formOpen ? '收起' : '添加服务'}
          </FormButton>
        )}
      </div>

      {servers === null && !loadError && <p role="status" className={styles.status}>正在读取 MCP 服务…</p>}
      {loadError && (
        <div role="alert" className={styles.alert}>
          <span>{loadError}</span>
          <FormButton onClick={() => void load()}>重试</FormButton>
        </div>
      )}

      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}

      {formOpen && servers !== null && (
        <form className={styles.form} onSubmit={event => { event.preventDefault(); void change({ action: 'connect', name: name.trim(), url }) }}>
          <div className={styles.formHead}>
            <h3>连接 Streamable HTTP 服务</h3>
            <p>仅连接你信任的本机服务。请求、工具定义和调用结果会发给所选模型。</p>
          </div>
          <div className={styles.formFields}>
            <label>服务名<FormInput placeholder="例如 docs" value={name} required disabled={pending !== null} maxLength={32} onChange={e => setName(e.target.value)} /></label>
            <label>MCP 地址<FormInput placeholder="http://127.0.0.1:端口/mcp" value={url} required disabled={pending !== null} type="url" onChange={e => setUrl(e.target.value)} /></label>
            <div className={styles.formButtons}>
              <FormButton type="submit" variant="primary" disabled={pending !== null || !name.trim() || !url.trim()}>
                {pending === 'connect' ? '连接中…' : '连接并读取工具'}
              </FormButton>
            </div>
          </div>
        </form>
      )}

      {!!servers?.length && (
        <ul className={styles.servers}>
          {servers.map(server => {
            const busy = pending === server.name
            return (
              <li key={server.name} className={styles.server} data-enabled={server.enabled}>
                <div className={styles.serverHead}>
                  <span className={styles.serverIcon} aria-hidden="true"><AppIcon name="server" size={18} /></span>
                  <div className={styles.serverInfo}>
                    <div className={styles.serverName}>
                      <strong>{server.name}</strong>
                      <span className={styles.badge} data-on={server.enabled}>{server.enabled ? '已启用' : '已停用'}</span>
                      {busy && <span role="status" className={styles.busy}>处理中…</span>}
                    </div>
                    <span className={styles.serverUrl} title={server.url}>{server.url}</span>
                  </div>
                  <div className={styles.serverActions}>
                    <FormButton disabled={pending !== null} onClick={() => change({ action: 'refresh', name: server.name })}>
                      <AppIcon name="refresh" size={14} />刷新工具
                    </FormButton>
                    <FormButton disabled={pending !== null} onClick={() => change({ action: 'toggle', name: server.name })}>
                      {server.enabled ? '停用' : '启用'}
                    </FormButton>
                    <FormButton className={styles.danger} disabled={pending !== null} onClick={() => void remove(server)}>
                      移除
                    </FormButton>
                  </div>
                </div>
                <div className={styles.serverFoot}>
                  <button type="button" className={styles.command} onClick={() => void copyCommand(server)} aria-label={`复制 /mcp ${server.name} 命令`}>
                    <code>/mcp {server.name} </code>
                    <span className={styles.commandLabel}>{copied === server.name ? '已复制' : '复制'}</span>
                  </button>
                  <span className={styles.toolCount}>{server.tools.length} 个工具</span>
                  {server.tools.length === 0
                    ? <span className={styles.toolHint}>{server.enabled ? '尚未读取到工具，可点击“刷新工具”重试。' : '启用后可读取工具。'}</span>
                    : <div className={styles.tools}>{server.tools.map(tool => <span key={tool} className={styles.tool}>{tool}</span>)}</div>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
