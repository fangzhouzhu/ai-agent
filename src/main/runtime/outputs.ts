import { promises as fs } from 'node:fs'
import pdfParse from 'pdf-parse'
import { assertWorkspaceAccess } from './workspaces'
import { basename, extname } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import type { Output, OutputPreview } from '../../shared/automation'
import { listConversations, loadConversation } from '../storage'
import { getTask, listTasks } from '../taskRunner'
import { getCodeChanges, readCodeDiff } from './codeChanges'
import { artifactPathFromToolResult } from './artifactValidation'

// Resolve the source again on demand. Never accept an arbitrary preview path from IPC.
export async function previewOutput(item: Output): Promise<OutputPreview> {
  const task = item.taskId ? getTask(item.taskId) : undefined
  const message = item.conversationId && /^[a-zA-Z0-9_-]+$/.test(item.conversationId)
    && listConversations().some(c => c.id === item.conversationId)
    ? loadConversation(item.conversationId).find(m => m.role === 'assistant' && m.id === item.messageId) : undefined
  if (item.kind === 'task' && task?.result) return { format: 'text', content: task.result }
  if (item.kind === 'image') {
    const attachment = message?.attachments?.find(a => a.id === item.attachmentId && a.source === 'generated')
    if (attachment && /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(attachment.dataUrl)) return { format: 'image', content: attachment.dataUrl }
    throw new Error('本机没有可预览的图片，请定位到原对话。')
  }
  if (item.kind === 'project' && item.changeId && message?.fileChanges?.some(change => change.id === item.changeId)) {
    const { lines } = readCodeDiff(item.changeId)
    return { format: 'diff', content: lines.filter(line => line.kind !== 'context').map(line =>
      (line.kind === 'added' ? '+ ' + line.newLine : '- ' + line.oldLine) + '  ' + line.text).join('\n').slice(0, 100000) }
  }
  const path = item.path
  if (!path || !(task?.outputFiles?.includes(path) || message?.toolResults?.some(tool => artifactPathFromToolResult(tool.toolName, tool.result) === path)))
    throw new Error('没有找到此成果的来源记录。')
  const target = assertWorkspaceAccess(path)
  const extension = extname(target).toLowerCase()
  const stat = await fs.stat(target)
  if (!stat.isFile() || stat.size > 10 * 1024 * 1024) throw new Error('预览仅支持不超过 10 MiB 的文件。')
  if (extension === '.pdf') {
    const result = await pdfParse(new Uint8Array(await fs.readFile(target)))
    return { format: 'text', content: result.text.trim().slice(0, 100000) || '没有提取到 PDF 正文。' }
  }
  if (!/^[.](?:txt|md|csv|json|xml|html?|css|js|ts|py|log)$/i.test(extension)) throw new Error('此格式请打开目录查看。')
  return { format: 'text', content: (await fs.readFile(target, 'utf8')).slice(0, 100000) }
}

export async function listOutputs(): Promise<Output[]> {
  const outputs: Output[] = []
  for (const task of listTasks()) {
    const source = { taskId: task.id, updated: task.updatedAt, source: task.title }
    if (task.result && task.status === 'completed') outputs.push({ ...source, kind: 'task', title: task.title })
    for (const path of task.outputFiles ?? []) outputs.push({ ...source, kind: 'file', path, title: basename(path) })
  }
  for (const meta of listConversations()) {
    await setImmediate()
    if (!/^[a-zA-Z0-9_-]+$/.test(meta.id)) continue
    const messages = loadConversation(meta.id)
    for (const message of messages.slice().reverse()) {
      if (message.role !== 'assistant') continue
      const source = { conversationId: meta.id, messageId: message.id, source: meta.title, updated: meta.updatedAt }
      const paths = new Set<string>()
      for (const entry of message.fileChanges ?? []) {
        paths.add(entry.filePath)
        try {
          const [change] = getCodeChanges([entry.id])
          if (!change.reverted) outputs.push({ ...source, kind: 'project', title: change.relativePath, path: change.filePath, changeId: change.id })
        } catch { /* Skip inaccessible or removed snapshots. */ }
      }
      for (const image of message.attachments ?? []) {
        if (image.source === 'generated') outputs.push({ ...source, kind: 'image', title: image.name, path: image.filePath, attachmentId: image.id })
      }
      for (const tool of message.toolResults ?? []) {
        const path = artifactPathFromToolResult(tool.toolName, tool.result)
        if (!path || paths.has(path)) continue
        paths.add(path)
        outputs.push({ ...source, kind: 'file', path, title: basename(path) })
      }
    }
  }
  return outputs.sort((a,b) => b.updated - a.updated)
}
