import Database from 'better-sqlite3'
import { createReadStream, createWriteStream, existsSync, mkdirSync, promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { crc32 } from 'node:zlib'
import { ZipFile } from 'yazl'
import { openPromise } from 'yauzl'
import { backupFiles } from './backup'
import { ConversationStore, DATABASE_NAME } from './conversations'

const marker = 'Sage backup v2'
const chunkSize = 1024 * 1024

// Only accept a Sage database, never create an empty one when a backup is incomplete.
function checkDatabase(db: Database.Database) {
  const version = db.prepare('PRAGMA user_version').get() as { user_version: number }
  const integrity = db.prepare('PRAGMA quick_check').get() as { quick_check: string }
  if (version.user_version !== 2 || integrity.quick_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('备份数据库损坏或版本不兼容。')
  }
  db.prepare('SELECT id, updated, payload FROM conversations LIMIT 1').get()
  db.prepare('SELECT chat, seq, id, payload FROM messages LIMIT 1').get()
}

function imageKeys(db: Database.Database) {
  const keys = new Set<string>()
  const rows = db.prepare("SELECT json_extract(a.value, '$.imageKey') AS key FROM messages m, json_each(m.payload, '$.attachments') a")
  for (const { key } of rows.iterate() as Iterable<{ key?: string }>) {
    if (!key) continue
    if (!/^[a-f0-9]{64}\.[a-z0-9]+$/.test(key)) throw new Error('无效的图片索引。')
    keys.add('images/objects/' + key)
  }
  return keys
}

function* files(root: string, db: Database.Database) {
  const images = imageKeys(db)
  for (const file of backupFiles(root)) {
    if (file.name.startsWith('images/objects/') && !images.delete(file.name)) continue
    yield file
  }
  if (images.size) throw new Error('部分对话图片缺失，无法完成备份。')
}

// SQLite's online backup includes committed WAL pages. Append non-database files
// to the copy only, in bounded chunks so daily snapshots stay self-contained.
export async function writeBackup(root: string, path: string, store: ConversationStore) {
  await store.backup(path)
  const db = new Database(path)
  try {
    checkDatabase(db)
    db.exec('PRAGMA journal_mode=DELETE; BEGIN; CREATE TABLE sage_backup_files (name TEXT, part INTEGER, bytes BLOB, crc INTEGER, PRIMARY KEY(name, part)) WITHOUT ROWID')
    const insert = db.prepare('INSERT INTO sage_backup_files VALUES (?, ?, ?, ?)')
    let count = 1
    for (const file of files(root, db)) {
      const chunks = file.sanitized ? [file.sanitized] : createReadStream(file.path, { highWaterMark: chunkSize })
      let part = 0
      for await (const bytes of chunks) insert.run(file.name, part++, bytes, crc32(bytes))
      if (!part) insert.run(file.name, 0, Buffer.alloc(0), 0)
      count++
    }
    db.exec('COMMIT')
    return count
  } finally { db.close() }
}

export async function writeZip(root: string, path: string, store: ConversationStore) {
  const temp = await fs.mkdtemp(join(dirname(path), '.sage-zip-'))
  try {
    const snapshot = join(temp, DATABASE_NAME)
    await store.backup(snapshot)
    const db = new Database(snapshot)
    try {
      db.exec('PRAGMA journal_mode=DELETE')
      checkDatabase(db)
      const sources = [...files(root, db)]
      const zip = new ZipFile()
      const output = zip.outputStream as Readable
      zip.on('error', error => output.destroy(error))
      const complete = pipeline(output, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
      try {
        zip.addFile(snapshot, DATABASE_NAME)
        for (const file of sources) {
          if (file.sanitized) zip.addBuffer(file.sanitized, file.name)
          else zip.addFile(file.path, file.name)
        }
        zip.end({ comment: marker, forceZip64Format: false })
      } catch (error) { output.destroy(error as Error) }
      await complete
      return sources.length + 1
    } finally { db.close() }
  } finally { await fs.rm(temp, { recursive: true, force: true }) }
}

function destination(root: string, name: string) {
  const parts = name.split('/')
  if (parts.some(p => !p || /[:\\\x00-\x1f<>"|?*]|[. ]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)) ||
      (parts[0].toLowerCase().startsWith(DATABASE_NAME) && name !== DATABASE_NAME)) {
    throw new Error('备份包含无效路径。')
  }
  const path = join(root, ...parts)
  mkdirSync(dirname(path), { recursive: true })
  return path
}

async function unpackZip(path: string, staging: string) {
  const zip = await openPromise(path, { strictFileNames: true })
  let count = 0
  try {
    if (zip.comment !== marker || zip.entryCount > 500000) throw new Error('请选择 Sage 导出的 ZIP 备份。')
    const disk = await fs.statfs(staging)
    let remaining = disk.bavail * disk.bsize
    for await (const entry of zip.eachEntry()) {
      if (entry.uncompressedSize > remaining) throw new Error('磁盘空间不足，无法恢复备份。')
      remaining -= entry.uncompressedSize
      const target = destination(staging, entry.fileName)
      const input = await zip.openReadStreamPromise(entry)
      let crc = 0
      input.on('data', chunk => { crc = crc32(chunk, crc) })
      await pipeline(input, createWriteStream(target, { flags: 'wx', mode: 0o600 }))
      if (crc !== entry.crc32) throw new Error('备份文件校验失败。')
      count++
    }
    return count
  } finally { zip.close() }
}

async function unpackSQLite(db: Database.Database, staging: string) {
  const rows = db.prepare('SELECT name, part, bytes, crc FROM sage_backup_files ORDER BY name, part')
  let previous = ''
  let next = 0
  let count = 1
  let file: fs.FileHandle | undefined
  try {
    for (const row of rows.iterate() as Iterable<{ name: string; part: number; bytes: Buffer; crc: number }>) {
      if (row.name !== previous) {
        await file?.close()
        file = await fs.open(destination(staging, row.name), 'wx', 0o600)
        previous = row.name
        next = 0
        count++
      }
      if (!file || row.part !== next++ || crc32(row.bytes) !== row.crc) throw new Error('备份文件校验失败。')
      await file.writeFile(row.bytes)
    }
  } finally { await file?.close() }
  db.exec('DROP TABLE sage_backup_files; VACUUM')
  return count
}

export async function unpackBackup(path: string, staging: string) {
  const snapshot = join(staging, DATABASE_NAME)
  const zip = path.toLowerCase().endsWith('.zip')
  let count = 0
  if (zip) count = await unpackZip(path, staging)
  else await fs.copyFile(path, snapshot)
  if (!existsSync(snapshot)) throw new Error('备份缺少会话数据库。')
  const db = new Database(snapshot)
  try {
    checkDatabase(db)
    const restored = zip ? count : await unpackSQLite(db, staging)
    for (const name of imageKeys(db)) {
      if (!existsSync(join(staging, name))) throw new Error('备份缺少对话图片。')
    }
    return restored
  } finally { db.close() }
}
