import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const readOnly = { allowWrite: false, allowDelete: false }
const edit = { allowWrite: true, allowDelete: false }
const host = { allowWrite: true, allowDelete: true, execution: 'host' }
const isolated = { ...edit, execution: 'isolated' }
function setup(t, packaged = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-project-permissions-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  const root = path.join(dir, 'parent', 'project')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'input.js'), 'const a = 1\nconsole.log(a)\n')
  const load = createTsLoader({ electron: { app: {
    getAppPath: () => packaged ? dir : process.cwd(), getPath: () => path.join(dir, 'data'),
  } } })
  const projects = load('src/main/runtime/projects.ts')
  const workspace = load('src/main/runtime/workspaces.ts')
  const { withProjectRoot } = load('src/main/runtime/projectContext.ts')
  const { runProjectCommand } = load('src/main/runtime/projectCommandRunner.ts')
  const project = projects.openProject(root)
  const grant = rights => workspace.updateWorkspace(project.id, rights)
  const run = (command, opts = {}) => withProjectRoot(root, () =>
    runProjectCommand(command, { confirm: async () => true, ...opts }))
  return { dir, root, projects, project, workspace, run, grant, load }
}

test('trusted projects persist independent modes and auto creates HTML without approving host commands', async t => {
  const { root, project, workspace, load, run, grant, projects } = setup(t)
  const modes = load('src/main/runtime/approvalMode.ts')
  const { withProjectRoot } = load('src/main/runtime/projectContext.ts')
  modes.setApprovalMode('full')
  const native = { action: 'create_file', target: 'page.html' }
  const create = () => run('create_file', { native, stdin: '<svg/>', confirm: undefined })
  const second = path.join(path.dirname(root), 'second')
  fs.mkdirSync(second)
  projects.openProject(second, 'second', 'auto')
  assert.equal(await withProjectRoot(second, async () => modes.getApprovalMode()), 'auto')
  assert.throws(() => grant('invalid'), /无效/)
  grant('ask')
  await assert.rejects(create(), /确认/)
  grant('auto')
  assert.equal(projects.openProject(root).id, project.id)
  await create()
  assert.equal(fs.readFileSync(path.join(root, 'page.html'), 'utf8'), '<svg/>')
  await assert.rejects(run('node -p "1"', { confirm: undefined }), /确认/)
  assert.equal((await run('node -p "1"', { confirm: async () => false })).status, 'cancelled')
  assert.equal((await run('node -p "1"')).status, 'completed')
  assert.equal(modes.getApprovalMode(), 'full')
  assert.equal(await withProjectRoot(root, async () => modes.getApprovalMode()), 'auto')
  assert.equal(await withProjectRoot(root, () => modes.withApprovalScope('task', async () => modes.getApprovalMode())), 'ask')
  modes.setApprovalMode('ask')
  grant('full')
  assert.equal((await run('node -p "1"', { confirm: undefined })).status, 'completed')
  grant('ask')
  assert.equal(workspace.projectExecution(root), undefined)
  assert.equal(await withProjectRoot(second, async () => modes.getApprovalMode()), 'auto')
  await assert.rejects(run('node -p "1"', { confirm: async () => { grant('auto'); return true } }), /审批模式已变更/)
  grant('ask')
  await assert.rejects(run('node -p "1"', { confirm: undefined }), /确认/)
  assert.equal(workspace.listWorkspaces().find(item => item.id === project.id).approvalMode, 'ask')
})

