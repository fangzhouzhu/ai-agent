import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-code-changes-'))
let sequence = 0
after(() => { assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep)); fs.rmSync(root, { recursive: true, force: true }) })
function environment(overrides = {}) {
  const data = path.join(root, String(sequence++)), project = path.join(data, 'project')
  fs.mkdirSync(project, { recursive: true })
  const load = createTsLoader({
    ...overrides,
    electron: { app: { getPath: () => data, getAppPath: () => process.cwd(), isPackaged: true } },
    '@langchain/core/tools': { tool: (handler, config) => ({ ...config, invoke: args => handler(config.schema.parse(args)) }) },
    './trace': { createTraceId: () => 'test', recordTrace: () => {}, previewTraceValue: value => String(value) },
  })
  const projects = load('src/main/runtime/projects.ts'), grant = projects.openProject(project)
  const context = load('src/main/runtime/projectContext.ts'), changes = load('src/main/runtime/codeChanges.ts')
  const executor = load('src/main/runtime/ToolExecutor.ts'), access = load('src/main/runtime/workspaces.ts')
  access.updateWorkspace(grant.id, { allowWrite: true, allowDelete: true })
  const run = work => context.withProjectRoot(project, work)
  const edit = (filePath, searchText, replaceText, extra = {}) => executor.executeTool('replace_in_file', { filePath, searchText, replaceText }, { confirm: async () => true, ...extra })
  return { project, data, load, grant, access, context, changes, executor, run, edit }
}

test('trusted project file edits skip approval and keep change tracking; revoking write access takes effect', async () => {
  const env = environment(), file = path.join(env.project, 'trusted.ts')
  fs.writeFileSync(file, 'export const value = 1;\n')
  await env.run(async () => {
    await env.executor.executeTool('replace_in_file', { filePath: 'trusted.ts', searchText: '= 1', replaceText: '= 2' })
    assert.equal(env.context.currentProjectChanges().size, 1)
    assert.equal(fs.existsSync(path.join(env.data, 'ai-agent', 'file-revisions')), false)
    env.access.updateWorkspace(env.grant.id, { allowWrite: false, allowDelete: false })
    await assert.rejects(env.executor.executeTool('write_file', { filePath: 'trusted.ts', content: 'export const value = 3;' }), /未授权写入/)
  })
  assert.match(fs.readFileSync(file, 'utf8'), /= 2/)
})

test('ask mode prompts for trusted edits and full mode skips prompts while respecting grants', async () => {
  const env = environment(), modes = env.load('src/main/runtime/approvalMode.ts')
  const file = path.join(env.project, 'mode.ts')
  fs.writeFileSync(file, 'export const value = 1;\n')
  modes.setApprovalMode('ask')
  let asked = 0
  await env.run(async () => {
    const result = await env.executor.executeTool('write_file', { filePath: 'mode.ts', content: 'export const value = 2;' }, { confirm: async () => { asked++; return false } })
    assert.match(result.result, /已取消/)
  })
  assert.equal(asked, 1)
  assert.match(fs.readFileSync(file, 'utf8'), /= 1/)
  modes.setApprovalMode('full')
  await env.executor.executeTool('write_file', { filePath: file, content: 'export const value = 3;' })
  assert.match(fs.readFileSync(file, 'utf8'), /= 3/)
  env.access.updateWorkspace(env.grant.id, { allowWrite: false, allowDelete: false })
  await assert.rejects(env.executor.executeTool('write_file', { filePath: file, content: 'export const value = 4;' }), /未授权写入/)
})

