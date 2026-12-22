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
  await assert.rejects(run('node --version', { confirm: undefined }), /确认/)
  assert.equal((await run('node --version', { confirm: async () => false })).status, 'cancelled')
  assert.equal((await run('node --version')).status, 'completed')
  assert.equal(modes.getApprovalMode(), 'full')
  assert.equal(await withProjectRoot(root, async () => modes.getApprovalMode()), 'auto')
  assert.equal(await withProjectRoot(root, () => modes.withApprovalScope('task', async () => modes.getApprovalMode())), 'ask')
  modes.setApprovalMode('ask')
  grant('full')
  assert.equal((await run('node --version', { confirm: undefined })).status, 'completed')
  grant('ask')
  assert.equal(workspace.projectExecution(root), undefined)
  assert.equal(await withProjectRoot(second, async () => modes.getApprovalMode()), 'auto')
  await assert.rejects(run('node --version', { confirm: async () => { grant('auto'); return true } }), /审批模式已变更/)
  grant('ask')
  await assert.rejects(run('node --version', { confirm: undefined }), /确认/)
  assert.equal(workspace.listWorkspaces().find(item => item.id === project.id).approvalMode, 'ask')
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
