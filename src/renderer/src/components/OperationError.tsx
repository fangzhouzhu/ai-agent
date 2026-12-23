import React from 'react'
import { FormButton } from './FormField'
import styles from './OperationError.module.css'

export function errorSummary(detail: string) {
  const text = detail.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^(?:Type)?Error:\s*/, '')
  if (/ECONNREFUSED/i.test(text)) return '服务拒绝连接，请确认服务已启动并核对端口。'
  if (/bad port/i.test(text)) return '此端口受限，请更换服务端口。'
  if (/fetch failed|failed to fetch/i.test(text)) return '连接失败，请检查服务地址和运行状态。'
  if (/ENOENT|no such file/i.test(text)) return '找不到文件，可能已移动或删除。请刷新后重试。'
  if (/EACCES|EPERM/i.test(text)) return '没有访问权限，请检查文件和工作区权限。'
  if (/二进制文件|不支持预览/.test(text)) return '暂不支持此文件的内置预览，可在资源管理器中查看。'
  return text && !/Error invoking remote method/.test(text) ? text : '操作未完成，请查看详情。'
}

export default function OperationError({ error, retry }: { error: string; retry?: () => void }) {
  const summary = errorSummary(error)
  return <div className={styles.notice} role="alert">
    <span>{summary}</span>
    {retry && <FormButton type="button" onClick={retry}>重试</FormButton>}
    {summary !== error && <details><summary>技术详情</summary><pre>{error}</pre></details>}
  </div>
}
