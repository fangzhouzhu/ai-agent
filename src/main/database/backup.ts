import * as fs from 'node:fs'
import { join } from 'node:path'
import { ConversationStore, DATABASE_NAME } from './conversations'
import type { BackupFileEntry } from '../storage'

// Enumerate the same non-database data for all formats. Native backups also
// need the image objects referenced by the SQLite message payloads.
export function* backupFiles(root: string, dir = root): Generator<{ name: string; path: string; sanitized?: Buffer }> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (dir === root && (entry.name === 'conversations' || /^index\.json(\.bak)?$/i.test(entry.name) ||
      entry.name.startsWith(DATABASE_NAME))) continue
    if (entry.name.startsWith('settings.json.') || entry.name.endsWith('.tmp')) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      yield* backupFiles(root, path)
      continue
    }
    if (!entry.isFile()) continue
    const name = path.slice(root.length + 1).replace(/\\/g, '/')
    if (entry.name !== 'settings.json') {
      yield { name, path }
      continue
    }
    const settings = JSON.parse(fs.readFileSync(path, 'utf8'), (key, value) =>
      /^(apiKey|token|qrcode|qrContent)$/i.test(key) ? undefined : value)
    if (settings.wechatBot) settings.wechatBot = { enabled: false, status: 'unbound' }
    yield { name, path, sanitized: Buffer.from(JSON.stringify(settings, null, 2)) }
  }
}

export function* snapshotEntries(root: string, store: ConversationStore) {
  const entry = (relativePath: string, data: unknown) => ({
    relativePath, dataBase64: Buffer.from(JSON.stringify(data)).toString('base64'),
  })
  const metas = store.list()
  yield entry('index.json', metas)
  for (const meta of metas) {
    const messages = store.load(meta.id)
    for (const message of messages) {
      for (const attachment of message.attachments ?? []) {
        if (attachment.dataUrl) delete attachment.filePath
      }
    }
    yield entry('conversations/' + meta.id + '.json', messages)
  }
  for (const { name, path, sanitized } of backupFiles(root)) {
    if (!name.startsWith('images/objects/')) yield { relativePath: name, dataBase64: (sanitized ?? fs.readFileSync(path)).toString('base64') }
  }
}
