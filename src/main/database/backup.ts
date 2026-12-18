import * as fs from 'node:fs'
import { join } from 'node:path'
import { ConversationStore, DATABASE_NAME } from './conversations'
import type { BackupFileEntry } from '../storage'

function* walkFilesRecursively(rootDir: string, currentDir: string): Generator<BackupFileEntry> {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });

  for (const entry of entries) {
    // Export the committed database as portable v1 JSON, never stale originals or WAL sidecars.
    if (currentDir === rootDir && (entry.name === 'conversations' || /^index\.json(\.bak)?$/i.test(entry.name) ||
      entry.name.startsWith(DATABASE_NAME))) continue;
    // Portable conversations already include their live image data. Do not export
    // orphaned objects or duplicate every image into the same backup.
    if (currentDir === join(rootDir, 'images') && entry.name === 'objects') continue;
    const absolutePath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      yield* walkFilesRecursively(rootDir, absolutePath);
      continue;
    }

    if (!entry.isFile()) continue;

    // Previous settings revisions also contain credentials. Never export them.
    if (entry.name.startsWith('settings.json.')) continue;

    const relativePath = absolutePath
      .slice(rootDir.length)
      .replace(/^[\\/]+/, "")
      .replace(/\\/g, "/");
    let bytes = fs.readFileSync(absolutePath);
    if (entry.name === 'settings.json') {
      const settings = JSON.parse(bytes.toString('utf8'));
      const redact = (value: any): void => {
        if (!value || typeof value !== 'object') return;
        for (const key of Object.keys(value)) {
          if (/^(apiKey|token|qrcode|qrContent)$/i.test(key)) delete value[key];
          else redact(value[key]);
        }
      };
      redact(settings);
      // Binding state is invalid without its token after a restore.
      if (settings.wechatBot) settings.wechatBot = { enabled: false, status: 'unbound' };
      bytes = Buffer.from(JSON.stringify(settings, null, 2));
    }
    const dataBase64 = bytes.toString("base64");
    yield { relativePath, dataBase64 };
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
  yield* walkFilesRecursively(root, root)
}

export async function writeBackup(root: string, path: string, store: ConversationStore) {
  const file = await fs.promises.open(path, 'wx', 0o600)
  try {
    await file.writeFile('{"version":1,"appName":"centibot","createdAt":' + Date.now() + ',"files":[')
    let first = true
    for (const entry of snapshotEntries(root, store)) {
      await file.writeFile((first ? '' : ',') + JSON.stringify(entry))
      first = false
    }
    await file.writeFile(']}')
    await file.sync()
  } finally { await file.close() }
}
