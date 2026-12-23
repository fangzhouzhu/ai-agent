import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {parseArgs} from 'node:util'
import {engineering,fixtureHash} from '../evals/coding/engineering.mjs'
import {runCase} from './lib/coding-eval.mjs'
import {engineeringMetrics} from './lib/engineering-metrics.mjs'
import {createTsLoader} from './lib/load-typescript.mjs'

const {values}=parseArgs({options:{live:{type:'boolean'},group:{type:'string'}}})
const model=values.live ? process.env.SAGE_EVAL_MODEL : 'fixed-sse'
if (!model) throw Error('Set SAGE_EVAL_MODEL to an installed local Ollama model')
const tasks=engineering.filter(t=>!values.group || t.group===values.group)
if(!tasks.length) throw Error('Unknown group')
const route=createTsLoader()('src/main/runtime/localRoute.ts')
const report={revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
  fixtureHash,model,window:32768,platform:[process.platform,process.arch,process.version],
  mode:values.live?'ollama-native':'fixed-sse',status:'not-started',
  skipped:tasks.map(t=>t.id),samples:[]}
fs.mkdirSync('out',{recursive:true})
const file='out/engineering-'+Date.now()+'.json'
const save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2))
console.log(file)
try{
  for(const task of tasks){
    if(values.live && ['permission','recovery'].includes(task.group))continue
    if(values.live)await route.verifyLocal(model,AbortSignal.timeout(8000))
    const settings=values.live?{model,localOnly:true,baseUrl:route.localEndpoint()}:undefined
    const result=await runCase(task,settings,task.steps,32768)
    const {id,group,passed,failures,claimedCompletion,elapsedMs,modelCalls,approvals,tools,diff}=result
    const write=tools.findIndex(t=>t.action==='replace_text' && t.status==='completed')
    const failedAfterWrite=write>=0 && tools.slice(write+1).some(t=>t.action==='test' && t.status==='failed')
    const outsideChange=diff.some(d=>!d.external && !Object.hasOwn(task.patch,d.file))
    report.samples.push({id,group,passed,failures,claimedCompletion,elapsedMs,modelCalls,approvals,failedAfterWrite,outsideChange})
    report.skipped=report.skipped.filter(key=>key!==id)
    report.status='partial'
    if(!passed){console.error(id,failures,result.error??'');process.exitCode=1}
    if(report.samples.length%10===0){save();console.log(report.samples.length,id)}
  }
  report.status=report.samples.length?'complete':'not-started'
}catch(error){
  report.reason=error.cause?.code??error.message
  process.exitCode=1
}
report.summary=engineeringMetrics(report.samples)
report.groups=Object.fromEntries([...new Set(report.samples.map(t=>t.group))].map(group=>
  [group,engineeringMetrics(report.samples.filter(t=>t.group===group))]))
save()
console.log(report.status,report.reason??'',report.summary)
