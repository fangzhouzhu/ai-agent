import { taskModelReference } from '../../shared/conversationModel'
import { dispatchCoding } from './codingSchedules'
import { app } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { nextOccurrence, type Plan, type Schedule, type ScheduleChange } from '../../shared/automation'
import { atomicWriteJsonSync, readActiveConfig } from './persistence'
import { isShutdownPending } from './shutdown'
import { isRestorePending } from '../storage'
import { createAndRunTask, hasScheduleInProgress } from '../taskRunner'
import { writeAppLog } from './logger'

// Do not import armed schedules when restoring a backup on another machine.
const file = () => join(app.getPath('userData'), 'sage-schedules.json')
export const listSchedules = () => readActiveConfig<Schedule[]>(file(), [])
let reschedule: ((items: Schedule[]) => void) | undefined
let notify: (() => void) | undefined
const save = (items: Schedule[], publish = true) => {
  atomicWriteJsonSync(file(), JSON.stringify(items))
  reschedule?.(items)
  if (publish) {
    try { notify?.() } catch (error) { writeAppLog('warn', 'schedules', '计划通知失败', String(error)) }
  }
}
const unavailable = () => isShutdownPending() || isRestorePending()

export function validatePlan(plan: Plan): Plan {
  if (typeof plan?.name !== 'string' || !plan.name.trim() || plan.name.length > 80 ||
      typeof plan.prompt !== 'string' || !plan.prompt.trim() || plan.prompt.length > 12000 ||
      !['hourly','daily','weekly'].includes(plan.frequency) ||
      typeof plan.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time) ||
      !Number.isInteger(plan.weekday) || plan.weekday < 0 || plan.weekday > 6) throw new Error('请检查计划名称、内容和时间。')
  return { modelSelection: taskModelReference(plan.modelSelection), name: plan.name.trim(), prompt: plan.prompt.trim(), frequency: plan.frequency, time: plan.time, weekday: plan.weekday }
}

function start(item: Schedule) {
  if (hasScheduleInProgress(item.id)) throw new Error('上一次任务尚未结束，请先在任务中心处理。')
  item.lastTask = createAndRunTask(item.prompt, null, item.id, 'task', item.modelSelection)
  delete item.issue
}

export function updateSchedule(change: ScheduleChange, now = Date.now()) {
  if (unavailable()) throw new Error('应用正在退出或等待重启。')
  let items = listSchedules()
  const item = items.find(s => s.id === change.id)
  if (change.action === 'save') {
    const plan = validatePlan(change.plan)
    if (change.id && !item) throw new Error('计划不存在。')
    if (item) Object.assign(item, plan, { next: nextOccurrence(plan, now), issue: undefined })
    else items.unshift({ ...plan, id: randomUUID(), enabled: true, next: nextOccurrence(plan, now) })
  } else {
    if (!item) throw new Error('计划不存在。')
    if (change.action === 'delete') items = items.filter(s => s !== item)
    else if (change.action === 'toggle') {
      item.enabled = !item.enabled
      item.next = nextOccurrence(item, now)
      delete item.issue
    } else if (change.action === 'run') start(item)
    else throw new Error('计划操作无效。')
  }
  save(items)
  return items
}

export function dispatchDue(now = Date.now()) {
  if (unavailable()) return
  const items = listSchedules()
  for (const item of items) {
    if (!item.enabled || !Number.isFinite(item.next) || item.next > now) continue
    const missed = now - item.next > 90000
    item.lastSlot = item.next
    item.checkedAt = now
    item.next = nextOccurrence(validatePlan(item), now)
    // Claim the slot before dispatch. A restart must not replay side effects.
    item.issue = missed ? '超过计划时间 90 秒，已跳过本次执行。请检查客户端是否离线或休眠。' : '上一次调度中断，请核对任务记录。'
    save(items, missed)
    if (missed) continue
    try { start(item) } catch (e) { item.issue = '本次未启动。' + (e as Error).message }
    save(items)
  }
}

// Wake at the next deadline, with a bounded fallback for clock changes and sleep.
export function scheduleDelay(items: Schedule[], now: number) {
  return items.reduce((delay, item) => item.enabled && Number.isFinite(item.next)
    ? Math.min(delay, Math.max(1, item.next - now)) : delay, 20000)
}

export function startSchedules(onChange?: () => void) {
  notify = onChange
  if (reschedule) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = (items: Schedule[]) => {
    clearTimeout(timer)
    timer = setTimeout(tick, scheduleDelay(items, Date.now()))
    timer.unref()
  }
  const tick = () => {
    try {
      dispatchDue()
      arm(unavailable() ? [] : listSchedules())
    } catch (e) {
      arm([])
      writeAppLog('error', 'schedules', '自动化调度失败', String(e))
    }
  }
  reschedule = arm
  tick()
  const coding = () => void dispatchCoding().catch(error => writeAppLog('error', 'coding-schedule', '编码调度失败', String(error)))
  coding()
  setInterval(coding, 20000).unref()
}
