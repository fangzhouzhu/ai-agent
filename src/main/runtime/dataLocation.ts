import { app } from 'electron'
import * as fs from 'node:fs'
import { join, relative, isAbsolute, sep, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { atomicWriteJsonSync, readActiveConfig } from './persistence'

type Location = { root?: string; pending?: string; previous?: string[]; automatic?: boolean; backupDir?: string }
const profile = () => app.getPath('userData')
const configPath = () => join(profile(), 'sage-storage.json')
let config: Location | undefined
export function location(): Location {
  return config ??= readActiveConfig<Location>(configPath(), {})
}
export function updateLocation(patch: Partial<Location>) {
  const next = { ...location(), ...patch }
  atomicWriteJsonSync(configPath(), JSON.stringify(next))
  config = next
}
export function dataRoot() {
  const root = location().root
  if (!root) return join(profile(), 'ai-agent')
  if (!isAbsolute(root) || !fs.existsSync(root)) throw new Error('数据目录不可用，请重新连接磁盘：' + root)
  return root
}
export function backupRoot() { return location().backupDir ?? join(profile(), 'sage-backups') }
export function privateRoots() {
  const runtime = ['sage-mcp.json', 'sage-mcp-auto.json', 'sage-project-plugins.json', 'sage-code-schedules.json']
    .flatMap(name => [join(profile(), name), join(profile(), name + '.bak')])
  return [...runtime, join(profile(), 'coding-trees'), dataRoot(), backupRoot(), configPath(), configPath() + '.bak', ...(location().previous ?? [])]
}
function contains(base: string, path: string) {
  const rel = relative(base, path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

export function selectDirectory(parent: string, backup: boolean) {
  const dir = fs.realpathSync.native(parent)
  const target = join(dir, backup ? 'SageBackups' : 'SageData')
  if (privateRoots().some(root => contains(root, target) || contains(target, root)) ||
      (location().pending && contains(location().pending!, target))) throw new Error('请选择数据和备份目录以外的位置。')
  if (fs.existsSync(target)) throw new Error('目标子目录已存在，请另选位置以免覆盖。')
  if (backup) {
    fs.mkdirSync(target, { mode: 0o700 })
    updateLocation({ backupDir: target })
  } else updateLocation({ pending: target })
}

// Runs before opening the database, with the single-instance lock held. Leave
// the source intact even on success. Commit the pointer only after validation.
export async function applyPendingMove(validate: (root: string) => Promise<void>) {
  const source = dataRoot()
  const target = location().pending
  if (!target) return validate(source)
  updateLocation({ pending: undefined })
  if (fs.realpathSync.native(dirname(target)) !== dirname(target) || fs.existsSync(target) ||
      contains(source, target)) throw new Error('目标目录已变化，已取消迁移。')
  await fs.promises.mkdir(target, { mode: 0o700 })
  for (const name of await fs.promises.readdir(source)) {
    await fs.promises.cp(join(source, name), join(target, name), {
      recursive: true, force: false, errorOnExist: true,
      filter: async file => {
        if ((await fs.promises.lstat(file)).isSymbolicLink()) throw new Error('无法迁移符号链接：' + file)
        return true
      },
    })
  }
  await validate(target)
  updateLocation({ root: target, previous: [...(location().previous ?? []), source] })
}

export async function storageInfo() {
  const sizes = { chats: 0, images: 0, knowledge: 0, other: 0 }
  async function measure(dir: string, group?: keyof typeof sizes) {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue
      const path = join(dir, entry.name)
      const bucket = group ?? (entry.name.startsWith('conversations.sqlite') ? 'chats'
        : entry.name === 'images' ? 'images' : entry.name === 'rag' ? 'knowledge' : 'other')
      if (entry.isDirectory()) await measure(path, bucket)
      else if (entry.isFile()) {
        try { sizes[bucket] += (await fs.promises.stat(path)).size }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      }
    }
  }
  await measure(dataRoot())
  return { root: dataRoot(), backupDir: backupRoot(), pending: location().pending,
    automatic: !!location().automatic, sizes }
}

export async function dailyBackup(write: (path: string) => Promise<void>, now = new Date()) {
  if (!location().automatic) return
  const dir = backupRoot()
  if (!location().backupDir) await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 })
  const day = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
  const file = 'sage-auto-' + day.toISOString().slice(0, 10) + '.sqlite'
  const path = join(dir, file)
  if (fs.existsSync(path)) return
  const tmp = path + '.' + randomUUID() + '.tmp'
  try {
    await write(tmp)
    await fs.promises.rename(tmp, path)
  } finally { await fs.promises.rm(tmp, { force: true }) }
  const names = (await fs.promises.readdir(dir)).filter(n => /^sage-auto-\d{4}-\d\d-\d\d\.sqlite$/.test(n)).sort()
  for (const old of names.slice(0, -7)) await fs.promises.unlink(join(dir, old))
}
