import { parentPort, workerData } from 'node:worker_threads'
import { ConversationStore } from './conversations'
import { writeBackup, writeZip, unpackBackup } from './nativeBackup'
import { exportChats } from './chatExport'

async function run() {
  const { root, terms, path, format, conversationId, staging } = workerData
  if (staging) return unpackBackup(path, staging)
  const db = new ConversationStore(root, true)
  try {
    if (terms) return { hits: db.search(terms), metas: db.list() }
    if (format === 'zip') return await writeZip(root, path, db)
    if (format === 'sqlite') return await writeBackup(root, path, db)
    if (format === 'json' || format === 'md') return await exportChats(db, path, format, conversationId)
    throw new Error('不支持的文件格式。')
  } finally { db.close() }
}
void run().then(result => parentPort!.postMessage(result)).catch(error => { throw error })
