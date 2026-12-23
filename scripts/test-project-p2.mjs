import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { createTsLoader } from './lib/load-typescript.mjs'

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-p2-'))
  const root = path.join(temp, 'repo')
  fs.mkdirSync(root)
  t.after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }))
  const load = createTsLoader({ electron: { app: { getPath: () => path.join(temp, 'data'), isPackaged: true } } })
  const projects = load('src/main/runtime/projects.ts')
  const grant = projects.openProject(root)
  const rights = load('src/main/runtime/workspaces.ts')
  const scope = load('src/main/runtime/projectContext.ts')
  const { projectAction } = load('src/main/runtime/projectActions.ts')
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim()
  const file = name => path.join(root, name)
  const write = (name, text) => fs.writeFileSync(file(name), text)
  const run = (cmd, confirm = async () => true) => scope.withProjectRoot(root, () => projectAction(cmd, confirm))
  const allow = () => rights.updateWorkspace(grant.id, { allowWrite: true, allowDelete: true, execution: 'host' })
  const init = () => {
    git('init','-b','main')
    git('config','user.email','test@example.invalid')
    git('config','user.name','tests')
    git('config','commit.gpgsign','false')
    git('config','core.autocrlf','false')
    write('a.ts','export const result = 1\n')
    write('b.ts','export const other = 2\n')
    git('add','.')
    git('commit','-m','base')
  }
  return { load, git, file, write, run, allow, init, scope, root }
}


const yes = async () => true
const signal = new AbortController().signal

test('separate conversations isolate background trees and concurrent same-file application has one winner', async t => {
  const {init,allow,load,root,scope,file}=fixture(t)
  init()
  allow()
  const { Worktrees }=load('src/main/runtime/worktrees.ts')
  const chat=(id,work)=>scope.withProjectRoot(root,work,'',{chat:id})
  const ids=[]
  for(const id of ['a','b']) await chat(id,async()=>{
    const trees=new Worktrees(yes,signal)
    const tree=await trees.create()
    fs.writeFileSync(path.join(tree.dir,'a.ts'),'export const result = "'+id+'"\n')
    ids.push(tree.id)
  })
  let ready=0, release
  const gate=new Promise(resolve=>{release=resolve})
  const results=await Promise.allSettled(['a','b'].map((id,i)=>chat(id,async()=>{
    const trees=new Worktrees(async()=>{if(++ready===2) release();await gate;return true},signal)
    assert.deepEqual(Array.from(await trees.list()),[ids[i]])
    await assert.rejects(trees.treeStatus(ids[1-i]),/没有该工作树/)
    return trees.apply(ids[i],'a.ts')
  })))
  assert.equal(ready,2)
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.match(fs.readFileSync(file('a.ts'),'utf8'),/result = "[ab]"/)
})

test('child loops isolate context, bound reads, and repair syntax before a single approved write',async t=>{
  const {init,allow,load,root,scope,file,write}=fixture(t)
  init()
  allow()
  const {delegate}=load('src/main/runtime/delegation.ts')
  const job={role:'research',file:'a.ts',task:'trace',context:['b.ts']}
  const answer={summary:'done',evidence:'result = 1'}
  const invoke=(jobs,request,confirm=yes)=>scope.withProjectRoot(root,()=>delegate(JSON.stringify(jobs),
    {provider:'openai-compatible',model:'mock',request:async messages=>({content:JSON.stringify(await request(messages))})},confirm,signal))
  const report=await invoke([job,{...job,task:'second'}],messages=>{
    if(messages.length===2) return {read:'b.ts'}
    assert.equal(messages.length,4)
    assert.match(messages[3].content,/other = 2/)
    return {...answer,summary:JSON.parse(messages[1].content).task}
  })
  assert.match(report,/trace[\s\S]*已核对 b.ts[\s\S]*second/)
  assert.match(await invoke([job],()=>({read:'outside.ts'})),/超出子任务/)
  assert.match(await invoke([{...job,rounds:1}],()=>({read:'b.ts'})),/轮次已用尽/)
  let writes=0
  const edited=await invoke([{...job,role:'code'}],messages=>{
    if(messages.length===2) return {read:'b.ts'}
    if(messages.length===4) return {...answer,replacement:'result = ;'}
    assert.match(messages.at(-1).content,/语法诊断/)
    return {...answer,replacement:'result = 3'}
  },async req=>{if(req.args.command==='replace_text')writes++;return true})
  assert.match(edited,/done/,edited)
  assert.equal(writes,1)
  assert.match(fs.readFileSync(file('a.ts'),'utf8'),/result = 1/)
  assert.match(await invoke([job],messages=>{
    if(messages.length===2)return {read:'b.ts'}
    write('b.ts','changed')
    return answer
  }),/依赖文件已变化/)
})

