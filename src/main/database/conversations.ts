import { packImages, unpackImages } from './attachments'
import { registerSearch, installSearch, findMessages } from './search'
import type { MessagePatch } from '../../shared/messagePatch'
import Database from 'better-sqlite3'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ConvMeta, StoredMessage } from '../storage'

export const DATABASE_NAME = 'conversations.sqlite'
const BATCH = 8

function checkId(id: string) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('对话 ID 无效。')
}

function readLegacy<T>(file: string): T[] {
  for (const path of [file, file + '.bak']) {
    try {
      const data = JSON.parse(readFileSync(path, 'utf8'))
      if (Array.isArray(data)) return data
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  throw new Error('无法读取旧版对话，请检查原文件和 .bak 备份：' + file)
}

function normalize(meta: ConvMeta): ConvMeta {
  checkId(meta.id)
  if (typeof meta.title !== 'string' || !Number.isFinite(meta.createdAt) || !Number.isFinite(meta.updatedAt)) {
    throw new Error('对话信息不完整：' + meta.id)
  }
  return { ...meta, projectId: typeof meta.projectId === 'string' ? meta.projectId : null,
    knowledgeBaseId: typeof meta.knowledgeBaseId === 'string' && meta.knowledgeBaseId.length <= 160 ? meta.knowledgeBaseId || undefined : undefined,
    agentProfileId: meta.agentProfileId && meta.agentProfileId !== 'general-assistant' ? meta.agentProfileId : null }
}

type Row = { payload: string }
const decode = <T>(row: unknown): T => JSON.parse((row as Row).payload)

export class ConversationStore {
  private readonly db: Database.Database

  constructor(private readonly root: string, readonly = false) {
    this.db = new Database(join(root, DATABASE_NAME), { readonly })
    try {
      registerSearch(this.db)
      if (readonly) {
        this.db.exec('BEGIN')
        return
      }
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL')
      const { user_version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
      if (user_version === 0) this.transaction(() => this.migrate(root))
      if (user_version < 2) this.transaction(() => installSearch(this.db))
      else if (user_version !== 2) throw new Error('请使用新版应用打开此对话数据库。')
      this.db.exec('CREATE TABLE IF NOT EXISTS project_runs (' +
        'chat TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE, payload TEXT NOT NULL)')
      this.db.exec('CREATE TABLE IF NOT EXISTS project_notes (' +
        'chat TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE, project TEXT NOT NULL, payload TEXT NOT NULL, updated INTEGER NOT NULL)')
      this.db.exec('CREATE TABLE IF NOT EXISTS project_events (' +
        'seq INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,' +
        'run TEXT NOT NULL, payload TEXT NOT NULL);' +
        'CREATE INDEX IF NOT EXISTS project_events_run ON project_events(chat,run,seq)')
      this.db.exec('CREATE TABLE IF NOT EXISTS local_routes (chat TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE, model TEXT NOT NULL)')
      this.db.exec('CREATE TABLE IF NOT EXISTS project_budgets (' +
        'chat TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE, payload TEXT NOT NULL)')
    } catch (error) {
      this.close()
      throw error
    }
  }

  close() { this.db.close() }

  async backup(destination: string) {
    await this.db.backup(destination)
  }

  *messagesForExport(id: string) {
    checkId(id)
    const rows = this.db.prepare('SELECT payload FROM messages WHERE chat=? ORDER BY seq')
    for (const row of rows.iterate(id)) yield decode<StoredMessage>(row)
  }

  projectRun(chat: string) {
    checkId(chat)
    return {
      chat,
      peers: () => {
        const project = this.meta(chat)?.projectId
        return project ? this.list().filter(other => other.id !== chat && other.projectId === project) : []
      },
      handoff: (target: string, expected: string) => this.transaction(() => {
        const from = this.meta(chat), to = this.meta(target)
        const source = this.projectRun(chat), next = this.projectRun(target)
        if (!from?.projectId || from.projectId !== to?.projectId || from.agentProfileId !== to.agentProfileId ||
            source.local() !== next.local() || source.policy() !== next.policy())
          throw new Error('只能转给同一项目、智能体、本地限定和预算设置相同的会话。')
        if (!expected || source.read() !== expected || next.read()) throw new Error('检查点已变化或目标已有任务。')
        const run = JSON.parse(expected).run?.runId
        if (!run) throw new Error('检查点缺少运行标识。')
        this.db.prepare('UPDATE project_runs SET chat=? WHERE chat=?').run(target,chat)
        this.db.prepare('UPDATE project_events SET chat=? WHERE chat=? AND run=?').run(target,chat,run)
      }),
      notes: () => {
        const project = this.meta(chat)?.projectId
        if (!project) return []
        const rows = this.db.prepare('SELECT chat,payload FROM project_notes WHERE project=? ORDER BY updated DESC LIMIT 12')
          .all(project) as {chat:string;payload:string}[]
        return rows.filter(row => this.meta(row.chat)?.projectId === project &&
          this.meta(row.chat)?.agentProfileId === this.meta(chat)?.agentProfileId &&
          this.projectRun(row.chat).local() === this.projectRun(chat).local()).map(row => row.payload)
      },
      remember: (payload: string) => {
        const project = this.meta(chat)?.projectId
        if (project) this.db.prepare('INSERT OR REPLACE INTO project_notes(chat,project,payload,updated) VALUES(?,?,?,?)')
          .run(chat, project, payload, Date.now())
      },
      local: () => (this.db.prepare('SELECT model FROM local_routes WHERE chat=?').get(chat) as {model:string} | undefined)?.model,
      setLocal: (model?: string) => {
        this.db.prepare('DELETE FROM project_notes WHERE chat=?').run(chat)
        if (model) this.db.prepare('INSERT INTO local_routes(chat,model) VALUES(?,?) ON CONFLICT(chat) DO UPDATE SET model=excluded.model').run(chat, model)
        else this.db.prepare('DELETE FROM local_routes WHERE chat=?').run(chat)
      },
      policy: () => (this.db.prepare('SELECT payload FROM project_budgets WHERE chat=?').get(chat) as Row | undefined)?.payload,
      configure: (value: string) => {
        this.db.prepare('INSERT INTO project_budgets(chat,payload) VALUES(?,?) ON CONFLICT(chat) DO UPDATE SET payload=excluded.payload')
          .run(chat, value)
      },
      replay: {
        append: (run: string, payload: string, start: boolean) => this.transaction(() => {
          this.db.prepare('INSERT INTO project_events(chat,run,payload) VALUES(?,?,?)').run(chat, run, payload)
          this.db.prepare('DELETE FROM project_events WHERE chat=? AND run=? AND seq <= ' +
            '(SELECT seq FROM project_events WHERE chat=? AND run=? ORDER BY seq DESC LIMIT 1 OFFSET 1000)')
            .run(chat, run, chat, run)
          if (start) this.db.prepare('DELETE FROM project_events WHERE chat=? AND run IN ' +
            '(SELECT run FROM project_events WHERE chat=? GROUP BY run ORDER BY MAX(seq) DESC LIMIT -1 OFFSET 30)')
            .run(chat, chat)
        }),
        list: () => this.db.prepare('SELECT run,payload FROM project_events WHERE seq IN ' +
          '(SELECT MAX(seq) FROM project_events WHERE chat=? GROUP BY run) ORDER BY seq DESC LIMIT 30')
          .all(chat) as { run: string; payload: string }[],
        events: (run: string) => this.db.prepare('SELECT seq,payload FROM project_events WHERE chat=? AND run=? ORDER BY seq')
          .all(chat, run) as { seq: number; payload: string }[],
      },
      read: () => (this.db.prepare('SELECT payload FROM project_runs WHERE chat=?').get(chat) as Row | undefined)?.payload,
      save: (payload: string) => {
        this.db.prepare('INSERT INTO project_runs(chat,payload) VALUES(?,?) ON CONFLICT(chat) DO UPDATE SET payload=excluded.payload')
          .run(chat, payload)
      },
      clear: () => { this.db.prepare('DELETE FROM project_runs WHERE chat=?').run(chat) },
    }
  }

  verify() {
    const row = this.db.prepare('PRAGMA quick_check').get() as { quick_check: string }
    if (row.quick_check !== 'ok') throw new Error('数据库完整性检查失败。')
  }

  private transaction<T>(work: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try { this.db.exec('ROLLBACK') } catch { /* SQLite may already have rolled back on I/O failure. */ }
      throw error
    }
  }

  private migrate(root: string) {
    this.db.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, payload TEXT NOT NULL);' +
      'CREATE INDEX recent ON conversations(updated DESC);' +
      'CREATE TABLE messages (chat TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,' +
      ' seq INTEGER NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(chat, seq), UNIQUE(chat, id));')
    const index = join(root, 'index.json')
    if (existsSync(index) || existsSync(index + '.bak')) {
      const insert = this.db.prepare('INSERT INTO conversations VALUES(?,?,?)')
      const append = this.db.prepare('INSERT INTO messages VALUES(?,?,?,?)')
      for (const item of readLegacy<ConvMeta>(index)) {
        const meta = normalize(item)
        insert.run(meta.id, meta.updatedAt, JSON.stringify(meta))
        const messages = readLegacy<StoredMessage>(join(root, 'conversations', meta.id + '.json'))
        messages.forEach((msg, i) => append.run(meta.id, i, msg.id, this.encode(msg, false)))
        if (JSON.stringify(this.load(meta.id)) !== JSON.stringify(messages)) {
          throw new Error('历史消息校验失败：' + meta.id)
        }
      }
    } else {
      const dir = join(root, 'conversations')
      if (existsSync(dir) && readdirSync(dir).some(file => /\.json(\.bak)?$/i.test(file))) {
        throw new Error('发现历史消息但缺少对话索引，请恢复 index.json 后重试。')
      }
    }
    this.db.exec('PRAGMA user_version=1')
  }

  private encode(msg: StoredMessage, pack = true) {
    if (typeof msg.id !== 'string' || !msg.id || typeof msg.content !== 'string' ||
        typeof msg.role !== 'string') throw new Error('无效的对话消息。')
    return JSON.stringify(pack ? packImages(this.root, msg) : msg)
  }

  search(terms: string[]) { return findMessages(this.db, terms) }

  list() {
    return this.db.prepare('SELECT payload FROM conversations ORDER BY updated DESC, rowid DESC').all().map(decode<ConvMeta>)
  }

  meta(id: string) {
    const row = this.db.prepare('SELECT payload FROM conversations WHERE id=?').get(id)
    return row ? decode<ConvMeta>(row) : null
  }

  load(id: string) {
    checkId(id)
    return this.db.prepare('SELECT payload FROM messages WHERE chat=? ORDER BY seq').all(id).map(row => unpackImages(this.root, decode<StoredMessage>(row)))
  }

  private position(id: string, message: string) {
    const row = this.db.prepare('SELECT seq FROM messages WHERE chat=? AND id=?').get(id, message) as { seq: number } | undefined
    if (!row) throw new Error('无法确认历史记录边界，请重新打开对话。')
    return row.seq
  }

  page(id: string, before?: string, target?: string) {
    checkId(id)
    const end = before ? this.position(id, before) :
      (this.db.prepare('SELECT COALESCE(MAX(seq)+1,0) AS n FROM messages WHERE chat=?').get(id) as { n: number }).n
    const start = target ? Math.floor(this.position(id, target) / BATCH) * BATCH : Math.max(0, end - BATCH)
    const rows = this.db.prepare('SELECT payload FROM messages WHERE chat=? AND seq>=? AND seq<? ORDER BY seq').all(id, start, end)
    return { messages: rows.map(row => unpackImages(this.root, decode<StoredMessage>(row))), hasOlder: start > 0 }
  }

  // A page owns only the suffix beginning at "before". Never truncate the unseen prefix.
  save(item: ConvMeta, changes: StoredMessage[], before?: string, patch?: MessagePatch) {
    const meta = normalize(item)
    this.transaction(() => {
      const start = before ? this.position(meta.id, before) : 0
      this.db.prepare('INSERT INTO conversations VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated, payload=excluded.payload WHERE payload<>excluded.payload')
        .run(meta.id, meta.updatedAt, JSON.stringify(meta))
      if (new Set(changes.map(m => m.id)).size !== changes.length) throw new Error('消息 ID 重复。')
      if (patch) {
        const { retained, anchor, editCount } = patch
        if (!Number.isSafeInteger(retained) || retained < 1 || !Number.isSafeInteger(editCount) ||
            editCount < 0 || editCount > changes.length || this.position(meta.id, anchor) !== start + retained - 1) {
          throw new Error('消息顺序已变化，请重试保存。')
        }
        const end = start + retained
        const edit = this.db.prepare('UPDATE messages SET payload=? WHERE chat=? AND id=? AND seq>=? AND seq<?')
        for (const msg of changes.slice(0, editCount)) {
          if (!edit.run(this.encode(msg), meta.id, msg.id, start, end).changes) throw new Error('找不到待更新的消息。')
        }
        this.replaceTail(meta.id, end, changes.slice(editCount))
        return
      }

      // Full snapshots are used on first save, page changes and retry after failure.
      const current = this.db.prepare('SELECT id FROM messages WHERE chat=? AND seq>=? ORDER BY seq').all(meta.id, start) as { id: string }[]
      // An unloaded renderer has only metadata. Clearing history requires an explicit delete.
      if (current.length && !changes.length) throw new Error('拒绝用空消息覆盖已有对话，请重新加载对话。')
      const edit = this.db.prepare('UPDATE messages SET payload=? WHERE chat=? AND seq=? AND payload<>?')
      let common = 0
      while (common < changes.length && current[common]?.id === changes[common].id) {
        const body = this.encode(changes[common])
        edit.run(body, meta.id, start + common, body)
        common++
      }
      this.replaceTail(meta.id, start + common, changes.slice(common))
    })
  }

  private replaceTail(id: string, from: number, messages: StoredMessage[]) {
    this.db.prepare('DELETE FROM messages WHERE chat=? AND seq>=?').run(id, from)
    const append = this.db.prepare('INSERT INTO messages VALUES(?,?,?,?)')
    messages.forEach((msg, i) => append.run(id, from + i, msg.id, this.encode(msg)))
  }

  update(item: ConvMeta) {
    const meta = normalize(item)
    this.db.prepare('UPDATE conversations SET updated=?, payload=? WHERE id=?').run(meta.updatedAt, JSON.stringify(meta), meta.id)
  }

  detachAgent(id: string) {
    this.transaction(() => {
      for (const meta of this.list()) {
        if (meta.agentProfileId === id) this.update({ ...meta, agentProfileId: null, updatedAt: Date.now() })
      }
    })
  }

  delete(id: string) {
    this.db.prepare('DELETE FROM conversations WHERE id=?').run(id)
  }
}
