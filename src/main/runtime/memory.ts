import { app } from 'electron'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { MemoryNote, MemorySettings } from '../../shared/memory'
import { atomicWriteJsonSync, readJsonWithBackup } from './persistence'
import { getProject } from './projects'
import { isRestorePending } from '../storage'

type Store = {
  personal?: MemoryNote
  projects: Record<string, Pick<MemorySettings, 'project' | 'kbIds'>>
}
const file = () => join(app.getPath('userData'), 'ai-agent', 'memory.json')
const read = () => readJsonWithBackup<Store>(file(), { projects: {} })
const key = (id: string) => createHash('sha256').update(JSON.stringify([id, getProject(id).root])).digest('hex')
const blank = () => ({ enabled: false, text: '' })
function validate(note: MemoryNote) {
  if (typeof note?.text !== 'string' || note.text.length > 4000 || typeof note.enabled !== 'boolean') throw new Error('记忆内容无效或超过 4000 字。')
  return { text: note.text.trim(), enabled: note.enabled && !!note.text.trim() }
}

export function loadMemory(id?: string): MemorySettings {
  const store = read()
  const local = id ? store.projects[key(id)] : undefined
  return { personal: store.personal ?? blank(), project: local?.project ?? blank(), kbIds: local?.kbIds ?? [] }
}

export function saveMemory(id: string | undefined, value: MemorySettings) {
  if (isRestorePending()) throw new Error('请先重启应用。')
  const store = read()
  store.personal = validate(value.personal)
  if (id) {
    if (!Array.isArray(value.kbIds) || value.kbIds.length > 30 || value.kbIds.some(k => typeof k !== 'string' || !k || k.length > 160)) throw new Error('知识库选择无效。')
    store.projects[key(id)] = { project: validate(value.project), kbIds: [...new Set(value.kbIds)] }
  }
  atomicWriteJsonSync(file(), JSON.stringify(store))
  return loadMemory(id)
}

export function memoryPrompt(value: MemorySettings) {
  return [value.personal.enabled && '个人偏好：' + value.personal.text, value.project.enabled && '当前项目约定：' + value.project.text]
    .filter(Boolean).join('\n')
}
