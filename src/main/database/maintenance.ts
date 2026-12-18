import { parentPort, workerData } from 'node:worker_threads'
import { ConversationStore } from './conversations'
import { writeBackup } from './backup'

async function run() {
  const { root, terms, path } = workerData
  const db = new ConversationStore(root, true)
  try {
    if (terms) parentPort!.postMessage({ hits: db.search(terms), metas: db.list() })
    else await writeBackup(root, path, db)
  } finally { db.close() }
}
void run().catch(error => { throw error })