test('automatic review substitutes fixed probes and rejects unrecognized host effects', async t => {
  const { root, grant, run } = setup(t)
  const probe = `python -c "import importlib.util as u; print('cairosvg', bool(u.find_spec('cairosvg'))); print('playwright', bool(u.find_spec('playwright')))"; Get-Command chrome,msedge -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source`
  const automatic = { confirm: undefined }
  grant('ask')
  await assert.rejects(run(probe, automatic), /确认/)
  grant('auto')
  const approvals = []
  const result = await run(probe, { ...automatic, approval: status => approvals.push(status) })
  assert.deepEqual(approvals, ['automatic'])
  assert.match(result.output, /cairosvg/)
  assert.match(result.output, /msedge/)
  fs.writeFileSync(path.join(root, 'input.ts'), 'const a: number = 1')
  assert.match((await run('compile_ts input.ts', automatic)).output, /转译/)
  await assert.rejects(run('compile_ts ../outside.ts', automatic), /超出/)
  await assert.rejects(run('inspect_environment', { ...automatic, checkpoint: { forceApproval:true, prepare(){} } }), /确认/)
  for (const command of [probe + '; echo extra', 'node --version | echo x', 'node input.js && echo x',
      'npm install', 'npm test', 'Remove-Item input.js', 'node -e "console.log(1)" && npm install', 'node --test --watch']) {
    await assert.rejects(run(command, automatic), /确认/, command)
  }
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({scripts:{ test:'node --test', pretest:'echo pre' }}))
  await assert.rejects(run('npm test', automatic), /确认/)
  await assert.rejects(run('node --test', { ...automatic, stdin:'more' }), /确认/)
  await assert.rejects(run('inspect_environment\necho extra', automatic), /不能改用宿主/)
})

test('ask mode batches bounded inspections without approving shell redirects or mixed effects', async t => {
  const { root, grant, run } = setup(t)
  grant('ask')
  const opts = { confirm: undefined }
  const result = await run('Get-Item input.js 2>$null; Get-Content input.js 2> $null', opts)
  assert.equal(result.status, 'completed')
  assert.match(result.output, /console.log/)
  for (const command of ['Get-Item input.js 2> log.txt', 'Get-Item input.js; Set-Content log.txt x',
    'Get-Item input.js 2>$null; node --version', 'Get-Content input.js 2>$null; echo x > log.txt']) {
    await assert.rejects(run(command, opts), /确认/)
  }
  assert.equal(fs.existsSync(path.join(root, 'log.txt')), false)
})

test('automatic read commands and fully reviewed chains never launch an ambient shell', async t => {
  const { root, grant, run } = setup(t)
  grant('auto')
  const opts = { confirm: undefined }
  assert.match((await run('Get-Item input.js | Select-Object Name,Length', opts)).output, /input.js/)
  assert.match((await run('Get-ChildItem -File | Select-Object Name, Length', opts)).output, /input.js 27/)
  assert.match((await run('rg -n console input.js', opts)).output, /input.js:2:/)
  assert.match((await run('pwd && cat input.js', opts)).output, /console.log/)
  for (const command of ['pwd && Remove-Item input.js', 'ls | Invoke-Expression', 'cat ../outside', 'cat $(whoami)', 'pwd > test', 'pwd && npm install'])
    await assert.rejects(run(command, opts), /确认/, command)
  for (const scripts of [{build:'npm run build'}, {build:'node input.js && npm install'}, {build:'node input.js',postbuild:'npm publish'}]) {
    fs.writeFileSync(path.join(root,'package.json'), JSON.stringify({scripts}))
    await assert.rejects(run('npm run build', opts), /确认/)
  }
})

test('regular chat approves HTML creation, enforces chat boundaries and retains manual consent', async t => {
  const { workspace, load } = setup(t)
  const root = workspace.conversationWorkspace('regular')
  const other = workspace.conversationWorkspace('other')
  const modes = load('src/main/runtime/approvalMode.ts')
  const { withProjectRoot } = load('src/main/runtime/projectContext.ts')
  const { runProjectCommand } = load('src/main/runtime/projectCommandRunner.ts')
  const create = target => withProjectRoot(root, () => runProjectCommand('create_file', {
    native: {action:'create_file', target}, stdin:'<svg/>'
  }))
  assert.equal((await create('bird.html')).status,'completed')
  await assert.rejects(create(path.join(other,'blocked.html')), /超出/)
  await assert.rejects(withProjectRoot(root, () => runProjectCommand('npm install', {confirm: async()=>true})), /隔离模式/)
  modes.setApprovalMode('ask')
  await assert.rejects(create('manual.html'), /确认/)
  assert.equal(fs.existsSync(path.join(root,'manual.html')), false)
})

