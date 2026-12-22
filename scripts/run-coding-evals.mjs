import fs from 'node:fs'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { cases, check } from '../evals/coding/cases.mjs'
import { runCase } from './lib/coding-eval.mjs'

const { values } = parseArgs({ options: {
  live: { type: 'boolean' }, repeat: { type: 'string', default: '1' },
  output: { type: 'string', default: 'out/coding-evals.json' },
} })
const repeat = Number(values.repeat)
if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error('Expected --repeat <positive integer>')
const model = process.env.SAGE_EVAL_MODEL
const baseUrl = process.env.SAGE_EVAL_URL || 'http://127.0.0.1:11434/v1'
if (values.live && !model) throw new Error('Set SAGE_EVAL_MODEL before using --live')
const live = values.live && { model, baseUrl, apiKey: process.env.SAGE_EVAL_KEY || 'ollama' }
const report = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  platform: [os.platform(), os.release(), os.arch(), process.version],
  repeat, check, groups: [],
}
for (const config of live ? [null, live] : [null]) {
  const group = { mode: config ? 'live' : 'replay', model: config?.model ?? 'fixed-sse',
    endpoint: config ? new URL(config.baseUrl).origin : undefined, passed: 0, failed: 0, skipped: [], samples: [] }
  if (config) group.skipped = cases.filter(t => t.group === 'fault').map(t => t.id)
  for (let attempt = 1; attempt <= repeat; attempt++) {
    for (const task of cases) {
      if (group.skipped.includes(task.id)) continue
      const sample = await runCase(task, config)
      group.samples.push({ attempt, ...sample })
      if (sample.passed) group.passed++
      else {
        process.exitCode = 1
        group.failed++
        console.error(group.mode, task.id, sample.failures, sample.error ?? '')
      }
    }
  }
  report.groups.push(group)
  console.log(group.mode, group.model, 'passed', group.passed, 'failed', group.failed)
}
if (!live) report.groups.push({ mode: 'live', reason: 'not requested', skipped: cases.map(t => t.id), samples: [] })
fs.mkdirSync('out', { recursive: true })
fs.writeFileSync(values.output, JSON.stringify(report, null, 2) + '\n')
console.log('Report:', values.output)
