import fs from 'node:fs'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { baseline } from './lib/local-baseline.mjs'
import { createTsLoader } from './lib/load-typescript.mjs'

const model = process.env.SAGE_EVAL_MODEL?.trim()
if (!model) throw new Error('Set SAGE_EVAL_MODEL to an installed Ollama model with tool support')
const route = createTsLoader()('src/main/runtime/localRoute.ts')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const report = await baseline(model, route)
const file = 'out/baseline-' + Date.now() + '.json'
fs.mkdirSync('out', { recursive: true })
fs.writeFileSync(file, JSON.stringify({ revision, platform: [os.platform(), os.release(), os.arch(), process.version], ...report }, null, 2))
console.log(file, report.status, report.reason ?? '', report.groups)
if (report.status !== 'complete' || report.samples.some(s => !s.passed)) process.exitCode = 1