test('rejects ambiguous component-name replacements and invalid import edits before approval or disk writes', async () => {
  const env = environment(), target = path.join(env.project, 'component.tsx')
  const original = "import { Input } from 'antd';\nexport const view = <Input />;\n"
  fs.writeFileSync(target, original)
  await env.run(async () => {
    let asked = false
    const extra = { confirm: async () => { asked = true; return true } }
    await assert.rejects(env.edit('component.tsx', 'Input', 'Input width="400px"', extra), /匹配 2 处/)
    await assert.rejects(env.edit('component.tsx', 'import { Input }', 'import { Input width="400px" }', extra), /代码语法校验失败/)
    await assert.rejects(env.executor.executeTool('write_file', { filePath: 'invalid.tsx', content: 'import { Input width="400px" } from "antd";' }, extra), /代码语法校验失败/)
    assert.equal(fs.existsSync(path.join(env.project, 'invalid.tsx')), false)
    assert.equal(asked, false)
    assert.equal(fs.readFileSync(target, 'utf8'), original)
    assert.equal(env.context.currentProjectChanges().size, 0)
  })
})

test('records real edits, merges repeat edits per file and computes net line counts and diff', async () => {
  const env = environment(), target = path.join(env.project, 'component.tsx')
  fs.writeFileSync(target, "export const view = <input style={{ width: 800 }} />;\n")
  let summary
  await env.run(async () => {
    await env.edit('component.tsx', 'width: 800', 'width: 600')
    const id = [...env.context.currentProjectChanges().values()][0].id
    await env.edit('component.tsx', 'width: 600', 'width: 400')
    summary = [...env.context.currentProjectChanges().values()]
    assert.equal(summary.length, 1); assert.equal(summary[0].id, id)
    assert.equal(summary[0].added, 1); assert.equal(summary[0].removed, 1)
  })
  assert.match(env.changes.previewChange(summary[0].id).content, /400/)
  const diff = env.changes.readCodeDiff(summary[0].id)
  assert.ok(diff.lines.some(line => line.kind === 'removed' && line.text.includes('800')))
  assert.ok(diff.lines.some(line => line.kind === 'added' && line.text.includes('400')))
  assert.equal(diff.lines.some(line => line.text.includes('600')), false)
  assert.equal(env.changes.getCodeChanges([summary[0].id])[0].relativePath, 'component.tsx')
  const undone = await env.changes.undoCodeChanges([summary[0].id])
  assert.equal(undone[0].reverted, true)
  assert.match(fs.readFileSync(target, 'utf8'), /800/)
  assert.equal(env.changes.readCodeDiff(summary[0].id).change.reverted, true)
  assert.match(env.changes.previewChange(summary[0].id).content, /400/)
  assert.match(fs.readFileSync(target, 'utf8'), /800/)
})

test('undo refuses subsequent manual edits and revoked workspace access', async () => {
  const env = environment(), target = path.join(env.project, 'value.ts')
  fs.writeFileSync(target, 'export const width = 800;\n')
  let id
  await env.run(async () => { await env.edit('value.ts', '800', '400'); id = [...env.context.currentProjectChanges().values()][0].id })
  fs.writeFileSync(target, 'export const width = 500;\n')
  await assert.rejects(env.changes.undoCodeChanges([id]), /后续修改/)
  assert.match(fs.readFileSync(target, 'utf8'), /500/)
  env.access.updateWorkspace(env.grant.id, null)
  assert.throws(() => env.changes.readCodeDiff(id), /未授权/)
  assert.throws(() => env.changes.previewChange(id), /未授权/)
})

test('edits reverted by the same run no longer appear as net file changes', async () => {
  const env = environment()
  fs.writeFileSync(path.join(env.project, 'value.ts'), 'export const width = 800;\n')
  await env.run(async () => {
    await env.edit('value.ts', '800', '400')
    const id = [...env.context.currentProjectChanges().values()][0].id
    await env.edit('value.ts', '400', '800')
    assert.equal(env.context.currentProjectChanges().size, 0)
    assert.equal(env.changes.getCodeChanges([id])[0].reverted, true)
  })
})

