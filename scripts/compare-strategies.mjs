import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { cases } from '../evals/coding/cases.mjs'
import { runCase } from './lib/coding-eval.mjs'
import { createTsLoader } from './lib/load-typescript.mjs'
import { compareStrategies } from './lib/model-comparison.mjs'

const models = (process.env.SAGE_LOCAL_MODELS ?? '').split(',').map(s=>s.trim()).filter(Boolean)
if (models.length !== 2 || models[0] === models[1]) throw Error('Set SAGE_LOCAL_MODELS to two distinct installed Ollama models')
const route = createTsLoader()('src/main/runtime/localRoute.ts')
const report = { revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  mode:'local paired attempts / simulated sequential fallback', window:16384, models, samples:[[],[]], status:'not-started' }
const file = 'out/strategies-'+Date.now()+'.json'
fs.mkdirSync('out',{recursive:true})
try {
  for (const model of models) await route.verifyLocal(model,AbortSignal.timeout(8000))
  report.status='partial'
  for (const [index,task] of cases.filter(t=>t.group!=='fault').entries()) {
    for (const i of index%2 ? [1,0] : [0,1]) {
      const model=models[i]
      await route.verifyLocal(model,AbortSignal.timeout(8000))
      const {id,passed,failures,elapsedMs,reportedTokens,estimatedTokens,estimatedRounds,approvals} =
        await runCase(task,{model,baseUrl:route.localEndpoint(),localOnly:true},task.steps,report.window)
      report.samples[i].push({id,passed,failures,elapsedMs,reportedTokens,estimatedTokens,estimatedRounds,approvals})
    }
  }
  Object.assign(report,compareStrategies(...report.samples))
  report.status='complete'
} catch (error) {
  report.reason=error.cause?.code ?? error.message
  process.exitCode=1
}
fs.writeFileSync(file,JSON.stringify(report,null,2))
console.log(file,report.status,report.reason ?? '',report.comparisons ?? [])