test('out of order reads pair results before write barrier and cancellation stops the queue', async () => {
  const { orderedTools } = createTsLoader()('src/main/runtime/parallelTools.ts')
  const calls = ['read_file','read_file','write_file','read_file'].map((name,id) => ({id, function:{ name, arguments:String(id) }}))
  const events = []
  let unblock
  const wait = new Promise(resolve => { unblock = resolve })
  await orderedTools(calls, signal, async ({id}) => {
    events.push('start'+id)
    if (!id) await wait
    if (id === 1) unblock()
    return id
  }, (call,result) => events.push('pair'+call.id+result), () => false)
  assert.deepEqual(events,['start0','start1','pair00','pair11','start2','pair22','start3','pair33'])
  const cancel = new AbortController()
  let count = 0
  await assert.rejects(orderedTools(calls, cancel.signal, async () => { count++; cancel.abort() }, () => {}, () => false))
  assert.equal(count, 1)
})

test('parallel children isolate edits, protect dirty and unmerged trees, require separate application', async t => {
  const { load, git, file, allow, init, scope, root } = fixture(t)
  init()
  allow()
  await scope.withProjectRoot(root, async () => {
    const { Worktrees } = load('src/main/runtime/worktrees.ts')
    const { delegate } = load('src/main/runtime/delegation.ts')
    const trees = new Worktrees(yes, signal)
    const jobs = ['code','code','research','review'].map((role,i) => ({role, file:'a.ts',task:String(i+2)}))
    const result = await delegate(JSON.stringify(jobs),{ model:'mock', provider:'openai-compatible',
      async request(messages, cap) {
        assert.equal(messages.length, 2)
        assert.ok(cap <= 4096)
        const {task} = JSON.parse(messages[1].content)
        return {content:JSON.stringify({summary:'verified'+task,evidence:'result = 1',
          ...(Number(task)<4 ? {replacement:'result = '+task} : {})})}
      }
    }, yes, signal)
    for (const j of jobs) assert.ok(result.includes('verified'+j.task),result)
    const ids = await trees.list()
    assert.equal(ids.length,2)
    const values = []
    for (const id of ids) {
      const {dir} = await trees.treeStatus(id)
      values.push(fs.readFileSync(path.join(dir,'a.ts'),'utf8').trim().at(-1))
      await assert.rejects(trees.remove(id), /未提交/)
    }
    assert.deepEqual(values.sort(),['2','3'])
    assert.match(fs.readFileSync(file('a.ts'),'utf8'),/= 1/)
    await trees.apply(ids[0],'a.ts')
    assert.match(fs.readFileSync(file('a.ts'),'utf8'),/= [23]/)
    await assert.rejects(trees.apply(ids[1],'a.ts'), /已变化/)
    const {dir} = await trees.treeStatus(ids[1])
    git('-C',dir,'commit','-am','unmerged')
    await assert.rejects(trees.remove(ids[1]),/未合并/)
    const clean = await trees.create()
    await trees.remove(clean.id)
    assert.equal((await trees.list()).length,2)
  })
})

