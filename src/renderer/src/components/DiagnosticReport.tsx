import React, { useState } from 'react'
import type { DiagnosticLogInfo } from '../../../preload'
import AppIcon from './AppIcon'
import { FormButton, PrimaryButton } from './FormField'
import styles from './Diagnostics.module.css'

type Props = DiagnosticLogInfo & { conversationId: string | null; loading?: boolean; failed?: boolean }

export default function DiagnosticReport({ build, conversationId, currentFile, directory, loading, failed }: Props) {
  const [folderError, setFolderError] = useState('')
  const openFolder = async () => {
    try {
      const result = await window.electronAPI.diagnostics.openLogDirectory()
      setFolderError(result.ok ? '' : result.message || '打开日志目录失败')
    } catch { setFolderError('无法打开日志目录，请确认目录存在后重试。') }
  }
  const [reportState, setReportState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const exportReport = async () => {
    setReportState('saving')
    try {
      const saved = await window.electronAPI.diagnostics.exportReport(conversationId)
      setReportState(saved ? 'saved' : 'idle')
    } catch { setReportState('error') }
  }

  return <section className={styles.report} aria-label="日志与诊断">
    <div className={styles.toolbar}>
      <h2>日志与诊断</h2>
      <div className={styles.actions}>
        <FormButton variant="outline" onClick={openFolder}>
          <AppIcon name="folder" size={16} />打开日志目录
        </FormButton>
        <PrimaryButton icon="download" disabled={reportState === 'saving'} onClick={exportReport}>
          {reportState === 'saving' ? '正在导出…' : reportState === 'error' ? '重试导出诊断报告' : '导出脱敏诊断报告'}
        </PrimaryButton>
      </div>
    </div>
    {loading && !currentFile ? <span role="status">正在读取日志信息…</span> : !failed && (
      <div className={styles.logInfo}>
        <div className={styles.file}>
          <AppIcon name="document" size={16} />
          <strong title={currentFile}>{currentFile?.split(/[\\/]/).pop() || '尚未生成日志文件'}</strong>
          {directory && <span>{directory}</span>}
        </div>
        {build && <div className={styles.build}>
          <span>Sage {build.version}</span><code>{build.commit}</code>
          <span>{build.builtAt ? new Date(build.builtAt).toLocaleString('zh-CN') : '构建时间未知'}</span>
          <span>{build.os}</span>
        </div>}
      </div>
    )}
    <div className={styles.privacy}>
      <AppIcon name="shield" size={15} />
      <span>{conversationId
        ? '报告包含本次启动后最近 100 次请求中属于当前会话的记录，以及模型和调度统计。'
        : '未选择会话，仅导出版本、模型和调度统计。'}不包含消息正文、工具参数或密钥。</span>
    </div>
    {folderError && <div role="alert">{folderError}</div>}
    {reportState === 'error' && <div role="alert">导出失败，请选择新的文件名并确认目录可写。</div>}
    {reportState === 'saved' && <div role="status">已导出脱敏诊断报告。</div>}
  </section>
}
