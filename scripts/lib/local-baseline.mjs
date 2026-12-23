import { cases } from '../../evals/coding/cases.mjs'
import { runCase } from './coding-eval.mjs'

export async function baseline(model, route, run = runCase) {
  const tasks = cases.filter(t => t.group !== 'fault')
  const report = { mode: 'ollama-native', model, window: 16384, status: 'not-started',
    skipped: tasks.map(t => t.id), groups: {}, samples: [] }
  for (const task of tasks) {
    try {
      await route.verifyLocal(model, AbortSignal.timeout(8000))
    } catch (error) {
      report.reason = error.cause?.code ?? error.message
      return report
    }
    const config = { model, baseUrl: route.localEndpoint(), localOnly: true }
    const { passed, elapsedMs, failures, modelCalls, toolCalls, error } = await run(task, config, task.steps, report.window)
    report.samples.push({ id: task.id, group: task.group, passed, elapsedMs, failures, modelCalls, toolCalls, error })
    report.skipped.shift()
    report.status = 'partial'
    const stats = report.groups[task.group] ??= { attempts: 0, passed: 0, elapsedMs: 0 }
    stats.attempts++
    if (passed) stats.passed++
    stats.elapsedMs += elapsedMs
    stats.successRate = stats.passed / stats.attempts
    if (failures.includes('setup')) {
      report.reason = 'Evaluation setup failed'
      return report
    }
  }
  report.status = 'complete'
  return report
}