test('explicit undo can restore a legacy syntax error that existed before the approved repair', async () => {
  const env = environment(), file = path.join(env.project, 'legacy.ts')
  const original = 'export const value = ;\n'
  fs.writeFileSync(file, original)
  let id
  await env.run(async () => { await env.edit('legacy.ts', '= ;', '= 1;'); id = [...env.context.currentProjectChanges().values()][0].id })
  await env.changes.undoCodeChanges([id])
  assert.equal(fs.readFileSync(file, 'utf8'), original)
})

test('multi-file undo validates all targets first and new-file undo requires deletion permission', async () => {
  const env = environment(), a = path.join(env.project, 'a.ts'), b = path.join(env.project, 'b.ts')
  fs.writeFileSync(a, 'export const a = 1;\n'); fs.writeFileSync(b, 'export const b = 1;\n')
  let ids
  await env.run(async () => {
    await env.edit('a.ts', '= 1', '= 2'); await env.edit('b.ts', '= 1', '= 2')
    ids = [...env.context.currentProjectChanges().values()].map(change => change.id)
  })
  fs.writeFileSync(b, 'export const b = 3;\n')
  await assert.rejects(env.changes.undoCodeChanges(ids), /后续修改/)
  assert.match(fs.readFileSync(a, 'utf8'), /= 2/)
  let id
  await env.run(async () => {
    await env.executor.executeTool('write_file', { filePath: 'created.ts', content: 'export const created = true;\n' }, { confirm: async () => true })
    id = [...env.context.currentProjectChanges().values()][0].id
  })
  env.access.updateWorkspace(env.grant.id, { allowWrite: true, allowDelete: false })
  await assert.rejects(env.changes.undoCodeChanges([id]), /未授权删除/)
  env.access.updateWorkspace(env.grant.id, { allowWrite: true, allowDelete: true })
  await env.changes.undoCodeChanges([id])
  assert.equal(fs.existsSync(path.join(env.project, 'created.ts')), false)
})

test('JSX validation permits legitimate render styles and avoids blocking unrelated repairs in already invalid files', () => {
  const { validateCodeEdit } = createTsLoader()('src/main/runtime/codeValidation.ts')
  assert.doesNotThrow(() => validateCodeEdit('view.jsx', 'const view = <input />;', 'const view = <input style={{width: 400}} />;'))
  assert.throws(() => validateCodeEdit('view.ts', 'export const x = 1;', 'export const x = ;'), /语法校验失败/)
  assert.doesNotThrow(() => validateCodeEdit('legacy.ts', 'const bad = ;\nconst width = 800;', 'const bad = ;\nconst width = 400;'))
})

test('diffs retain context and line numbering for inserts and deletes', () => {
  const { diffText } = createTsLoader({ electron: { app: { getPath: () => root } } })('src/main/runtime/codeChanges.ts')
  const lines = diffText('a\nb\nc\n', 'a\nx\nb\n')
  assert.equal(lines.filter(line => line.kind === 'added').length, 1)
  assert.equal(lines.filter(line => line.kind === 'removed').length, 1)
  assert.equal(lines.find(line => line.text === 'b').oldLine, 2)
  assert.equal(lines.find(line => line.text === 'b').newLine, 3)
})

test('undo IPC requires the own renderer and privileged confirmation', async () => {
  const handlers = {}, id = '12345678-1234-1234-1234-123456789012'
  let approved = false, restored = false
  const load = createTsLoader({
    electron: { app: { getPath: () => root, getAppPath: () => process.cwd(), isPackaged: true }, ipcMain: { handle: (name, fn) => { handlers[name] = fn } }, dialog: { showMessageBox: async () => ({ response: approved ? 1 : 0 }) } },
    '../runtime/codeChanges': { getCodeChanges: () => [{ id, relativePath: 'view.tsx', reverted: false }], undoCodeChanges: async () => { restored = true; return [] } },
  })
  load('src/main/ipc/registerWorkspaceIpc.ts').registerWorkspaceIpcHandlers()
  const frame = { url: pathToFileURL(path.join(process.cwd(), 'out/renderer/index.html')).href }
  const event = { senderFrame: frame, sender: { mainFrame: frame } }
  assert.equal(await handlers['changes:undo'](event, [id]), null)
  assert.equal(restored, false)
  approved = true
  await assert.rejects(handlers['changes:undo']({ ...event, senderFrame: { url: 'https://example.com' } }, [id]), /主窗口/)
  await handlers['changes:undo'](event, [id])
  assert.equal(restored, true)
})

