import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { createTsLoader } from './lib/load-typescript.mjs'

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-p1-'))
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

test('independent review grounds added lines, scores labeled false positives and rejects stale approvals', async t => {
  const { init, write, load, scope, root } = fixture(t)
  init()
  write('a.ts','export const result = 1 / 0\nconst ok = 1\n')
  const { modelReview, groundedFindings } = load('src/main/runtime/modelReview.ts')
  const valid = {file:'a.ts',line:1,severity:'P1',evidence:'export const result = 1 / 0',trigger:'执行除法',impact:'产生 Infinity'}
  const content = JSON.stringify([valid, valid, {...valid,line:3}, {...valid,line:2,evidence:'const ok = 1'}])
  const model = {provider:'openai-compatible',model:'mock',request:async messages=>{
    assert.equal(messages.length,2)
    assert.match(messages[1].content,/result = 1 \/ 0/)
    return {content}
  }}
  const run = confirm => modelReview('',model,confirm,new AbortController().signal)
  await scope.withProjectRoot(root, async () => {
    assert.match(await run(async()=>false),/取消/)
    assert.match(await run(async()=>true),/排除无效或重复证据 2 项[\s\S]*a.ts:1[\s\S]*执行除法[\s\S]*Infinity/)
    const {GitService} = load('src/main/runtime/gitService.ts')
    const {accepted} = groundedFindings(await new GitService().diff(),content)
    const labels = new Set(['a.ts:1'])
    const falsePositives = accepted.filter(f=>!labels.has(f.file+':'+f.line)).length
    t.diagnostic('synthetic false discoveries '+falsePositives+'/'+accepted.length)
    assert.equal(falsePositives,1)
    await assert.rejects(run(async()=>{write('a.ts','changed');return true}),/已变化/)
  })
})

test('Playwright repeats a real failing page after a fix and saves evidence', async t => {
  const { write, run, allow } = fixture(t)
  const { createServer } = await import('node:http')
  let fixed = false, visits = 0, outside = 0
  const listen = async fn => {
    const server = createServer(fn)
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    t.after(()=>server.close())
    return 'http://127.0.0.1:' + server.address().port + '/'
  }
  const foreign = await listen((req,res)=>{outside++;res.end()})
  const page = await listen((req,res)=>{
    visits++
    res.setHeader('Content-Type','text/html')
    res.end('<img src="'+foreign+'"><input id="name"><button onclick="document.querySelector(\'p\').innerText='+
      (fixed ? 'document.querySelector(\'input\').value' : '\'wrong\'')+'">OK</button><p>initial</p>')
  })
  const spec = {page,steps:[{action:'fill',selector:'#name',value:'Ada'},{action:'click',selector:'button'},{action:'expect',selector:'p',text:'Ada'}]}
  write('flow.json',JSON.stringify(spec))
  await assert.rejects(run('/ui flow.json'),/宿主/)
  allow()
  assert.match(await run('/ui flow.json',async()=>false),/取消/)
  assert.equal(visits,0)
  for (fixed of [false,true]) {
    const report = await run('/ui flow.json')
    assert.match(report,fixed ? /验证通过/ : /验证失败/)
    const dir = report.match(/截图和断言目录 ([^\n]+)/)[1]
    assert.ok(fs.statSync(path.join(dir,'2.png')).size>500)
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'checks.json')))[2].passed,fixed)
  }
  assert.equal(outside,0)
  write('flow.json',JSON.stringify({...spec,page:'https://example.invalid/'}))
  await assert.rejects(run('/ui flow.json'),/本机开发页面/)
})

