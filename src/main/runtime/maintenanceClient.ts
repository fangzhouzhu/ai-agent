import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import type { Match } from '../database/search'
import type { ConvMeta } from '../storage'
import { dataRoot } from './dataLocation'
import { trackShutdownWork } from './shutdown'

export type SearchRows = { hits: Match[]; metas: ConvMeta[] }

function execute<T>(job: { terms: string[] } | { path: string }) {
  return trackShutdownWork(() => new Promise<T>((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'maintenance.js'), { workerData: { root: dataRoot(), ...job } })
    let result: T
    worker.once('message', value => { result = value })
    worker.once('error', reject)
    worker.once('exit', code => code ? reject(new Error('后台读取失败：' + code)) : resolve(result))
  }))
}

export const backupInWorker = (path: string) => execute<void>({ path })
let queue = Promise.resolve()
export function searchInWorker(terms: string[], cancelled: () => boolean) {
  const next = queue.then(() => cancelled() ? { hits: [], metas: [] } : execute<SearchRows>({ terms }))
  queue = next.then(() => {}, () => {})
  return next
}
