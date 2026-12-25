import type { ConversationModel } from './conversationModel'

export type Frequency = 'hourly' | 'daily' | 'weekly'
export type Plan = { modelSelection?: ConversationModel; name: string; prompt: string; frequency: Frequency; time: string; weekday: number }
export type Schedule = Plan & {
  id: string; enabled: boolean; next: number; lastTask?: string; issue?: string
  lastSlot?: number; checkedAt?: number
}
export type ScheduleChange =
  | { action: 'save'; plan: Plan; id?: string }
  | { action: 'toggle' | 'delete' | 'run'; id: string }

export function nextOccurrence(plan: Pick<Plan, "time" | "frequency" | "weekday">, after: number): number {
  const [hour, minute] = plan.time.split(':').map(Number)
  const date = new Date(after)
  date.setMinutes(minute, 0, 0)
  if (plan.frequency === 'hourly') {
    if (+date <= after) date.setHours(date.getHours() + 1)
    return +date
  }
  date.setHours(hour)
  if (plan.frequency === 'weekly') date.setDate(date.getDate() + (plan.weekday - date.getDay() + 7) % 7)
  if (+date <= after) date.setDate(date.getDate() + (plan.frequency === 'weekly' ? 7 : 1))
  return +date
}

export type OutputPreview = { format: 'text' | 'image' | 'diff'; content: string }
export type Output = {
  kind: 'task' | 'project' | 'image' | 'file'
  title: string; source: string; updated: number; path?: string; taskId?: string
  conversationId?: string; messageId?: string; changeId?: string; attachmentId?: string
}
