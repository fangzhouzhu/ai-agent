import type { ChatExportFormat } from '../../shared/storageSettings'
import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import type { Match } from '../database/search'
import type { ConvMeta } from '../storage'
import { dataRoot } from './dataLocation'
import { trackShutdownWork } from './shutdown'

export type SearchRows = { hits: Match[]; metas: ConvMeta[] }

function execute<T>(job: { terms: string[] } | { path: string; format: 'sqlite' | 'zip' | ChatExportFormat; conversationId?: string } | { path: string; staging: string }) {
  return trackShutdownWork(() => new Promise<T>((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'maintenance.js'), { workerData: { root: dataRoot(), ...job } })
    let result: T | undefined
    worker.once('message', value => { result = value })
    worker.once('error', reject)
    worker.once('exit', code => {
      if (code) reject(new Error('后台操作失败，退出码 ' + code))
      else if (result === undefined) reject(new Error('后台操作未返回结果，请重试。'))
      else resolve(result)
    })
  }))
}

export const backupInWorker = (path: string, format: 'sqlite' | 'zip' = 'sqlite') => execute<number>({ path, format })
export const exportInWorker = (path: string, format: ChatExportFormat, conversationId?: string) => execute<number>({ path, format, conversationId })
export const restoreInWorker = (path: string, staging: string) => execute<number>({ path, staging })
let queue = Promise.resolve()
export function searchInWorker(terms: string[], cancelled: () => boolean) {
  const next = queue.then(() => cancelled() ? { hits: [], metas: [] } : execute<SearchRows>({ terms }))
  queue = next.then(() => {}, () => {})
  return next
}