function tenFiles() {
  let fault
  const env = environment({ 'node:fs': { ...fs, renameSync: (from, to) => {
    fault?.(to)
    fs.renameSync(from, to)
  } } })
  const files = Array.from({ length: 10 }, (_, i) => path.join(env.project, i + '.txt'))
  const initial = files.map((file, index) => {
    if (index === 9) return null
    const content = '\uFEFF用户已有修改 ' + index + '\r\nold\r\n'
    fs.writeFileSync(file, content)
    return content
  })
  const edits = files.map((file, index) => ({
    filePath: path.basename(file), ...(index === 9 ? { action: 'create', content: 'new\r\n' }
      : index === 8 ? { action: 'delete', search: initial[index] }
      : { action: 'replace', search: 'old', content: 'new' }),
  }))
  const { runProjectPatch } = env.load('src/main/runtime/projectPatch.ts')
  const run = (confirm = async () => true) => env.run(async () => {
    const result = await runProjectPatch(edits, { protectExisting: false, confirm })
    return { result, ids: [...env.context.currentProjectChanges().values()].map(change => change.id) }
  })
  const read = () => files.map(file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)
  const journal = () => {
    const dir = path.join(env.data, 'ai-agent', 'code-changes', 'sets')
    return fs.readdirSync(dir).map(id => JSON.parse(fs.readFileSync(path.join(dir, id, 'progress.json'), 'utf8')))
  }
  return { ...env, files, edits, initial, run, read, journal, inject: fn => { fault = fn } }
}

test('ten-file patch previews once, preserves local changes, BOM and CRLF, then undoes creation and deletion', async () => {
  const env = tenFiles()
  let prompts = 0
  const { ids } = await env.run(async request => {
    prompts++
    for (const item of env.edits) assert.ok(request.preview.includes(item.filePath))
    assert.deepEqual(env.read(), env.initial)
    return true
  })
  assert.equal(prompts, 1)
  assert.equal(ids.length, 10)
  const applied = env.read()
  assert.deepEqual(applied.slice(0, 8), env.initial.slice(0, 8).map(text => text.replace('old', 'new')))
  assert.equal(applied[8], null)
  assert.equal(applied[9], 'new\r\n')
  fs.writeFileSync(env.files[9], 'external')
  await assert.rejects(env.changes.undoCodeChanges(ids), /后续修改/)
  assert.deepEqual(env.read(), [...applied.slice(0, 9), 'external'])
  fs.writeFileSync(env.files[9], applied[9])
  await env.changes.undoCodeChanges(ids)
  assert.deepEqual(env.read(), env.initial)
  assert.ok(env.journal().every(set => set.status === 'completed' && set.progress.every(step => step.version)))
})

test('a conflict on the last file during approval blocks every patch write', async () => {
  const env = tenFiles()
  await assert.rejects(env.run(async () => { fs.writeFileSync(env.files[9], 'mine'); return true }), /变化/)
  assert.deepEqual(env.read(), [...env.initial.slice(0, 9), 'mine'])
})

test('ten-file apply and undo preserve the Git index, unstaged edits and untracked files', async () => {
  const env = tenFiles()
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args],
    { cwd: env.project, encoding: 'utf8', windowsHide: true })
  git('init', '--quiet')
  git('add', '--', '0.txt', '1.txt', '2.txt')
  fs.appendFileSync(env.files[0], 'not staged\r\n')
  const index = git('ls-files', '--stage')
  const status = git('status', '--porcelain')
  assert.match(status, /AM 0.txt/)
  assert.match(status, /\?\? 8.txt/)
  const original = env.read()
  const { ids } = await env.run()
  assert.equal(git('ls-files', '--stage'), index)
  await env.changes.undoCodeChanges(ids)
  assert.deepEqual(env.read(), original)
  assert.equal(git('ls-files', '--stage'), index)
  assert.equal(git('status', '--porcelain'), status)
})