test('delivery pushes only the approved tip, preserves unrelated edits and validates PR and CI identity', async t => {
  const {init,allow,git,root,run,scope,load,write}=fixture(t)
  init()
  allow()
  const remote = path.join(path.dirname(root),'remote.git')
  git('init','--bare',remote)
  git('remote','add','origin',remote)
  git('switch','-c','feature/one')
  write('b.ts','staged')
  git('add','b.ts')
  write('b.ts','local')
  write('a.ts','<<<<<<< ours\n')
  assert.match(await run('/git check\na.ts'),/冲突标记 a.ts:1/)
  write('a.ts','export const result = 3\n')
  assert.match(await run('/git check\na.ts'),/未发现新增冲突/)
  await run('/git commit work\na.ts')
  const head=git('rev-parse','HEAD')
  assert.match(await run('/git push',async()=>false),/取消/)
  assert.equal(git('ls-remote',remote),'')
  await assert.rejects(run('/git push',async()=>{ git('branch','-m','renamed'); return true }),/已变化/)
  git('branch','-m','feature/one')
  assert.match(await run('/git push'),/已推送/)
  assert.equal(git('ls-remote',remote).split('\t')[0],head)
  assert.equal(git('show',':b.ts'),'staged')
  assert.equal(fs.readFileSync(path.join(root,'b.ts'),'utf8'),'local')
  const {GitDelivery}=load('src/main/runtime/gitDelivery.ts')
  const calls=[]
  let published = false
  class MockGitHub extends GitDelivery {
    async git(...args){
      if(args[0]==='remote')return 'https://github.com/example/repo.git'
      if(args[0]==='ls-remote')return published ? head+'\trefs/heads/feature/one' : ''
      return super.git(...args)
    }
    async github(args){
      calls.push(args)
      return args[1]==='create' ? 'https://github.com/example/repo/pull/42' : JSON.stringify({
        headRefOid:'f'.repeat(40),statusCheckRollup:[{name:'tests',conclusion:'FAILURE'},{context:'lint',state:'PENDING'}]})
    }
  }
  await scope.withProjectRoot(root, async()=>{
    const client=new MockGitHub(async()=>true)
    await assert.rejects(client.deliver('pr',['main','Title']),/不一致/)
    assert.equal(calls.length,0)
    published=true
    assert.match(await client.deliver('pr',['main','Title']),/pull\/42/)
    assert.ok(calls[0].includes('--draft'))
    assert.match(await client.deliver('ci',['42']),/不对应本地 HEAD[\s\S]*FAILURE[\s\S]*PENDING/)
    await assert.rejects(client.deliver('ci',['--help']),/PR编号/)
  })
})

test('TS definitions and references cross imports, refresh after edits and reject escapes', async t => {
  const { write, run } = fixture(t)
  write('lib.ts','export function add() { return 1 }')
  write('use.ts',"import { add } from './lib'\nadd()")
  assert.match(await run('/symbol definition use.ts:2:2'), /lib.ts:1:17/)
  assert.match(await run('/symbol references lib.ts:1:17'), /use.ts:2:1/)
  write('lib.ts','\n\nexport function add() { return 2 }')
  assert.match(await run('/symbol definition use.ts:2:2'), /lib.ts:3:17/)
  await assert.rejects(run('/symbol references ../outside.ts:1:2'), /超出/)
})

test('Git previews and commits exact files while unrelated index, worktree and untracked files survive', async t => {
  const { git, run, allow, init, write } = fixture(t)
  init()
  write('b.ts','staged')
  git('add','b.ts')
  write('b.ts','unstaged')
  write('a.ts','export const result = 3\n')
  write('new name.txt','chosen')
  write('other.txt','not chosen')
  await assert.rejects(run('/git stage\na.ts'), /授权/)
  allow()
  assert.match(await run('/git status'), /other.txt/)
  assert.match(await run('/git diff'), /new name.txt/)
  assert.doesNotMatch(await run('/git preview\na.ts'), /staged|other.txt/)
  await assert.rejects(run('/git commit partial\nb.ts'), /暂存/)
  await assert.rejects(run('/git stage\n..'), /路径/)
  await run('/git stage\na.ts')
  assert.equal(git('show',':a.ts'),'export const result = 3')
  await run('/git commit selected\na.ts\nnew name.txt', async req => {
    assert.match(req.preview,/chosen/)
    assert.doesNotMatch(req.preview,/b.ts|other.txt/)
    return true
  })
  assert.equal(git('diff','--name-only','HEAD~1','HEAD'),'a.ts\nnew name.txt')
  assert.equal(git('diff','--cached','--name-only'),'b.ts')
  assert.equal(git('show',':b.ts'),'staged')
  assert.equal(git('ls-files','--others','--exclude-standard'),'other.txt')
  write('a.ts','change')
  await assert.rejects(run('/git stage\na.ts', async () => { write('a.ts','concurrent'); return true }), /审批后/)
  assert.equal(git('diff','--cached','--name-only'),'b.ts')
})

