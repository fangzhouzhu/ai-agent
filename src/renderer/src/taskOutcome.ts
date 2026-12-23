import type { Task } from '../../preload'

export function taskOutcome(task: Task) {
  if (task.status === 'completed' && task.evidenceIssues?.length) return '部分完成'
  if (task.status === 'failed' && task.verification?.passed === false) return '验收失败'
  return undefined
}
