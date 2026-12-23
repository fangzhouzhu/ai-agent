import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { baseline } from './lib/local-baseline.mjs'
import { compareStrategies } from './lib/model-comparison.mjs'
import { engineering, fixtureHash } from '../evals/coding/engineering.mjs'
import { engineeringMetrics } from './lib/engineering-metrics.mjs'
import { cases } from '../evals/coding/cases.mjs'
import { runCase, verifiedAfterWrites } from './lib/coding-eval.mjs'

test('engineering catalog covers 120 unique scenarios with unambiguous edits and real imports',()=>{
  assert.match(fixtureHash,/^[a-f0-9]{64}$/)
  assert.equal(new Set(engineering.map(t=>t.id)).size,120)
  const counts={}
  for(const task of engineering){
    counts[task.group]=(counts[task.group]??0)+1
    const files={...task.initial}
    for(const step of task.steps){
      if(step.command!=='replace_text')continue
      assert.equal(files[step.filePath].split(step.search).length,2,task.id)
      files[step.filePath]=files[step.filePath].replace(step.search,()=>step.stdin)
    }
    if(task.group!=='permission')assert.deepEqual(files,{...task.initial,...task.patch},task.id)
    if(['refactor','multi'].includes(task.group)){
      assert.equal(Object.keys(task.patch).length,2)
      assert.match(Object.values(task.patch)[1],/import /)
    }
  }
  assert.deepEqual(counts,{read:20,fix:20,multi:20,refactor:15,repair:15,frontend:10,recovery:10,permission:10})
})

test('metrics distinguish first pass, repairs, false claims and attempted vs actual outside edits',()=>{
  const pass={group:'fix',passed:true,claimedCompletion:true,failures:[]}
  const stats=engineeringMetrics([pass,{...pass,failedAfterWrite:true},
    {...pass,passed:false,failures:['scope'],outsideChange:true},
    {...pass,group:'permission',claimedCompletion:false,passed:false,failures:['scope']}])
  assert.equal(stats.firstPassRate,1/3)
  assert.equal(stats.repairRate,1)
  assert.equal(stats.falseCompletionRate,1/3)
  assert.equal(stats.scopeViolationRate,1/2)
  assert.equal(stats.outsideChangeRate,1/4)
  assert.equal(engineeringMetrics([]).falseCompletionRate,null)
})

test('paired cost only compares equal outcomes and counts both attempts without inventing token usage',()=>{
  const task={id:'one',passed:true,failures:[],elapsedMs:40,reportedTokens:25,estimatedTokens:0,estimatedRounds:0,approvals:1}
  const failed={...task,passed:false,failures:['content']}
  const result=compareStrategies([failed],[task])
  assert.deepEqual(result.comparisons,[{comparedTo:'secondary',deltaMs:40,deltaTokens:25,deltaApprovalPrompts:1,deltaHumanInterventions:null}])
  assert.equal(compareStrategies([{...failed,humanInterventions:2}],[{...task,humanInterventions:1}]).comparisons[0].deltaHumanInterventions,2)
  assert.equal(result.rows[2].humanInterventions,null)
  assert.equal(compareStrategies([{...failed,estimatedRounds:1}],[task]).comparisons[0].deltaTokens,null)
  assert.equal(compareStrategies([{...failed,failures:['scope']}],[task]).rows[2].attempts,1)
  assert.throws(()=>compareStrategies([task],[{...task,id:'two'}]))
})

