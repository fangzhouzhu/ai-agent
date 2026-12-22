import type { Message } from './types/conversation'
import { stripProjectToolMarkup } from '../../shared/projectToolMarkup'

export function replyDuration(message: Message) {
  const attempt = message.task?.attempts?.at(-1)
  const taskMs = attempt?.endedAt != null ? attempt.endedAt - attempt.startedAt : undefined
  return [message.durationMs, taskMs, message.modelInfo?.diagnostics?.totalMs]
    .find((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0)
}

export function elapsedLabel(ms: number) {
  const seconds = Math.floor(ms / 1000)
  if (seconds >= 60) return Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒'
  return seconds ? seconds + ' 秒' : '不到 1 秒'
}

export function readResultContent(result: string): string {
  // File tools use both Chinese and ASCII punctuation. Only unwrap the outer
  // success envelope; preserve source indentation and any inner code fences.
  const match = result.match(/^(?:文件读取成功\s*[（(]\d+\s*行[）)]|JSON 读取成功|CSV 读取成功)[：:]\s*```[^\r\n]*\r?\n([\s\S]*?)\r?\n```\s*$/)
  return match ? match[1] : result
}

export function toolRunState(result: string | undefined, streaming: boolean) {
  if (result === undefined) return streaming ? 'pending' : 'missing'
  const firstLine = result.trim().split('\n')[0]
  if (/^(已取消|用户取消|cancelled\b|canceled\b)/i.test(firstLine)) return 'cancelled'
  if (/^(错误|拒绝|未授权|不允许|禁止|工具参数无效|error\b|failed\b)|^[^:：]{0,32}失败[:：]/i.test(firstLine)) return 'failed'
  return 'returned'
}

export function toolTarget(input: unknown): string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ''
  const args = input as Record<string, unknown>
  const target = args.filePath ?? args.destinationPath ?? args.dirPath ?? args.url ?? args.expression
  const value = typeof target === 'string' ? target : ''
  const keyword = typeof args.keyword === 'string' ? args.keyword : ''
  return keyword ? `${keyword}${value ? ` · ${value}` : ''}` : value
}

// Results may arrive without an earlier tool returning (abort/error). Pair by
// tool name and occurrence so another tool's output never appears under a call.
export function pairToolRuns(calls: NonNullable<Message['toolCalls']>, results: NonNullable<Message['toolResults']>) {
  const pending = new Map<string, string[]>()
  for (const result of results) {
    const queue = pending.get(result.toolName) ?? []
    queue.push(result.result)
    pending.set(result.toolName, queue)
  }
  return calls.map(call => ({ ...call, result: pending.get(call.toolName)?.shift() }))
}

export function cleanScene(scene: string): string {
  return scene.split(/\s*[·｜|]\s*/)[0].trim()
}

export function timelineSummary(message?: Message) {
  if (!message) return '等待回复…'
  const text = message.role === 'assistant'
    ? stripProjectToolMarkup(message.content).replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
    : message.content
  return text.trim().slice(0, 400)
    .replace(/^#{1,6}\s+/gm, '').replace(/\*\*|`/g, '').trim()
    || message.documentAttachments?.[0]?.name
    || (message.attachments?.length ? `图片 × ${message.attachments.length}` : '')
    || (message.isStopped ? '已停止' : message.isStreaming ? '正在回复…' : '（无内容）')
}
