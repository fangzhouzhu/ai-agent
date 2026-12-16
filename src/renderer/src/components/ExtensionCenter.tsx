import { FormInput } from './FormField'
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
        <p>仅连接你信任的本机服务。请在普通对话中输入 <code>/mcp 服务名 请求</code>，使用支持工具调用的 OpenAI 兼容 Agent 模型。</p>
        <p className={styles.muted}>本次请求、工具定义和调用结果会发给所选模型。每次调用需确认参数，外部工具的操作无法通过项目变更卡撤销。</p>
        <form className={styles.row} style={{ marginTop: 12 }} onSubmit={e => { e.preventDefault(); void change({ action: 'connect', name, url }) }}>
          <FormInput style={{ flex: '1 1 130px' }} placeholder="服务名，如 docs" aria-label="服务名" value={name} required maxLength={32} onChange={e => setName(e.target.value)} />
          <FormInput style={{ flex: '1 1 200px' }} placeholder="http://127.0.0.1:端口/mcp" aria-label="MCP 地址" value={url} required type="url" onChange={e => setUrl(e.target.value)} />
          <button disabled={busy} className={styles.primary}>{busy ? '处理中…' : '连接并读取工具'}</button>
        </form>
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