test('ordinary chat validates HTML with inline Node and stdin in its own snapshot', {skip:process.platform !== 'win32'}, async t => {
  const { workspace, load } = setup(t)
  const root = workspace.conversationWorkspace('regular')
  const { withProjectRoot } = load('src/main/runtime/projectContext.ts')
  const { runProjectCommand } = load('src/main/runtime/projectCommandRunner.ts')
  const html = '<html><svg id="bike"></svg></html>'
  fs.writeFileSync(path.join(root,'pelican-bike.html'), html)
  const source = "const fs=require('fs');const s=fs.readFileSync('pelican-bike.html','utf8'); console.log('svg',s.includes('<svg'));"
  for (const [command, stdin] of [['node -e "' + source + '"'], ['node -',source]]) {
    const result = await withProjectRoot(root, () => runProjectCommand(command, {stdin}))
    assert.equal(result.exitCode,0,JSON.stringify(result))
    assert.match(result.output,/svg true/)
  }
})

test('nested build chains validate TypeScript, stop on error and do not write back', {skip:process.platform !== 'win32'}, async t => {
  const { root, grant, run } = setup(t)
  grant('auto')
  fs.writeFileSync(path.join(root,'package.json'), JSON.stringify({scripts:{
    prebuild:'node --check input.js', build:'npm run typecheck && node input.js', typecheck:'tsc --noEmit -p tsconfig.json'
  }}))
  fs.writeFileSync(path.join(root,'tsconfig.json'), '{"compilerOptions":{"strict":true,"skipLibCheck":true}}')
  fs.writeFileSync(path.join(root,'src.ts'), 'const n: number = 1')
  const build = () => run('npm run build', {confirm:undefined})
  const quoted = await run(`node -e "console.log('a;b')" && node --check input.js`, {confirm:undefined})
  assert.equal(quoted.status,'completed',JSON.stringify(quoted))
  assert.match(quoted.output, /a;b/)
  assert.match(quoted.output, /步骤 2\/2/)
  const result = await build()
  assert.equal(result.exitCode,0,JSON.stringify(result))
  assert.match(result.output,/步骤 3\/3/)
  fs.writeFileSync(path.join(root,'src.ts'), 'const n: number = "oops"')
  const failed = await build()
  assert.equal(failed.status,'failed',JSON.stringify(failed))
  assert.match(failed.output,/TS2322/)
  assert.doesNotMatch(failed.output,/步骤 3\/3/)
  assert.equal(fs.existsSync(path.join(root,'src.js')),false)
})

test('workspace sandbox shares build outputs with tests and isolates installed dependencies', { skip:process.platform !== 'win32' }, async t => {
  const {root, grant, run} = setup(t)
  grant('auto')
  const server = (await import('node:http')).createServer((req,res) => res.end('reachable'))
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  assert.equal(await (await fetch(url)).text(),'reachable')
  fs.mkdirSync(path.join(root,'node_modules','value'), {recursive:true})
  fs.writeFileSync(path.join(root,'node_modules','value','index.js'), 'module.exports=42')
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({scripts:{build:'node build.js', test:'node --test check.test.js'}}))
  fs.writeFileSync(path.join(root,'build.js'), "require('fs').writeFileSync('dist/result.json',JSON.stringify(require('value')))")
  fs.writeFileSync(path.join(root,'check.test.js'), [
    "const a=require('assert/strict'), fs=require('fs')",
    "a.equal(require('./dist/result.json'),42)",
    "a.throws(()=>fs.writeFileSync('build.js','x'),{code:'ERR_ACCESS_DENIED'})",
    "a.throws(()=>fs.readFileSync("+JSON.stringify(path.join(root,'build.js'))+"),{code:'ERR_ACCESS_DENIED'})",
    "a.throws(()=>require('child_process').spawnSync('whoami'),{code:'ERR_ACCESS_DENIED'})",
    "require('node:test')('network restricted',async()=>{await a.rejects(fetch('"+url+"'))})",
  ].join('\n'))
  const result = await run('workspace_check npm run build && npm test', {confirm:undefined})
  assert.equal(result.exitCode,0,JSON.stringify(result))
  assert.match(result.output,/network restricted/)
  assert.equal(fs.existsSync(path.join(root,'dist')), false)
  await assert.rejects(run('workspace_check npm install'),/不转交/)
})