test('read-only review finds seeded defects in workspace and branch with exact lines and no writes', async t => {
  const { git, run, init, write, file } = fixture(t)
  init()
  git('switch','-c','topic')
  write('a.ts','export const result = 1\nif (result = 2) alert(result)\n')
  git('add','a.ts')
  git('commit','-m','bug')
  write('b.ts','export const other = 2\nconst x = other / 0\n')
  const snapshot = () => ['a.ts','b.ts','.git/index','.git/HEAD'].map(name => fs.readFileSync(file(name)).toString('base64'))
  const before = snapshot()
  const local = await run('/review', assert.fail)
  const branch = await run('/review main', assert.fail)
  assert.match(local,/P1.*b.ts:2.*除数/)
  assert.match(branch,/P1.*a.ts:2.*赋值/)
  assert.doesNotMatch(branch,/b.ts/)
  assert.doesNotMatch(local,/a.ts/)
  assert.deepEqual(snapshot(),before)
})

test('context preserves all tool IDs, constraints, goal, failure and edit evidence inside the input allowance', () => {
  const load = createTsLoader()
  const { fitContext, estimateTokens } = load('src/main/runtime/modelContext.ts')
  const goal = { role:'user', content:'目标保留原有数据' }
  const messages = [{role:'system', content:'禁止删除'},goal]
  for(let i=0;i<30;i++) {
    const id = 'call'+i
    messages.push({role:'assistant', tool_calls:[{id,type:'function',function:{name:'read',arguments:'{}'}}]},
      {role:'tool',tool_call_id:id,content:'a'.repeat(8000)+'\n失败 '+i+'\n'+'c'.repeat(8000)})
  }
  const out = fitContext(messages,goal,12000,'变更 src/main.ts')
  assert.ok(out.messages.includes(goal))
  assert.ok(out.messages.reduce((n,m)=>n+estimateTokens(m),0) <= 12000)
  load('src/main/openaiCompatible.ts').assertCompatibleToolHistory(out.messages)
  assert.equal(out.messages.filter(m=>m.role==='tool').length,30)
  const body = JSON.stringify(out.messages)
  for(let i=0;i<30;i++) assert.ok(body.includes('失败 '+i))
  assert.match(body,/变更 src\/main.ts/)
  assert.match(body,/禁止删除/)
  assert.throws(()=>fitContext(messages,goal,50,''),/窗口不足/)
  const plan = {role:'user',content:'任务计划（进度）待验收 npm test'}
  messages.splice(1,0,plan)
  const compact = fitContext(messages,goal,1600,'变更 src/main.ts，最近失败 err-42')
  assert.ok(compact.input <= 1600)
  assert.ok(compact.messages.includes(plan) && compact.messages.includes(goal))
  load('src/main/openaiCompatible.ts').assertCompatibleToolHistory(compact.messages)
  assert.equal(compact.messages.at(-1).tool_call_id,'call29')
  assert.match(JSON.stringify(compact.messages),/err-42.*已归档/)
})

test('gateway normalizes both transports, probes structured tools, propagates cancellation and timeouts', async () => {
  const { modelRequest, connection, probeModel, ollamaBase } = createTsLoader()('src/main/runtime/modelGateway.ts')
  const online = {baseUrl:'https://example.invalid/v1/',apiKey:'private'}
  assert.equal(connection('openai-compatible',online).baseUrl,'https://example.invalid/v1')
  assert.equal(connection('ollama',online).baseUrl,ollamaBase+'/v1')
  assert.equal(connection('ollama',online).apiKey,'ollama')
  assert.match(await probeModel('ollama',online,'local',async o=>{
    assert.equal(o.settings.apiKey,'ollama')
    return {toolCalls:[{id:'1',function:{name:o.tools[0].function.name,arguments:'{"value":42}'}}]}
  }),/有效的结构化/)
  assert.match(await probeModel('openai-compatible',online,'test',async ()=>({content:'hello'})),/无法确认/)
  await assert.rejects(modelRequest(async()=>{throw new Error('model does not support tools')}),/不支持工具/)
  await assert.rejects(modelRequest(()=>new Promise(()=>{}),undefined,5),/超时/)
  const controller = new AbortController()
  controller.abort(new Error('cancelled'))
  await assert.rejects(modelRequest(assert.fail,controller.signal),/cancelled/)
})

