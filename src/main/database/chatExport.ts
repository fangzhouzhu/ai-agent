import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { stripPrivateReasoning } from '../../shared/assistantText'
import type { ChatExportFormat } from '../../shared/storageSettings'
import type { ConversationStore } from './conversations'

function heading(text: string) {
  return text.replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}[\]<>#]/g, '\\$&')
}

// Deliberately allow-list visible fields. Never serialize the storage object,
// which also contains tool arguments, file paths, model metadata and prior versions.
export async function exportChats(store: ConversationStore, path: string, format: ChatExportFormat, id?: string) {
  const chats = id ? [store.meta(id)] : store.list()
  if (!chats.length || !chats[0]) throw new Error('没有可导出的会话。')
  function* chunks() {
    const json = format === 'json'
    yield json ? '{"version":1,"conversations":[\n' : '# Sage 聊天记录\n\n'
    for (const [index, chat] of chats.entries()) {
      if (!chat) continue
      const { id, title, createdAt, updatedAt } = chat
      if (json) {
        if (index) yield ',\n'
        yield JSON.stringify({ id, title, createdAt, updatedAt }).slice(0, -1) + ',"messages":[\n'
      } else yield '## ' + heading(title) + '\n\n'
      let first = true
      for (const message of store.messagesForExport(id)) {
        const { role, content, createdAt, attachments, documentAttachments } = message
        if (role !== 'user' && role !== 'assistant') continue
        const text = role === 'assistant' ? stripPrivateReasoning(content) : content
        const names = [...(attachments ?? []), ...(documentAttachments ?? [])].map(file => file.name).filter(Boolean)
        if (json) {
          if (!first) yield ',\n'
          yield JSON.stringify({ id: message.id, role, createdAt, content: text, attachments: names })
        } else {
          const time = createdAt ? ' · ' + new Date(createdAt).toLocaleString('zh-CN') : ''
          yield '### ' + (role === 'user' ? '用户' : '助手') + time + '\n\n' + text + '\n\n'
          if (names.length) yield '附件：' + names.map(heading).join('、') + '\n\n'
        }
        first = false
      }
      if (json) yield ']}'
    }
    if (json) yield '\n]}\n'
  }
  await pipeline(chunks(), createWriteStream(path, { flags: 'wx', mode: 0o600 }))
  return chats.length
}