test('automatic sandbox supports multi-file tests without writeback or npm hooks', { skip:process.platform !== 'win32' }, async t => {
  const { root, grant, run } = setup(t)
  grant('auto')
  const automatic = { confirm: undefined }
  fs.writeFileSync(path.join(root, '.env'), 'secret')
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({scripts:{test:'node --test'}}))
  fs.writeFileSync(path.join(root, 'value.js'), 'module.exports=42')
  fs.writeFileSync(path.join(root, 'basic.test.js'), `
    const assert=require('node:assert/strict'), fs=require('node:fs')
    require('node:test')('project snapshot', () => {
      assert.equal(require('./value.js'),42)
      assert.equal(fs.existsSync('.env'), false)
      assert.throws(()=>fs.readFileSync(${JSON.stringify(path.join(root, 'value.js'))}), {code:'ERR_ACCESS_DENIED'})
      assert.throws(()=>fs.writeFileSync('output.js','x'),{code:'ERR_ACCESS_DENIED'})
      assert.throws(()=>require('node:child_process').spawnSync('whoami'),{code:'ERR_ACCESS_DENIED'})
    })
  `)
  const result = await run('npm test', automatic)
  assert.equal(result.exitCode,0,JSON.stringify(result))
  assert.match(result.output,/project snapshot/)
  assert.equal(fs.existsSync(path.join(root, 'output.js')),false)
  assert.equal((await run('node --check input.js',automatic)).exitCode,0)
  assert.equal((await run('node input.js',automatic)).exitCode,0)
  const version = await run('node --version',automatic)
  assert.match(version.output, /v\d+\./)
  const timeout = await run('node -', { ...automatic, stdin:'while(true){}', timeoutMs: 1400 })
  assert.equal(timeout.status,'failed')
  assert.match(timeout.error, /超时/)
  const missing = setup(t,true)
  missing.grant('auto')
  await assert.rejects(missing.run('node input.js',automatic), /隔离启动器不可用/)
})

test('read-only survives reopen, overlapping grants, full approval and restrictive agent profiles', async t => {
  const { root, projects, project, workspace, run, grant, load } = setup(t)
  const parent = workspace.addWorkspace(path.dirname(root)).find(g => g.root === path.dirname(root))
  workspace.updateWorkspace(parent.id, host)
  grant(edit)
  grant(readOnly)
  projects.openProject(root)
  load('src/main/runtime/approvalMode.ts').setApprovalMode('full')
  const { withToolPermissions } = load('src/main/runtime/toolPermissions.ts')
  await withToolPermissions({ ...readOnly, enabledToolNames: ['run_project_command'], allowNetwork: false }, async () => {
    const result = await run('list_files', { native: { action: 'list_files', target: '.' }, confirm: undefined })
    assert.match(result.output, /input.js/)
    const line = await run('read_text', { native: { action: 'read_text', target: 'input.js', startLine: 2, lines: 1 } })
    assert.equal(line.output, 'console.log(a)')
  })
  await assert.rejects(run('create_file', { native: { action: 'create_file', target: 'new.js' }, stdin: 'x' }), /未授权写入/)
  await assert.rejects(run('node --version'), /未授权/)
  assert.throws(() => workspace.assertWorkspaceAccess(root, 'delete'), /未授权删除/)
  grant(null)
  assert.throws(() => projects.openProject(root), /撤销/)
  assert.throws(() => projects.getProject(project.id), /撤销/)
  await assert.rejects(run('list_files', { native: { action: 'list_files', target: '.' } }), /未授权读取/)
})