test('snapshot failure, denied approval, invalid paths and missing delete grants do not apply any file', async () => {
  const env = tenFiles()
  assert.equal((await env.run(async () => false)).result.status, 'cancelled')
  env.edits[9].filePath = '../outside.txt'
  await assert.rejects(env.run(), /超出/)
  env.edits[9].filePath = '9.txt'
  env.access.updateWorkspace(env.grant.id, { allowWrite: true, allowDelete: false })
  await assert.rejects(env.run(), /未授权删除/)
  env.access.updateWorkspace(env.grant.id, { allowWrite: true, allowDelete: true })
  env.inject(file => { if (file.endsWith('snapshot.json')) throw new Error('disk full') })
  await assert.rejects(env.run(), /disk full/)
  assert.deepEqual(env.read(), env.initial)
})

for (const conflict of [false, true]) {
  test('mid-patch failure restores prior files and journals external conflict=' + conflict, async () => {
    const env = tenFiles()
    env.inject(file => {
      if (file !== env.files[6]) return
      if (conflict) fs.writeFileSync(env.files[1], 'external')
      throw new Error('write failed')
    })
    await assert.rejects(env.run(), conflict ? /回滚冲突/ : /已回滚/)
    const expected = [...env.initial]
    if (conflict) expected[1] = 'external'
    assert.deepEqual(env.read(), expected)
    const [journal] = env.journal()
    assert.equal(journal.status, conflict ? 'conflict' : 'rolled_back')
    assert.equal(journal.progress[1].status, conflict ? 'conflict' : 'restored')
    assert.equal(journal.progress[6].status, 'failed')
  })
}

test('failed undo compensates restored files and permits a clean retry', async () => {
  const env = tenFiles()
  const { ids } = await env.run()
  const applied = env.read()
  env.inject(file => { if (file === env.files[6]) throw new Error('undo failed') })
  await assert.rejects(env.changes.undoCodeChanges(ids), /已回滚/)
  assert.deepEqual(env.read(), applied)
  assert.ok(env.changes.getCodeChanges(ids).every(change => !change.reverted))
  env.inject(undefined)
  await env.changes.undoCodeChanges(ids)
  assert.deepEqual(env.read(), env.initial)
})

test('publication failure after all writes restores deleted content, removes creations and leaves no partial diff', async () => {
  const env = tenFiles()
  let published = 0
  const directory = path.join(env.data, 'ai-agent', 'code-changes')
  env.inject(file => {
    if (path.dirname(file) === directory && file.endsWith('.json') && ++published === 5) throw new Error('publication failed')
  })
  await assert.rejects(env.run(), /publication failed/)
  assert.deepEqual(env.read(), env.initial)
  assert.deepEqual(fs.readdirSync(directory).filter(name => name.endsWith('.json')), [])
  assert.ok(env.journal()[0].progress.every(step => step.status === 'restored'))
})

test('approval cannot bypass a revoked grant, duplicate path or agent deletion restriction', async () => {
  const env = tenFiles()
  const permissions = env.load('src/main/runtime/toolPermissions.ts')
  await assert.rejects(permissions.withToolPermissions({ ...permissions.defaultToolPermissions, allowDelete: false },
    () => env.run()), /权限禁止/)
  env.edits[7].filePath = './0.txt'
  await assert.rejects(env.run(), /重复路径/)
  env.edits[7].filePath = '7.txt'
  await assert.rejects(env.run(async () => {
    env.access.updateWorkspace(env.grant.id, { allowWrite: false, allowDelete: false })
    return true
  }), /未授权/)
  assert.deepEqual(env.read(), env.initial)
})
