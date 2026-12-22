import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-projects-'))
let sequence = 0
after(() => {
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep))
  fs.rmSync(root, { recursive: true, force: true })
})
function environment() {
  const dir = path.join(root, String(sequence++))
  const folder = path.join(dir, 'code')
  const other = path.join(dir, 'other')
  fs.mkdirSync(folder, { recursive: true }); fs.mkdirSync(other)
  const load = createTsLoader({ electron: { app: { getPath: () => path.join(dir, 'data') } } })
  return { folder, other, load, projects: load('src/main/runtime/projects.ts'), access: load('src/main/runtime/workspaces.ts'), context: load('src/main/runtime/projectContext.ts') }
}

test('opening, renaming and removing projects persist without deleting source or conversations', async () => {
  const { folder, projects, access, load } = environment()
  fs.writeFileSync(path.join(folder, 'main.ts'), 'export const value = 1\n')
  const project = projects.openProject(folder)
  assert.equal(project.root, fs.realpathSync.native(folder))
  assert.equal(projects.openProject(folder).id, project.id)
  assert.equal(projects.listProjects().length, 1)
  assert.equal(access.listWorkspaces().find(item => item.id === project.id).allowWrite, false)
  assert.equal(access.listWorkspaces().find(item => item.id === project.id).allowDelete, false)
  const storage = load('src/main/storage.ts')
  const meta = { id: 'test-project-chat', title: '代码对话', agentProfileId: null, projectId: project.id, createdAt: 1, updatedAt: 1 }
  await storage.saveConversation(meta, [])
  assert.equal(storage.listConversations()[0].projectId, project.id)
  assert.equal(projects.updateProject(project.id, '重命名')[0].name, '重命名')
  projects.updateProject(project.id, null)
  assert.equal(projects.listProjects().length, 0)
  assert.equal(storage.listConversations()[0].projectId, project.id)
  storage.closeConversationStore()
  assert.equal(fs.readFileSync(path.join(folder, 'main.ts'), 'utf8'), 'export const value = 1\n')
})

test('named project creation validates names and preserves existing projects', () => {
  const { folder, projects } = environment()
  assert.throws(() => projects.openProject(folder, '   '), /项目名称/)
  assert.throws(() => projects.openProject(folder, 'x'.repeat(101)), /项目名称/)
  assert.equal(projects.listProjects().length, 0)
  const project = projects.openProject(folder, '  自定义项目  ')
  assert.equal(project.name, '自定义项目')
  assert.throws(() => projects.openProject(folder, '重复项目'), /现有项目/)
  assert.equal(projects.listProjects()[0].name, '自定义项目')
  assert.equal(projects.openProject(folder).id, project.id)
})

test('editing a project preserves its identity and authorizes the selected replacement folder', () => {
  const { folder, other, projects, access } = environment()
  const original = projects.openProject(folder, 'original')
  assert.throws(() => projects.editProject(original.id, ' '), /项目名称/)
  assert.equal(projects.getProject(original.id).root, fs.realpathSync.native(folder))
  const edited = projects.editProject(original.id, 'renamed', other)
  assert.equal(edited.id, original.id)
  assert.equal(edited.createdAt, original.createdAt)
  assert.equal(projects.getProject(original.id).root, fs.realpathSync.native(other))
  fs.writeFileSync(path.join(other, 'source.ts'), 'new source')
  assert.equal(projects.readProjectFile(original.id, 'source.ts').content, 'new source')
  const second = projects.openProject(folder)
  assert.throws(() => projects.editProject(original.id, 'duplicate', folder), /其他项目/)
  assert.equal(projects.getProject(original.id).name, 'renamed')
  const grant = access.listWorkspaces().find(item => item.root === edited.root)
  access.updateWorkspace(grant.id, null)
  assert.throws(() => projects.getProject(original.id), /授权已撤销/)
  assert.equal(projects.getProject(second.id).root, fs.realpathSync.native(folder))
})

