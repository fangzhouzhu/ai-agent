import { FormButton, FormInput } from './FormField'
import React, { useEffect, useState } from 'react'
import type { McpConnection, ExtensionChange } from '../../../shared/extensions'
import SkillsPanel from './SkillsPanel'
import { Action } from './Workbench'
import styles from './Workbench.module.css'

export default function ExtensionCenter() {
  const [showMcp, setShowMcp] = useState(false)
  const [servers, setServers] = useState<McpConnection[]>([])
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void window.electronAPI.extensions.list().then(setServers).catch(e => setError(e.message))
  }, [])
  async function change(request: ExtensionChange) {
    if (busy) return
    setBusy(true); setError('')
    try {
      setServers(await window.electronAPI.extensions.change(request))
      if (request.action === 'connect') { setName(''); setUrl('') }
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <>
    <header className={styles.toolbar}>
      <strong>插件中心</strong>
      <Action label="技能" aria-pressed={!showMcp} onClick={() => setShowMcp(false)} />
      <Action label="MCP 服务" aria-pressed={showMcp} onClick={() => setShowMcp(true)} />
    </header>
    {!showMcp ? <SkillsPanel /> : <main className={styles.page}>
      <h1>本机 MCP 服务</h1>
      <section className={styles.card}>
        <h3>连接 Streamable HTTP 服务</h3>
        <p>连接后，在普通对话中输入 <code>/mcp 服务名 请求</code>。所用 Agent 模型需支持工具调用。</p>
        <form className={styles.connectionForm} onSubmit={e => { e.preventDefault(); void change({ action: 'connect', name, url }) }}>
          <label>服务名<FormInput placeholder="例如 docs" value={name} required disabled={busy} maxLength={32} onChange={e => setName(e.target.value)} /></label>
          <label>MCP 地址<FormInput placeholder="http://127.0.0.1:端口/mcp" value={url} required disabled={busy} type="url" onChange={e => setUrl(e.target.value)} /></label>
          <FormButton type="submit" variant="primary" disabled={busy || !name.trim() || !url.trim()}>{busy ? '处理中…' : '连接并读取工具'}</FormButton>
        </form>
        <p className={styles.muted}>仅连接你信任的本机服务。请求、工具定义和调用结果会发给所选模型，每次调用需确认参数。</p>
        {error && <p className={styles.error} role="alert">{error}</p>}
      </section>
      {servers.map(server => <section className={styles.card} key={server.name}>
        <div className={styles.row}>
          <strong>{server.name}</strong><span className={styles.muted}>{server.url}</span>
          <Action className={styles.toggle} label="刷新工具" disabled={busy} onClick={() => change({ action: 'refresh', name: server.name })} />
          <Action label={server.enabled ? '停用' : '启用'} disabled={busy} onClick={() => change({ action: 'toggle', name: server.name })} />
          <Action label="移除" disabled={busy} onClick={() => change({ action: 'remove', name: server.name })} />
        </div>
        <p><code>/mcp {server.name} </code> · {server.tools.length} 个工具</p>
        <p className={styles.muted}>{server.tools.join(' · ')}</p>
      </section>)}
    </main>}
  </>
}
