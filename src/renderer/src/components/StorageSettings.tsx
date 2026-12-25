import React, { useEffect, useState } from 'react'
import type { ChatExportFormat, StorageAction, StorageInfo } from '../../../shared/storageSettings'
import CustomSelect from './CustomSelect'
import { FormButton, PrimaryButton } from './FormField'
import styles from './StorageSettings.module.css'

const groups = [
  ['chats', '对话与索引', 'var(--ui-color-accent)'],
  ['images', '图片', 'var(--ui-color-success)'],
  ['knowledge', '知识库', 'var(--ui-color-warning)'],
  ['other', '其他', 'var(--ui-color-muted)'],
] as const

function bytes(n: number) {
  const unit = n ? Math.min(4, Math.floor(Math.log(n) / Math.log(1024))) : 0
  return (n / 1024 ** unit).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit]
}

type Props = {
  busy: boolean
  current: { id: string; title: string } | null
  onExport: () => Promise<void>
  onImport: () => Promise<void>
}

export default function StorageSettings({ busy, current, onExport, onImport }: Props) {
  const [info, setInfo] = useState<StorageInfo>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [scope, setScope] = useState(current ? 'current' : 'all')
  const [format, setFormat] = useState<ChatExportFormat>('json')
  const [exporting, setExporting] = useState(false)
  const [result, setResult] = useState<{ error?: boolean; text: string }>()
  const disabled = busy || working || exporting
  const exportChats = async () => {
    setExporting(true)
    setResult(undefined)
    try {
      const saved = await window.electronAPI.storage.exportChats(format, scope === 'current' ? current?.id : undefined)
      if (saved) setResult({ text: `已导出 ${saved.count} 条会话到 ${saved.filePath}` })
    } catch (err) {
      setResult({ error: true, text: err instanceof Error ? err.message : '导出失败，请重试。' })
    } finally { setExporting(false) }
  }
  const run = async (action: StorageAction) => {
    setWorking(true)
    setError('')
    try { setInfo(await window.electronAPI.storage.settings(action)) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setWorking(false) }
  }
  useEffect(() => { void run('status') }, [])
  const button = (label: string, action: StorageAction | (() => Promise<void>)) =>
    <FormButton variant="outline" disabled={disabled}
      onClick={() => void (typeof action === 'string' ? run(action) : action())}>{label}</FormButton>
  const total = info ? Object.values(info.sizes).reduce((sum, size) => sum + size, 0) : 0
  return <section className={styles.page} aria-label="数据与存储">
    <header><h2>数据与存储</h2>{button('刷新', 'status')}</header>
    {working && !info && <p role="status">正在统计本机数据…</p>}
    {(error || info?.error) && <p role="alert" className={styles.error}>{error || info?.error}</p>}
    {info && <>
      <p>本机数据共占用 <strong>{bytes(total)}</strong>，不含自动备份。</p>
      <div className={styles.bar} aria-hidden="true">{groups.map(([key, , color]) =>
        <span key={key} style={{ background: color, flexGrow: info.sizes[key] }} />)}</div>
      <ul>{groups.map(([key, label, color]) =>
        <li key={key}><i style={{ background: color }} />{label}<strong>{bytes(info.sizes[key])}</strong></li>)}</ul>
      <div className={styles.row}>
        <div><h3>数据目录</h3><p>{info.root}</p>
          <p role="status">{info.pending ? '下次启动时复制到 ' + info.pending : '更改后将在下次启动时复制数据，原目录会保留。'}</p></div>
        <div className={styles.actions}>{button('打开目录', 'open-data')}
          {info.pending ? button('取消迁移', 'cancel-move') : button('更改位置', 'choose-data')}</div>
      </div>
      <div className={styles.row}>
        <div><h3>自动备份</h3><p>每天在应用空闲时生成一份 SQLite 备份，包含会话、附件和配置，保留最近 7 份。</p>
          <p>{info.lastBackup ? '最近备份 ' + info.lastBackup : '当前目录暂无自动备份'}</p></div>
        <CustomSelect ariaLabel="自动备份频率" rootClassName={styles.select}
          disabled={disabled} value={info.automatic ? 'enable' : 'disable'}
          options={[{ value: 'disable', label: '关闭' }, { value: 'enable', label: '每天' }]}
          onChange={value => run(value === 'enable' ? 'enable' : 'disable')} />
      </div>
      <div className={styles.row}>
        <div><h3>备份目录</h3><p>{info.backupDir}</p></div>
        <div className={styles.actions}>{button('打开备份目录', 'open-backup')}{button('更改备份位置', 'choose-backup')}</div>
      </div>
      <div className={styles.row}>
        <div><h3>手动备份与恢复</h3>
          <p>ZIP 包含数据库、附件和配置。备份未加密，连接密钥不会随设置保存。</p>
          <p>可恢复 ZIP、自动备份的 SQLite 文件或旧版 JSON 备份。恢复会替换当前数据。</p>
        </div>
        <div className={styles.actions}>{button('备份为 ZIP', onExport)}{button('恢复备份', onImport)}</div>
      </div>
      {busy && <p role="status">正在处理备份…</p>}
      <div className={styles.row}>
        <div><h3>导出聊天记录</h3>
          <p>导出消息正文、时间和附件名称，不含附件文件。导出的记录不能用于恢复备份。</p>
          {scope === 'current' && current && <p className={styles.title} title={current.title}>当前会话 · {current.title}</p>}
        </div>
        <div className={styles.actions}>
          <CustomSelect ariaLabel="导出范围" rootClassName={styles.select} disabled={disabled || !current}
            value={scope} onChange={value => { setScope(value); setResult(undefined) }}
            options={[{ value: 'current', label: '当前会话' }, { value: 'all', label: '全部会话' }]} />
          <CustomSelect ariaLabel="导出格式" rootClassName={styles.select} disabled={disabled}
            value={format} onChange={value => { setFormat(value === 'md' ? 'md' : 'json'); setResult(undefined) }}
            options={[{ value: 'json', label: 'JSON' }, { value: 'md', label: 'Markdown' }]} />
          <PrimaryButton icon="download" disabled={disabled} onClick={exportChats}>
            {exporting ? '正在导出…' : result?.error ? '重试导出' : '导出记录'}
          </PrimaryButton>
        </div>
      </div>
      {result && <p role={result.error ? 'alert' : 'status'} className={result.error ? styles.error : undefined}>{result.text}</p>}
    </>}
  </section>
}