test('source selection defers project creation and creation requires the same window token', async () => {
  const handlers = new Map()
  const created = []
  let cancelled = false
  const load = createTsLoader({
    electron: { app: { isPackaged: true, getAppPath: () => root, getPath: () => root }, ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, dialog: { showOpenDialog: async () => ({ canceled: cancelled, filePaths: [root] }) } },
    '../runtime/projects': { openProject: (...args) => { created.push(args); return { id: 'new' } } },
  })
  load('src/main/ipc/registerWorkspaceIpc.ts').registerWorkspaceIpcHandlers()
  const frame = { url: pathToFileURL(path.join(root, 'out/renderer/index.html')).href }
  const event = { senderFrame: frame, sender: { id: 1, mainFrame: frame } }
  cancelled = true
  assert.equal(await handlers.get('projects:pick-source')(event), null)
  cancelled = false
  const source = await handlers.get('projects:pick-source')(event)
  assert.equal(created.length, 0)
  assert.throws(() => handlers.get('projects:create')(event, 'arbitrary-path', 'name'), /先选择/)
  assert.throws(() => handlers.get('projects:create')({ ...event, sender: { ...event.sender, id: 2 } }, source.token, 'name'), /先选择/)
  assert.throws(() => handlers.get('projects:create')(event, source.token, undefined), /项目名称/)
  handlers.get('projects:create')(event, source.token, 'name')
  assert.deepEqual(created, [[root, 'name', 'auto']])
  assert.throws(() => handlers.get('projects:create')(event, source.token, 'name'), /先选择/)
})

test('editor saves refuse stale versions, deleted files and accidental overwrite', async () => {
  const { folder, projects, load } = environment()
  const project = projects.openProject(folder)
  load('src/main/runtime/workspaces.ts').updateWorkspace(project.id, { allowWrite: true, allowDelete: false })
  const created = await projects.saveProjectFile(project.id, 'main.ts', 'const a = 1\r\n', null)
  const saved = await projects.saveProjectFile(project.id, 'main.ts', 'const a = 2\r\n', created.version)
  assert.equal(saved.content, 'const a = 2\r\n')
  assert.equal(projects.readProjectFile(project.id, 'main.ts').content, saved.content)
  await assert.rejects(projects.saveProjectFile(project.id, 'main.ts', 'overwrite', null), /已被/)
  fs.writeFileSync(path.join(folder, 'main.ts'), 'AI changed this')
  await assert.rejects(projects.saveProjectFile(project.id, 'main.ts', 'stale', saved.version), /已被/)
  assert.equal(fs.readFileSync(path.join(folder, 'main.ts'), 'utf8'), 'AI changed this')
  fs.unlinkSync(path.join(folder, 'main.ts'))
  await assert.rejects(projects.saveProjectFile(project.id, 'main.ts', 'stale', saved.version), /已被删除/)
})

test('project files reject traversal, binary, invalid UTF-8, oversized files and revoked permissions', async () => {
  const { folder, other, projects, access } = environment()
  const project = projects.openProject(folder)
  projects.openProject(other)
  fs.writeFileSync(path.join(other, 'private.ts'), 'other project')
  assert.throws(() => projects.readProjectFile(project.id, '../other/private.ts'), /超出/)
  await assert.rejects(projects.saveProjectFile(project.id, '../other/private.ts', '', null), /超出/)
  for (const [name, data] of [['binary', Buffer.from([0, 1])], ['encoding', Buffer.from([0xff])], ['large', Buffer.alloc(2 * 1024 * 1024 + 1, 65)]]) {
    fs.writeFileSync(path.join(folder, name), data)
    assert.throws(() => projects.readProjectFile(project.id, name), /二进制|UTF-8|2 MiB/)
  }
  access.updateWorkspace(project.id, { allowWrite: false, allowDelete: false })
  await assert.rejects(projects.saveProjectFile(project.id, 'new.ts', '', null), /未授权写入/)
  access.updateWorkspace(project.id, null)
  assert.throws(() => projects.listProjectDirectory(project.id), /授权已撤销/)
})

test('concurrent project tool calls resolve relative paths independently and reject other authorized projects', async () => {
  const { folder, other, projects, context, access } = environment()
  projects.openProject(folder); projects.openProject(other)
  fs.writeFileSync(path.join(folder, 'main.ts'), 'first')
  fs.writeFileSync(path.join(other, 'main.ts'), 'second')
  const results = await Promise.all([folder, other].map(projectRoot => context.withProjectRoot(projectRoot, async () => {
    await new Promise(resolve => setTimeout(resolve, 5))
    const target = access.assertWorkspaceAccess('main.ts')
    assert.throws(() => access.assertWorkspaceAccess(path.join(projectRoot === folder ? other : folder, 'main.ts')), /超出当前项目/)
    assert.match(access.describeWorkspaces(), /当前代码项目/)
    return fs.readFileSync(target, 'utf8')
  })))
  assert.deepEqual(results, ['first', 'second'])
  assert.equal(context.currentProjectRoot(), undefined)
})
