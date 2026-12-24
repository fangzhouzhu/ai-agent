import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import JSZip from 'jszip'
import { pathToFileURL } from 'node:url'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-file-check-'))
let sequence = 0
after(() => {
  const absolute = path.resolve(root)
  assert.ok(absolute.startsWith(path.resolve(os.tmpdir()) + path.sep))
  fs.rmSync(absolute, { recursive: true, force: true })
})

function environment(extra = {}) {
  const dir = path.join(root, String(sequence++))
  const workspace = path.join(dir, 'workspace')
  const outside = path.join(dir, 'outside')
  fs.mkdirSync(workspace, { recursive: true }); fs.mkdirSync(outside)
  const handlers = {}
  const mocks = {
    electron: { app: { getPath: () => dir, getAppPath: () => dir, isPackaged: true }, ipcMain: { handle: (name, fn) => { handlers[name] = fn } }, shell: { trashItem: async target => fs.renameSync(target, path.join(outside, path.basename(target))) } },
    '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: args => handler(config.schema.parse(args)) }) },
    './trace': { createTraceId: () => 'test', recordTrace: () => {}, previewTraceValue: value => String(value) },
    ...extra,
  }
  const load = createTsLoader(mocks)
  const access = load('src/main/runtime/workspaces.ts')
  const files = load('src/main/runtime/fileOperations.ts')
  const executor = load('src/main/runtime/ToolExecutor.ts')
  const authorize = (rights = { allowWrite: true, allowDelete: true }) => {
    const grants = access.addWorkspace(workspace)
    const grant = grants.find(item => !item.builtin)
    access.updateWorkspace(grant.id, rights)
    return grant.id
  }
  return { dir, workspace, outside, load, access, files, executor, authorize, handlers }
}

const approve = { confirm: async () => true }

test('default task approvals allow new outputs but protect existing files and explicit ask mode', async () => {
  const { workspace, outside, authorize, load, executor } = environment()
  authorize()
  const modes = load('src/main/runtime/approvalMode.ts')
  const target = path.join(workspace, 'result.txt')
  const write = filePath => executor.executeTool('write_file', { filePath, content: 'result' })
  await modes.withApprovalScope('task', async () => {
    await write(target)
    assert.equal(fs.readFileSync(target, 'utf8'), 'result')
    await assert.rejects(write(target), /需要用户确认/)
    await assert.rejects(executor.executeTool('delete_file', { filePath: target }), /需要用户确认/)
    await assert.rejects(write(path.join(outside, 'outside.txt')))
    modes.setApprovalMode('ask', 'task')
    await assert.rejects(write(path.join(workspace, 'another.txt')), /需要用户确认/)
  })
  assert.equal(fs.readFileSync(target, 'utf8'), 'result')
})

test('automatic approval still requires consent for a trusted project deletion', async () => {
  const { workspace, authorize, load, executor } = environment()
  authorize('auto')
  const target = path.join(workspace, 'keep.txt')
  fs.writeFileSync(target, 'keep')
  await load('src/main/runtime/projectContext.ts').withProjectRoot(workspace, async () => {
    const result = await executor.executeTool('delete_file', { filePath: target }, { confirm: async () => false })
    assert.equal(result.status, 'cancelled')
  })
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep')
})