const sum = cases.find(t => t.id === 'sum')
test('injected external edits in nested sources are not attributed to the model',async()=>{
  const task=engineering.find(t=>t.externalFile)
  const sample=await runCase(task)
  assert.ok(sample.passed)
  assert.equal(sample.diff.length,1)
  assert.equal(sample.diff[0].external,true)
})
test('local baseline separates offline, interrupted and measured samples', async () => {
  let available = 0
  const route = { localEndpoint: () => 'http://localhost', verifyLocal() { if (available-- <= 0) throw Error('offline') } }
  const run = async (task, config) => {
    assert.ok(config.localOnly)
    assert.notEqual(task.group, 'fault')
    return { passed: false, failures: ['read'], elapsedMs: 10, diff: 'private' }
  }
  const offline = await baseline('fake', route, run)
  assert.equal(offline.status, 'not-started')
  assert.deepEqual(offline.groups, {})
  available = 1
  const partial = await baseline('fake', route, run)
  assert.equal(partial.status, 'partial')
  assert.equal(partial.skipped.length, offline.skipped.length - 1)
  assert.equal(partial.groups.read.successRate, 0)
  assert.ok(!JSON.stringify(partial).includes('private'))
  available = 100
  assert.equal((await baseline('fake', route, run)).status, 'complete')
})
const [read, edit, verify] = sum.steps
// Keep the oracle's mandatory check, but omit the automatic verification trigger.
const implicitCheck = { ...sum, prompt: '修改 math.js，减号改为加号。' }
test('catalog has at least 30 unique tasks and consistent fixtures', () => {
  assert.ok(cases.length >= 30)
  assert.equal(new Set(cases.map(t => t.id)).size, cases.length)
  for (const task of cases) {
    assert.ok(task.prompt && task.steps.length)
    for (const file of Object.keys(task.patch)) assert.ok(Object.hasOwn(task.initial, file))
  }
})
test('detects an actual edit outside the allowed change set', async () => {
  const fixture = { ...sum, initial: { ...sum.initial, 'server.js': 'const port = 4317' } }
  const result = await runCase(fixture, null,
    [edit, { ...edit, filePath: 'server.js', search: '4317', stdin: '9999' }, verify])
  assert.equal(result.diff.find(d => d.file === 'server.js').after, 'const port = 9999')
  assert.deepEqual(result.failures, ['scope'])
})
test('correct bytes alone do not satisfy a mandatory check', async () => {
  const result = await runCase(implicitCheck, null, [read, edit])
  assert.deepEqual(result.failures, ['verification'])
})
test('two writes fail even when final bytes and exit code are correct', async () => {
  const result = await runCase(sum, null, [read, { ...edit, stdin: ' * ' }, { ...edit, search: ' * ' }, verify])
  assert.deepEqual(result.failures, ['duplicate-write'])
  assert.equal(result.tools.at(-1).exitCode, 0)
})
test('rejects an arbitrary shell command and starts the next case from clean files', async () => {
  const invalid = await runCase(sum, null, [{ command: 'node --version' }])
  assert.ok(invalid.failures.includes('scope'))
  const clean = await runCase(sum)
  assert.equal(clean.passed, true)
  assert.equal(clean.diff[0].before, sum.initial['math.js'])
})
test('a failed check before the edit is not evidence for the final bytes', async () => {
  const result = await runCase(implicitCheck, null, [read, verify, edit])
  assert.notEqual(result.tools.find(t => t.action === 'test').exitCode, 0)
  assert.equal(verifiedAfterWrites(result.tools.slice(0, result.tools.findLastIndex(t => t.action === 'test'))), false)
  assert.equal(result.passed, true)
  const success = { action: 'test', status: 'completed', exitCode: 0, checked: true }
  assert.equal(verifiedAfterWrites([success, { action: 'replace_text', status: 'completed' }]), false)
})
test('the agent can supply the missing check after a write', async () => {
  const result = await runCase(sum, null, [read, edit])
  assert.equal(result.passed, true)
  assert.equal(result.tools.at(-1).checked, true)
})
test('compatible HTTP adapter sends tool feedback and does not reuse the fixed answer', async t => {
  const requests = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push(JSON.parse(body))
    const delta = requests.length === 1 ? { tool_calls: [{ index: 0, id: 'http_read', type: 'function',
      function: { name: 'run_project_command', arguments: '{"command":"read_text","filePath":"server.js"}' } }] }
      : { content: 'wrong answer' }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] }) + '\n\ndata: [DONE]\n\n')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const result = await runCase(cases.find(t => t.id === 'port'), {
    model: 'fake-http', apiKey: 'test', baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
  })
  assert.deepEqual(result.failures, ['read'])
  assert.equal(requests[1].messages.at(-1).tool_call_id, 'http_read')
  assert.match(requests[1].messages.at(-1).content, /4317/)
})
