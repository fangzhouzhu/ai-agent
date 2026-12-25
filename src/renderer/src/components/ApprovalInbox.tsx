import React, { useEffect, useLayoutEffect, useState } from 'react'
import type { ChatToolApprovalRequestEvent as Request } from '../../../preload'
import { projectWriteConfirmation, useAppDialog } from './AppDialogProvider'
import { PrimaryButton, FormButton } from './FormField'
import styles from './ApprovalInbox.module.css'

function origin(item: Request) {
  const { source, conversationId } = item
  return [conversationId.startsWith('task:') ? '任务' : '会话', source?.title || conversationId,
    source?.project, source?.root].filter(Boolean).join(' · ')
}

function confirmation(item: Request) {
  const { toolName, input, policy, preview, source } = item
  const command = input && typeof input === 'object' && 'command' in input ? input.command : undefined
  const project = toolName === 'run_project_command'
  const write = project && preview && ['apply_patch','create_file','replace_text'].includes(String(command))
  const deleting = toolName === 'delete_file'
  const options = write ? projectWriteConfirmation(preview) : {
    title: deleting ? '确认删除文件' : '确认执行' + (policy?.displayName ?? toolName),
    message: deleting ? '即将把文件移入系统回收站，是否继续？' : project ? '请核对执行目录和命令内容。' : '请核对操作内容。',
    confirmText: deleting ? '删除' : project ? '运行命令' : '确定',
    tone: deleting ? 'danger' as const : 'default' as const,
    details: <pre className={styles.preview}>{preview || JSON.stringify(input, null, 2) || policy?.description}</pre>,
  }
  return { ...options, details: <>
    <div className={styles.source}>{origin(item)}
      <small>来源 ID {item.conversationId} · 执行 {source?.runId || item.requestId}</small>
    </div>
    {options.details}
  </> }
}

export function useApprovals(active: string | null) {
  const { confirm } = useAppDialog()
  const [requests, setRequests] = useState<Request[]>([])
  const [selected, select] = useState<string>()
  const [failed, setFailed] = useState<string[]>([])
  const current = requests.find(item => item.requestId === selected) ??
    requests.find(item => item.conversationId === active)

  function removeRequest(id: string) {
    setRequests(items => items.filter(item => item.requestId !== id))
    select(prev => prev === id ? undefined : prev)
    setFailed(ids => ids.filter(value => value !== id))
  }

  useEffect(() => {
    const remove = window.electronAPI.onToolApprovalRequest(item => setRequests(items =>
      items.some(existing => existing.requestId === item.requestId) ? items : [...items, item]))
    const cancel = window.electronAPI.onToolApprovalCancelled(removeRequest)
    void window.electronAPI.replayApprovals?.().catch(() => {})
    return () => { remove(); cancel() }
  }, [])

  const error = current && failed.includes(current.requestId)
  useLayoutEffect(() => {
    if (!current || error) return
    const controller = new AbortController()
    const { requestId } = current
    void confirm({ ...confirmation(current), signal: controller.signal }).then(async approved => {
      if (controller.signal.aborted) return
      try {
        const accepted = await window.electronAPI.respondToolApproval(requestId, approved, current.conversationId, current.source?.runId ?? requestId)
        if (accepted === false) throw new Error('审批请求已失效')
        removeRequest(requestId)
      } catch {
        select(prev => prev === requestId ? undefined : prev)
        setFailed(ids => [...ids, requestId])
      }
    })
    return () => controller.abort()
  }, [current, confirm, error])

  function review(id: string) {
    setFailed(ids => ids.filter(value => value !== id))
    select(id)
  }
  return { requests, failed, review }
}

export function ApprovalAction({ inbox, conversationId, waiting }: {
  inbox: ReturnType<typeof useApprovals>
  conversationId: string
  waiting?: boolean
}) {
  const request = inbox.requests.find(item => item.conversationId === conversationId)
  const [sync, setSync] = useState<'idle' | 'loading' | 'missing' | 'error'>('idle')
  async function refresh() {
    setSync('loading')
    try {
      const found = await window.electronAPI.replayApprovals(conversationId)
      setSync(found ? 'idle' : 'missing')
    } catch {
      setSync('error')
    }
  }
  if (!request) return waiting ? <div className={styles.action}>
    {sync === 'missing' && <span role="status">未找到有效请求，请检查任务状态。</span>}
    {sync === 'error' && <span role="alert">获取审批失败，请重试。</span>}
    <FormButton variant="outline" disabled={sync === 'loading'} onClick={() => void refresh()}>
      {sync === 'loading' ? '获取中…' : '重新获取审批'}
    </FormButton>
  </div> : null
  const failed = inbox.failed.includes(request.requestId)
  if (!failed && !conversationId.startsWith('task:')) return null
  return <div className={styles.action}>
    {failed && <span role="alert">审批提交失败</span>}
    <PrimaryButton icon="shield" aria-haspopup="dialog" onClick={() => inbox.review(request.requestId)}>
      {failed ? '重新核对' : '核对操作'}
    </PrimaryButton>
  </div>
}
