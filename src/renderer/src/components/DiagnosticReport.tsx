import React, { useState } from 'react'
import type { DiagnosticLogInfo } from '../../../preload'
import styles from '../App.module.css'

export default function DiagnosticReport({ build, conversationId, children }: {
  build: DiagnosticLogInfo['build']; conversationId: string | null; children?: React.ReactNode
}) {
  const [reportState, setReportState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const exportReport = async () => {
    setReportState('saving')
    try {
      const saved = await window.electronAPI.diagnostics.exportReport(conversationId)
      setReportState(saved ? 'saved' : 'idle')
    } catch { setReportState('error') }
  }

  return <>
    {build && <div className={styles.traceMeta}>
      <span>Sage {build.version} · {build.commit} · {build.builtAt
        ? new Date(build.builtAt).toLocaleString('zh-CN') : '构建时间未知'} · {build.os}</span>
    </div>}
    <div className={styles.traceMeta}>{conversationId
      ? '导出当前会话在本次启动最近 100 次请求中的记录，以及模型和调度统计。'
      : '未选择会话，仅导出版本、模型和调度统计。'}不包含消息正文、工具参数或密钥。</div>
    {reportState === 'error' && <div role="alert">导出失败，请选择新的文件名并确认目录可写。</div>}
    {reportState === 'saved' && <div role="status">已导出脱敏诊断报告。</div>}
    <div className={styles.diagnosticsActions}>
      <button type="button" className={styles.secondaryBtn} disabled={reportState === 'saving'}
        onClick={() => void exportReport()}>
        {reportState === 'saving' ? '正在导出…' : reportState === 'error' ? '重试导出诊断报告' : '导出脱敏诊断报告'}
      </button>
      {children}
    </div>
  </>
}