test('project searches do not hash unrelated large files or dependency trees', async () => {
  const env = environment()
  env.authorize()
  fs.mkdirSync(path.join(env.workspace, 'src'))
  fs.mkdirSync(path.join(env.workspace, 'node_modules', 'fixture'), { recursive: true })
  fs.writeFileSync(path.join(env.workspace, 'src', 'input.ts'), 'export const inputWidth = 400;\n')
  const large = path.join(env.workspace, 'node_modules', 'fixture', 'large.bin')
  fs.writeFileSync(large, ''); fs.truncateSync(large, 51 * 1024 * 1024)
  const output = path.join(env.workspace, 'outputs', 'scan')
  fs.mkdirSync(output, { recursive: true })
  fs.writeFileSync(path.join(env.outside, 'input-secret.ts'), 'private inputWidth = 999;')
  fs.symlinkSync(env.outside, path.join(output, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  const files = await env.executor.executeTool('search_files', { dirPath: env.workspace, keyword: 'input' })
  assert.match(files.result, /input.ts/)
  assert.doesNotMatch(files.result, /input-secret/)
  const content = await env.executor.executeTool('search_file_content', { dirPath: env.workspace, keyword: 'inputWidth' })
  assert.match(content.result, /inputWidth = 400/)
  assert.doesNotMatch(content.result, /private inputWidth/)
})

test('default access only permits artifacts; native grants start read-only and cannot alter root via rights', async () => {
  const env = environment()
  const { workspace, outside, executor, access } = env
  const file = path.join(workspace, 'note.txt')
  fs.writeFileSync(file, 'original')
  await assert.rejects(executor.executeTool('read_file', { filePath: file }), /未授权读取/)
  const grant = access.addWorkspace(workspace).find(item => !item.builtin)
  assert.match((await executor.executeTool('read_file', { filePath: file })).result, /original/)
  await assert.rejects(executor.executeTool('write_file', { filePath: file, content: 'new' }, approve), /未授权写入/)
  access.updateWorkspace(grant.id, { allowWrite: true, allowDelete: false, root: outside, id: 'artifacts' })
  assert.equal(access.listWorkspaces().find(item => item.id === grant.id).root, access.canonicalPath(workspace))
  await executor.executeTool('write_file', { filePath: file, content: 'new' }, approve)
  await assert.rejects(executor.executeTool('delete_file', { filePath: file }, approve), /未授权删除/)
  const artifact = path.join(access.artifactRoot(), 'report.txt')
  await executor.executeTool('write_file', { filePath: artifact, content: 'report' }, approve)
  assert.equal(fs.readFileSync(artifact, 'utf8'), 'report')
  await assert.rejects(executor.executeTool('read_file', { filePath: path.join(env.dir, 'ai-agent', 'workspaces.json') }), /应用配置/)
  assert.throws(() => access.addWorkspace(path.parse(workspace).root), /整个磁盘|系统路径/)
})

test('prefix siblings, traversal, directory junctions and hard-linked mutations are denied', async () => {
  const { workspace, outside, executor, authorize, access } = environment()
  authorize()
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret')
  fs.mkdirSync(`${workspace}-other`)
  for (const target of [path.join(`${workspace}-other`, 'x'), path.join(workspace, '..', 'outside', 'secret.txt')]) {
    await assert.rejects(executor.executeTool('read_file', { filePath: target }), /未授权/)
  }
  fs.symlinkSync(outside, path.join(workspace, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(executor.executeTool('read_file', { filePath: path.join(workspace, 'linked', 'secret.txt') }), /未授权|链接|联接/)
  await assert.rejects(executor.executeTool('search_file_content', { dirPath: workspace, keyword: 'secret' }), /未授权|链接|联接/)
  const linked = path.join(workspace, 'hard.txt')
  fs.linkSync(path.join(outside, 'secret.txt'), linked)
  await assert.rejects(executor.executeTool('write_file', { filePath: linked, content: 'changed' }, approve), /硬链接/)
  assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'secret')
  if (process.platform === 'win32') {
    assert.throws(() => access.canonicalPath(path.join(workspace, 'file.txt:secret')), /备用数据流/)
    assert.throws(() => access.canonicalPath(path.join(workspace, 'CON.txt')), /设备路径/)
  }
})

test('replacing a selected workspace ancestor with a junction cannot widen its authorization', async () => {
  const { workspace, outside, executor, access } = environment()
  const parent = path.join(workspace, 'parent')
  const selected = path.join(parent, 'selected')
  fs.mkdirSync(selected, { recursive: true })
  access.addWorkspace(selected)
  fs.mkdirSync(path.join(outside, 'selected'))
  fs.writeFileSync(path.join(outside, 'selected', 'secret.txt'), 'private')
  fs.renameSync(parent, `${parent}-old`)
  fs.symlinkSync(outside, parent, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(executor.executeTool('read_file', { filePath: path.join(selected, 'secret.txt') }), /未授权|链接|联接/)
})

test('corrupt authorization data never resurrects grants from an older backup', async () => {
  const { dir, workspace, executor, access, authorize } = environment()
  const id = authorize()
  const target = path.join(workspace, 'note.txt')
  fs.writeFileSync(target, 'private')
  access.updateWorkspace(id, null)
  fs.writeFileSync(path.join(dir, 'ai-agent', 'workspaces.json'), '{corrupt')
  await assert.rejects(executor.executeTool('read_file', { filePath: target }), /停止文件访问/)
})

test('denial, cancellation, edited confirmation arguments and changed files preserve approval boundaries', async () => {
  const { workspace, outside, executor, authorize, files } = environment()
  authorize()
  const target = path.join(workspace, 'note.txt')
  fs.writeFileSync(target, 'before')
  let preview = ''
  await executor.executeTool('write_file', { filePath: target, content: 'after' }, { confirm: async request => { preview = request.preview; return false } })
  assert.match(preview, /修改前：[\s\S]*before[\s\S]*修改后：[\s\S]*after/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'before')
  assert.equal(fs.existsSync(path.join(workspace, '../ai-agent/file-revisions')), false)
  const controller = new AbortController()
  await assert.rejects(executor.executeTool('write_file', { filePath: target, content: 'after' }, { signal: controller.signal, confirm: async () => { controller.abort(); return true } }))
  assert.equal(fs.existsSync(path.join(workspace, '../ai-agent/file-revisions')), false)
  await assert.rejects(executor.executeTool('write_file', { filePath: target, content: 'after' }, { confirm: async () => { fs.writeFileSync(target, 'external edit'); return true } }), /确认期间发生变化/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'external edit')
  await executor.executeTool('write_file', { filePath: target, content: 'approved' }, { confirm: async request => {
    request.args.filePath = path.join(outside, 'escape.txt'); request.args.content = 'tampered'
    return true
  } })
  assert.equal(fs.readFileSync(target, 'utf8'), 'approved')
  assert.equal(fs.existsSync(path.join(outside, 'escape.txt')), false)
})

test('revocation during approval prevents mutation', async () => {
  const { workspace, executor, authorize, access } = environment()
  const id = authorize(), target = path.join(workspace, 'note.txt')
  fs.writeFileSync(target, 'original')
  await assert.rejects(executor.executeTool('write_file', { filePath: target, content: 'new' }, { confirm: async () => { access.updateWorkspace(id, null); return true } }), /未授权/)
  assert.equal(fs.readFileSync(target, 'utf8'), 'original')
})

test('overwrites no longer depend on or write to the old backup directory', async () => {
  const { dir, workspace, executor, authorize } = environment()
  authorize()
  const revisionRoot = path.join(dir, 'ai-agent', 'file-revisions')
  fs.writeFileSync(revisionRoot, 'legacy data left untouched')
  const target = path.join(workspace, 'note.txt')
  fs.writeFileSync(target, 'v1')
  const result = await executor.executeTool('write_file', { filePath: target, content: 'v2' }, approve)
  assert.equal(fs.readFileSync(target, 'utf8'), 'v2')
  assert.equal(fs.readFileSync(revisionRoot, 'utf8'), 'legacy data left untouched')
  assert.doesNotMatch(result.result, /备份|文件恢复/)
})

test('existing files require approval even with automatic execution enabled', async () => {
  const { workspace, executor, authorize, load } = environment()
  authorize()
  const target = path.join(workspace, 'note.txt')
  await load('src/main/runtime/toolPermissions.ts').withToolPermissions({ enabledToolNames: [], allowNetwork: true, allowWrite: true, allowDelete: true, requireConfirmationForRisky: false }, async () => {
    await executor.executeTool('write_file', { filePath: target, content: 'new' })
    await assert.rejects(executor.executeTool('write_file', { filePath: target, content: 'overwritten' }), /需要用户确认/)
  })
  assert.equal(fs.readFileSync(target, 'utf8'), 'new')
})

test('deletion uses the system recycle bin without creating recovery copies', async () => {
  const { dir, workspace, outside, executor, authorize } = environment()
  authorize()
  const target = path.join(workspace, 'note.txt')
  fs.writeFileSync(target, 'recover me')
  await executor.executeTool('delete_file', { filePath: target }, approve)
  assert.equal(fs.existsSync(target), false)
  assert.equal(fs.readFileSync(path.join(outside, 'note.txt'), 'utf8'), 'recover me')
  assert.equal(fs.existsSync(path.join(dir, 'ai-agent', 'file-revisions')), false)
})

test('a cancelled file operation waiting on the mutation queue cannot write later', async () => {
  const { workspace, executor, authorize, files } = environment()
  authorize()
  let release
  const held = files.withFileOperationLock(() => new Promise(resolve => { release = resolve }))
  await new Promise(resolve => setImmediate(resolve))
  const target = path.join(workspace, 'cancelled.txt')
  const controller = new AbortController()
  const operation = executor.executeTool('write_file', { filePath: target, content: 'no' }, { ...approve, signal: controller.signal })
  await new Promise(resolve => setImmediate(resolve))
  controller.abort()
  await assert.rejects(operation)
  release(); await held
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fs.existsSync(target), false)
  assert.equal(fs.existsSync(path.join(workspace, '../ai-agent/file-revisions')), false)
})

test('directory operations reject overlaps, root moves and existing targets without deleting content', async () => {
  const { workspace, executor, authorize } = environment()
  authorize()
  const source = path.join(workspace, 'source'), destination = path.join(workspace, 'destination')
  fs.mkdirSync(source); fs.mkdirSync(destination)
  fs.writeFileSync(path.join(source, 's.txt'), 'source'); fs.writeFileSync(path.join(destination, 'd.txt'), 'keep')
  for (const name of ['copy_directory', 'move_directory']) {
    await assert.rejects(executor.executeTool(name, { sourcePath: source, destinationPath: destination, overwrite: true }, approve), /目标目录已存在/)
    await assert.rejects(executor.executeTool(name, { sourcePath: source, destinationPath: path.join(source, 'child') }, approve), /互相包含/)
  }
  await assert.rejects(executor.executeTool('move_directory', { sourcePath: workspace, destinationPath: path.join(path.dirname(workspace), 'moved') }, approve), /未授权|根目录/)
  await executor.executeTool('copy_directory', { sourcePath: source, destinationPath: path.join(workspace, 'copy') }, approve)
  assert.equal(fs.readFileSync(path.join(workspace, 'copy', 's.txt'), 'utf8'), 'source')
  await executor.executeTool('move_directory', { sourcePath: source, destinationPath: path.join(workspace, 'moved') }, approve)
  assert.equal(fs.existsSync(source), false)
  assert.equal(fs.readFileSync(path.join(destination, 'd.txt'), 'utf8'), 'keep')
})

test('archives round-trip through authorized paths and reject traversal, link entries and existing destinations', async () => {
  const { workspace, executor, authorize } = environment()
  authorize()
  const source = path.join(workspace, 'source'), zipPath = path.join(workspace, 'good.zip')
  fs.mkdirSync(source); fs.writeFileSync(path.join(source, '文件.txt'), '资料')
  await executor.executeTool('make_zip', { sourcePath: source, zipPath }, approve)
  const extracted = path.join(workspace, 'extracted')
  await executor.executeTool('extract_zip', { zipPath, destinationPath: extracted }, approve)
  assert.equal(fs.readFileSync(path.join(extracted, 'source', '文件.txt'), 'utf8'), '资料')
  await assert.rejects(executor.executeTool('extract_zip', { zipPath, destinationPath: extracted, overwrite: true }, approve), /目标目录已存在/)
  const archives = [new JSZip().file('../escape.txt', 'bad'), new JSZip().file('linked', 'outside', { unixPermissions: 0o120777 })]
  for (let i = 0; i < archives.length; i++) {
    const malicious = path.join(workspace, `bad-${i}.zip`), target = path.join(workspace, `bad-${i}`)
    fs.writeFileSync(malicious, await archives[i].generateAsync({ type: 'nodebuffer', platform: 'UNIX' }))
    const result = await executor.executeTool('extract_zip', { zipPath: malicious, destinationPath: target }, approve)
    assert.match(result.result, /失败/)
    assert.equal(fs.existsSync(target), false)
  }
  assert.equal(fs.existsSync(path.join(workspace, 'escape.txt')), false)
})

test('oversized decompression fails before publishing a destination', async () => {
  const { workspace, executor, authorize } = environment()
  authorize()
  const source = path.join(workspace, 'large.zip'), destination = path.join(workspace, 'large')
  fs.writeFileSync(source, await new JSZip().file('large.txt', Buffer.alloc(50 * 1024 * 1024 + 1)).generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
  const result = await executor.executeTool('extract_zip', { zipPath: source, destinationPath: destination }, approve)
  assert.match(result.result, /超过 50 MiB/)
  assert.equal(fs.existsSync(destination), false)
})

test('workspace IPC retains native folder selection, rejects other frames and removes recovery endpoints', async () => {
  let selected = '', response = 0
  const env = environment()
  const electron = { app: { getPath: () => env.dir, getAppPath: () => env.dir, isPackaged: true }, ipcMain: { handle: (name, fn) => { env.handlers[name] = fn } }, dialog: { showOpenDialog: async () => ({ canceled: !selected, filePaths: [selected] }), showMessageBox: async () => ({ response }) } }
  const load = createTsLoader({ electron })
  load('src/main/ipc/registerWorkspaceIpc.ts').registerWorkspaceIpcHandlers()
  const frame = { url: pathToFileURL(path.join(env.dir, 'out/renderer/index.html')).href }
  const event = { sender: { mainFrame: frame }, senderFrame: frame }
  assert.equal(env.handlers['approval-mode:get'](event), 'auto')
  assert.throws(() => env.handlers['approval-mode:set']({ ...event, senderFrame: { url: frame.url } }, 'full'), /主窗口/)
  assert.equal(env.handlers['approval-mode:get'](event), 'auto')
  assert.throws(() => env.handlers['approval-mode:set'](event, 'invalid'), /无效/)
  assert.equal(env.handlers['approval-mode:set'](event, 'full'), 'full')
  assert.equal(env.handlers['approval-mode:get'](event), 'full')
  env.handlers['approval-mode:set'](event, 'auto')
  assert.throws(() => env.handlers['workspaces:list']({ ...event, senderFrame: { url: frame.url } }), /主窗口/)
  const other = { url: pathToFileURL(path.join(env.dir, 'other.html')).href }
  assert.throws(() => env.handlers['workspaces:list']({ sender: { mainFrame: other }, senderFrame: other }), /来源无效/)
  selected = env.workspace
  const grants = await env.handlers['workspaces:pick'](event)
  const grant = grants.find(item => item.root === env.access.canonicalPath(env.workspace))
  assert.equal(grant.approvalMode, 'auto')
  assert.equal(grant.allowWrite, true)
  assert.equal(grant.execution, undefined)
  assert.throws(() => env.handlers['workspaces:update'](event, grant.id, { allowWrite: true, allowDelete: false }), /无效/)
  const changed = env.handlers['workspaces:update'](event, grant.id, 'ask')
  assert.equal(changed.find(item => item.id === grant.id).approvalMode, 'ask')
  assert.equal(env.handlers['workspaces:revisions'], undefined)
  assert.equal(env.handlers['workspaces:restore-file'], undefined)
})