test('parent cancels pending children and rejects unsupported evidence and read-only writes', async t => {
  const { load, write, scope, root } = fixture(t)
  write('a.ts','original')
  const { delegate } = load('src/main/runtime/delegation.ts')
  const job = {role:'review',file:'a.ts',task:'check'}
  const model = {model:'mock',provider:'openai-compatible'}
  await scope.withProjectRoot(root,async () => {
    for (const response of [{evidence:'absent'},{evidence:'original',replacement:'danger'}]) {
      const report = await delegate(JSON.stringify([job]),{...model,request:async()=>({content:JSON.stringify({...response,summary:'ok'})})},yes,signal)
      assert.match(report,/失败/)
    }
    const controller = new AbortController()
    let count = 0
    await assert.rejects(delegate(JSON.stringify(Array(5).fill(job)),{...model, request: async (_,cap,stop) => {
      if (++count === 2) controller.abort()
      stop.throwIfAborted()
      return new Promise((_,reject) => stop.addEventListener('abort',()=>reject(stop.reason)))
    }},yes,controller.signal))
    assert.equal(count,2)
  })
})

test('plugin version, new permission approval, stale handles, disable and uninstall',async t => {
  const {load,write,scope,root} = fixture(t)
  const {activePlugin,managePlugin} = load('src/main/runtime/plugins.ts')
  const run = (action, confirm=yes) => scope.withProjectRoot(root,()=>managePlugin('/plugin '+action,confirm,signal))
  const manifest = (version,permissions) => write('SKILL.md', ['---','name: demo','description: Demo skill','version: '+version,
    'tools: []','permissions: '+permissions,'---','Summarize the given text.'].join('\n'))
  manifest('1.0.0','[]')
  await run('install SKILL.md')
  const old = activePlugin('demo')
  await assert.rejects(run('upgrade SKILL.md'))
  manifest('1.0.1','[network]')
  await run('upgrade SKILL.md', async ({preview})=> { assert.match(preview,/新增权限 network/); return false })
  assert.equal(activePlugin('demo').generation,old.generation)
  await run('upgrade SKILL.md')
  assert.throws(()=>activePlugin('demo',old.generation))
  await run('disable demo')
  assert.throws(()=>activePlugin('demo'))
  await run('enable demo')
  assert.equal(activePlugin('demo').version,'1.0.1')
  await run('uninstall demo')
  assert.throws(()=>activePlugin('demo'))
})

test('local routing rejects proxies, redirects and remote models', async () => {
  let data = {remote_host:'example.org'}
  const route = createTsLoader({'./modelGateway':{ollamaBase:'http://127.0.0.1:11434'}},{fetch: async (url,options)=>{
    assert.equal(options.redirect,'error')
    return Response.json(data)
  }})('src/main/runtime/localRoute.ts')
  assert.throws(()=>route.localEndpoint('https://example.org'))
  assert.throws(()=>route.localModel('model:cloud'))
  assert.throws(()=>route.localFetch('http://example.org'))
  await assert.rejects(route.verifyLocal('model',signal))
  data = {details:{parameter_size:'3B'},capabilities:['tools']}
  assert.equal(await route.verifyLocal('model',signal),'model')
})

test('scheduled review and pinned isolated tests claim each occurrence once across restart, report changed scripts', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'sage-schedule-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const events = []
  let tests = 0, reviews = 0, mode = 'isolated'
  function boot() {
    const load = createTsLoader({
      electron:{app:{getPath:()=>root}},
      './logger':{writeAppLog(){}},
      '../storage':{isRestorePending:()=>false,getConversationMeta:()=>({projectId:'p'}),
        projectRunStore:()=>({read:()=>undefined,replay:{append(run,payload){events.push(JSON.parse(payload))}}})},
      './projects':{getProject:()=>({root})},
      './projectCommandRunner':{runProjectCommand:async (command,options)=>{
        assert.equal(command,'node -')
        assert.equal(options.stdin,'original')
        assert.ok(await options.confirm())
        tests++
        return {status:'completed',exitCode:0}
      }},
      './workspaces':{assertWorkspaceAccess:f=>path.resolve(root,f),projectExecution:()=>mode},
      './changeSet':{textAt:f=>fs.readFileSync(f,'utf8')},
      './gitService':{GitService:class { async diff(){ reviews++; return [] } }},
      './codeReview':{review:()=>({scanned:0,findings:[]})}
    })
    const { withProjectRoot } = load('src/main/runtime/projectContext.ts')
    const { scheduleCommand,dispatchCoding } = load('src/main/runtime/codingSchedules.ts')
    return { tick:dispatchCoding, cmd:s=>withProjectRoot(root,()=>scheduleCommand('/schedule '+s,'p','c',yes,signal,new Date(2026,11,14,8,55).getTime())) }
  }
  const {cmd,tick} = boot()
  const due = day=>new Date(2026,11,day,9).getTime()
  fs.writeFileSync(path.join(root,'check.js'),'original')
  const plan = 'test daily 09:00 check.js'
  await cmd(plan)
  await assert.rejects(cmd(plan))
  await cmd('review daily 09:00')
  await Promise.all([tick(due(14)),tick(due(14))])
  await boot().tick(due(14))
  assert.equal(tests,1)
  assert.equal(reviews,1)
  fs.writeFileSync(path.join(root,'check.js'),'changed')
  await tick(due(15))
  assert.match(await cmd('list'),/脚本变化/)
  assert.ok(events.some(e=>e.kind==='check' && e.status==='failed'))
  mode = 'host'
  await tick(due(16))
  assert.equal(tests,1)
  assert.equal(reviews,3)
  assert.match(await cmd('list'),/隔离授权/)
})