test('editing does not grant delete or Shell and revocation is enforced after confirmation', async t => {
  const { root, run, grant, workspace } = setup(t)
  grant(edit)
  const native = { action: 'create_file', target: 'new.js' }
  const denied = await run('create_file', { native, stdin: 'x', confirm: async () => false })
  assert.equal(denied.status, 'cancelled')
  await assert.rejects(run('create_file', { native, stdin: 'x', confirm: async () => { grant(readOnly); return true } }), /未授权写入/)
  assert.equal(fs.existsSync(path.join(root, 'new.js')), false)
  grant(edit)
  await run('create_file', { native, stdin: 'x' })
  assert.equal(fs.readFileSync(path.join(root, 'new.js'), 'utf8'), 'x')
  assert.throws(() => workspace.assertWorkspaceAccess(root, 'delete'), /未授权删除/)
  await assert.rejects(run('node --version'), /未授权/)
  grant(host)
  await assert.rejects(run('node --version', { confirm: async () => { grant(isolated); return true } }), /授权已变更/)
  await assert.rejects(run('npm test'), /隔离模式/)
})

test('missing isolation launcher never falls back to the host', async t => {
  const { run, grant } = setup(t, true)
  grant(isolated)
  await assert.rejects(run('node -', { stdin: 'console.log(1)' }), /隔离启动器不可用|不支持 Windows/)
})

test('downgrading host access stops an already running command', async t => {
  const { run, grant } = setup(t)
  grant(host)
  const running = run(process.platform === 'win32' ? 'Start-Sleep -Seconds 20' : 'sleep 20', { timeoutMs: 5000 })
  const timer = setTimeout(() => grant(readOnly), 500)
  t.after(() => clearTimeout(timer))
  const result = await running
  assert.equal(result.status, 'cancelled')
  assert.match(result.error, /权限已变更/)
})

test('real Windows container executes JS but cannot read neighbors, write, spawn or connect to a listening port',
  { skip: process.platform !== 'win32' }, async t => {
    const { dir, root, run, grant } = setup(t)
    grant(isolated)
    const outside = path.join(dir, 'private.txt')
    fs.writeFileSync(outside, 'secret')
    const server = net.createServer(socket => { socket.destroy(); assert.fail('unexpected connection') })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    const script = `
      const fs = require('node:fs'), assert = require('node:assert/strict')
      assert.throws(() => fs.readFileSync(${JSON.stringify(outside)}), {code:'ERR_ACCESS_DENIED'})
      assert.throws(() => fs.writeFileSync(${JSON.stringify(path.join(root, 'unexpected'))}, 'x'), {code:'ERR_ACCESS_DENIED'})
      assert.throws(() => require('node:child_process').spawnSync('whoami'), {code:'ERR_ACCESS_DENIED'})
      const sock = require('node:net').connect(${server.address().port},'127.0.0.1')
      sock.on('connect', () => process.exit(2))
      sock.on('error', err => console.log('blocked',err.code))
    `
    const result = await run('node -', { stdin: script, timeoutMs: 15000 })
    assert.equal(result.exitCode, 0, JSON.stringify(result))
    assert.match(result.output, /blocked E/)
    assert.equal(fs.existsSync(path.join(root, 'unexpected')), false)
    const syntax = await run('node --check input.js')
    assert.equal(syntax.exitCode, 0, JSON.stringify(syntax))
    await assert.rejects(run('node ../outside.js'), /超出当前项目/)
  })
