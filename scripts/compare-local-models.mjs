import fs from 'node:fs'
import { createTsLoader } from './lib/load-typescript.mjs'
import { cases } from '../evals/coding/cases.mjs'
import { runCase } from './lib/coding-eval.mjs'

const live = process.argv.includes('--live')
const models = live ? (process.env.SAGE_LOCAL_MODELS ?? '').split(',').map(s => s.trim()).filter(Boolean) : ['fixed-sse']
if (!models.length) throw new Error('Set SAGE_LOCAL_MODELS to comma-separated installed Ollama model names')
const route = createTsLoader()('src/main/runtime/localRoute.ts')
const tasks = cases.filter(t => t.group !== 'fault')
const report = { mode: live ? 'ollama-native' : 'offline replay', resources: 'Client CPU and RSS include harness. Optional resident bytes from Ollama /api/ps after each case.', groups: [] }
for (const model of models) {
  for (const window of [16384,32768]) {
    const results = []
    let rss = process.memoryUsage().rss
    const cpu = process.cpuUsage()
    for (const task of tasks) {
      if (live) await route.verifyLocal(model, AbortSignal.timeout(8000))
      const config = live ? { baseUrl: route.localEndpoint(), model, localOnly: true } : undefined
      const { id, elapsedMs, passed, failures, modelCalls } = await runCase(task, config, task.steps, window)
      rss = Math.max(rss, process.memoryUsage().rss)
      let resident
      if (live) {
        const response = await route.localFetch(route.localEndpoint() + '/api/ps', {signal:AbortSignal.timeout(3000)}).catch(() => null)
        const list = response?.ok ? await response.json() : undefined
        const info = list?.models?.find(entry => [model, model + ':latest'].includes(entry.name))
        if (info) resident = { bytes: info.size, vramBytes: info.size_vram }
      }
      results.push({ id, elapsedMs, passed, failures, modelCalls, resident })
    }
    const { user, system } = process.cpuUsage(cpu)
    const stats = { model, window, count: results.length, passed: results.filter(r => r.passed).length,
      meanMs: Math.round(results.reduce((n,r) => n + r.elapsedMs, 0) / results.length),
      maxSampleMiB: Math.round(rss / 2 ** 20), cpuMs: Math.round((user + system) / 1000) }
    console.log(stats)
    report.groups.push({ ...stats, results })
    if (!live && stats.passed < stats.count) process.exitCode = 1
  }
}
fs.mkdirSync('out', { recursive: true })
fs.writeFileSync('out/local-' + (live ? 'models' : 'replay') + '.json', JSON.stringify(report, null, 2))