test('stdio LSP needs approval and translates UTF-16 positions and file URIs', async t => {
  const { root, run, write, file, allow, load, scope } = fixture(t)
  const saved = process.env.SAGE_LSP_COMMAND
  t.after(() => {
    if (saved === undefined) delete process.env.SAGE_LSP_COMMAND
    else process.env.SAGE_LSP_COMMAND = saved
  })
  write('lib.py','name = 1')
  write('server.cjs',String.raw`
let pending = ''
process.stdin.on('data', data => {
  pending += data
  while (pending.includes('\r\n\r\n')) {
    const start = pending.indexOf('\r\n\r\n') + 4
    const size = Number(pending.slice(0,start).match(/\d+/)[0])
    if (pending.length < start + size) return
    const msg = JSON.parse(pending.slice(start,start+size))
    pending = pending.slice(start+size)
    if (!msg.id) continue
    if (msg.id === 2 && msg.params.position.character !== 1) process.exit(2)
    const result = msg.id === 1 ? {capabilities:{}} : {uri: msg.params.textDocument.uri, range:{start:{line:0,character:0}}}
    const body = JSON.stringify({jsonrpc:'2.0',id:msg.id,result})
    process.stdout.write('Content-Length: '+Buffer.byteLength(body)+'\r\n\r\n'+body)
  }
})
`)
  process.env.SAGE_LSP_COMMAND = JSON.stringify([process.execPath, file('server.cjs')])
  const command = '/lsp definition python lib.py:1:2'
  await assert.rejects(run(command),/授权/)
  allow()
  assert.match(await run(command,async()=>false),/取消/)
  assert.match(await run(command),/lib.py:1:1/)
  const { lookupSymbol } = load('src/main/runtime/lsp.ts')
  await scope.withProjectRoot(root, async () => {
    assert.match(await lookupSymbol('definition lib.py:1:2',async()=>true),/LSP.*\n.*lib.py:1:1/)
    await assert.rejects(lookupSymbol('definition lib.py:1:2',async()=>false),/取消.*文本搜索/)
  })
})

test('project actions reject missing access, scope symbols to the project, and never execute review tools', async t => {
  const { run, init, load } = fixture(t)
  init()
  const { withToolPermissions, defaultToolPermissions } = load('src/main/runtime/toolPermissions.ts')
  await assert.rejects(withToolPermissions({ ...defaultToolPermissions, enabledToolNames:['other'] }, () => run('/review')), /不能访问/)
  await assert.rejects(run('/review --output=other'), /基准分支/)
  await assert.rejects(run('/ui ../outside.json'), /超出/)
})

test('Git review does not execute a repository clean filter or refresh the index', async t => {
  const { init, git, write, run, file } = fixture(t)
  init()
  git('config','filter.spy.clean','echo touched > filter-ran.txt; cat')
  write('.gitattributes','*.ts filter=spy\n')
  write('a.ts','export const result = 0 / 0\n')
  const before = fs.readFileSync(file('.git/index'))
  assert.match(await run('/review'),/除数/)
  assert.equal(fs.existsSync(file('filter-ran.txt')),false)
  assert.deepEqual(fs.readFileSync(file('.git/index')),before)
})

test('Git initial commit leaves unrelated staged files out and a declined preview has no effects', async t => {
  const { git, write, run, allow } = fixture(t)
  git('init','-b','main')
  git('config','user.email','test@example.invalid')
  git('config','user.name','tests')
  git('config','commit.gpgsign','false')
  allow()
  write('first.txt','first\n')
  write('extra.txt','extra\n')
  git('add','extra.txt')
  await run('/git stage\nfirst.txt',async()=>false)
  assert.equal(git('ls-files'),'extra.txt')
  await run('/git commit first\nfirst.txt')
  assert.equal(git('ls-tree','--name-only','HEAD'),'first.txt')
  assert.equal(git('diff','--cached','--name-only'),'extra.txt')
})
