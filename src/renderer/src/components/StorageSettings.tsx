import React, { useEffect, useState } from 'react'
import type { StorageAction, StorageInfo } from '../../../shared/storageSettings'
import CustomSelect from './CustomSelect'
import styles from './StorageSettings.module.css'
import app from '../App.module.css'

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

type Props = { busy: boolean; onExport: () => Promise<void>; onImport: () => Promise<void> }

export default function StorageSettings({ busy, onExport, onImport }: Props) {
  const [info, setInfo] = useState<StorageInfo>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: StorageAction) => {
    setWorking(true)
    setError('')
    try { setInfo(await window.electronAPI.storage.settings(action)) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setWorking(false) }
  }
  useEffect(() => { void run('status') }, [])
  const button = (label: string, action: StorageAction | (() => Promise<void>)) =>
    <button type="button" className={app.secondaryBtn} disabled={busy || working}
      onClick={() => void (typeof action === 'string' ? run(action) : action())}>{label}</button>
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
        <div><h3>自动备份</h3><p>在应用运行且空闲时备份，保留最近 7 份。</p>
          <p>{info.lastBackup ? '最近备份 ' + info.lastBackup : '当前目录暂无自动备份'}</p></div>
        <CustomSelect ariaLabel="自动备份频率" rootClassName={styles.select}
          disabled={working || busy} value={info.automatic ? 'enable' : 'disable'}
          options={[{ value: 'disable', label: '关闭' }, { value: 'enable', label: '每天' }]}
          onChange={value => run(value === 'enable' ? 'enable' : 'disable')} />
      </div>
      <div className={styles.row}>
        <div><h3>备份目录</h3><p>{info.backupDir}</p></div>
        <div className={styles.actions}>{button('打开备份目录', 'open-backup')}{button('更改备份位置', 'choose-backup')}</div>
      </div>
      <div className={styles.row}>
        <div><h3>导出与恢复</h3><p>备份包含对话和文件，不含连接密钥。请妥善保管未加密的备份。</p></div>
        <div className={styles.actions}>{button('导出备份', onExport)}{button('导入备份', onImport)}</div>
      </div>
    </>}
  </section>
}
