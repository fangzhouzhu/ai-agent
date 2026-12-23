import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChatToolApprovalRequestEvent as Request } from '../../../preload'
import { projectWriteConfirmation, showModalWithFocusReturn, useAppDialog } from './AppDialogProvider'
import { FormButton } from './FormField'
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
  const [error, setError] = useState('')
  const current = requests.find(item => item.requestId === selected && (item.conversationId === active || item.conversationId.startsWith('task:'))) ??
    requests.find(item => item.conversationId === active)
  useEffect(() => {
    const remove = window.electronAPI.onToolApprovalRequest(item => setRequests(items => [...items, item]))
    const cancel = window.electronAPI.onToolApprovalCancelled(id => {
      setRequests(items => items.filter(item => item.requestId !== id))
      select(prev => prev === id ? undefined : prev)
      setError('')
    })
    return () => { remove(); cancel() }
  }, [])
  useLayoutEffect(() => {
    if (!current || error) return
    const controller = new AbortController()
    const { requestId } = current
    void confirm({ ...confirmation(current), signal: controller.signal }).then(async approved => {
      if (controller.signal.aborted) return
      try {
        await window.electronAPI.respondToolApproval(requestId, approved, current.conversationId, current.source?.runId ?? requestId)
        setRequests(items => items.filter(item => item.requestId !== requestId))
      } catch {
        if (!controller.signal.aborted) setError('审批提交失败，请重新选择待审批项。')
      }
    })
    return () => controller.abort()
  }, [current, confirm, error])
  return { requests, error, select: (id: string) => { setError(''); select(id) } }
}

export function ApprovalInbox({ inbox, onSelect }: {
  inbox: ReturnType<typeof useApprovals>
  onSelect: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    if (open && dialog.current) return showModalWithFocusReturn(dialog.current)
  }, [open])
  useEffect(() => { if (!inbox.requests.length) setOpen(false) }, [inbox.requests.length])
  if (!inbox.requests.length) return null
  return <>
    <button className={styles.trigger} aria-live="polite" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      待审批 {inbox.requests.length}{inbox.error && ' · 提交失败'}
    </button>
    {open && <dialog ref={dialog} className={styles.inbox} aria-label="待审批操作"
      onCancel={event => { event.preventDefault(); setOpen(false) }}>
      <header><strong>待审批操作</strong><FormButton onClick={() => setOpen(false)}>关闭</FormButton></header>
      {inbox.error && <div role="alert">{inbox.error}</div>}
      {inbox.requests.map(item => <section key={item.requestId}>
        <div>{origin(item)}<small>{item.policy?.displayName ?? item.toolName}</small></div>
        <FormButton onClick={() => {
          setOpen(false)
          if (!item.conversationId.startsWith('task:')) onSelect(item.conversationId)
          inbox.select(item.requestId)
        }}>{item.conversationId.startsWith('task:') ? '核对任务' : '前往会话'}</FormButton>
      </section>)}
    </dialog>}
  </>
}