test('native local benchmark exercises Ollama chat with the selected window and paired tool feedback', async t => {
  const {createServer} = await import('node:http')
  const {runCase} = await import('./lib/coding-eval.mjs')
  const {cases} = await import('../evals/coding/cases.mjs')
  const seen = []
  const server = createServer(async (req,res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({url:req.url, ...JSON.parse(body)})
    const message = seen.length === 1
      ? {role:'assistant',content:'',tool_calls:[{function:{name:'run_project_command',arguments:cases[0].steps[0]}}]}
      : {role:'assistant',content:cases[0].answer}
    res.writeHead(200,{'Content-Type':'application/x-ndjson'}).end(JSON.stringify({model:'fixture',message,done:true,done_reason:'stop'})+'\n')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const previous = process.env.SAGE_OLLAMA_URL
  const baseUrl = 'http://127.0.0.1:'+server.address().port
  process.env.SAGE_OLLAMA_URL = baseUrl
  t.after(()=>{
    server.closeAllConnections()
    server.close()
    if (previous === undefined) delete process.env.SAGE_OLLAMA_URL
    else process.env.SAGE_OLLAMA_URL = previous
  })
  const result = await runCase(cases[0],{model:'fixture',localOnly:true,baseUrl},undefined,16384)
  assert.ok(result.passed,JSON.stringify(result))
  assert.equal(seen.length,2)
  assert.equal(seen[0].url,'/api/chat')
  assert.equal(seen[0].options.num_ctx,16384)
  assert.ok(seen[1].messages.some(m=>m.role==='tool' && m.content.includes(cases[0].answer)))
})

test('parent reserves batch budget before requesting worktree approval or invoking a model',async t=>{
  const { root, scope, load } = fixture(t)
  const { delegate } = load('src/main/runtime/delegation.ts')
  const records = []
  const store = {
    policy:()=>JSON.stringify({provider:'ollama',model:'model',policy:{tokens:1024}}),
    replay:{append(run,payload){records.push({payload})},events(){return records}}
  }
  let count = 0
  const job = {role:'code',task:'edit',file:'a.ts',tokens:1024}
  await assert.rejects(scope.withProjectRoot(root,()=>delegate(JSON.stringify([job,job]),{
    provider:'ollama',model:'model',request:async()=>{count++}
  },async()=>{count++;return true},signal),'',store), /预算不足/)
  assert.equal(count,0)
  assert.equal(JSON.parse(records.at(-1).payload).status,'failed')
})

test('shared file reads overlap, queued writer waits for both and later reader cannot overtake',async t=>{
  const { load } = fixture(t)
  const {withFileOperationLock: lock} = load('src/main/runtime/fileOperations.ts')
  const events = []
  const held = Promise.withResolvers()
  const reads = [1,2].map(id=>lock(async()=>{ events.push(id); await held.promise },true))
  const write = lock(async()=>{ events.push(3) })
  const last = lock(async()=>{ events.push(4) },true)
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(events,[1,2])
  held.resolve()
  await Promise.all([...reads,write,last])
  assert.deepEqual(events,[1,2,3,4])
})
