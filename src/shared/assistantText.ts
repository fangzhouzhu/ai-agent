export const truncatedReplyNotice = '输出已截断，已保留收到的正文。'
export type ReplyError = { message: string; retryWithoutTools: boolean }
const truncatedReplySuffix = '\n\n' + truncatedReplyNotice

export function markTruncatedReply(text: string): string {
  return text + truncatedReplySuffix
}

export function splitTruncatedReply(text: string): { text: string; truncated: boolean } {
  const truncated = text.endsWith(truncatedReplySuffix)
  return { text: truncated ? text.slice(0, -truncatedReplySuffix.length) : text, truncated }
}

export function stripPrivateReasoning(text: string): string {
  return text.replace(/<think>[\s\S]*?(?:<\/think>|$)|<\/think>/gi, '')
}

// Keep a possible split tag private until its next characters arrive.
export function stripPendingTag(text: string, tags: string[]): string {
  const start = text.lastIndexOf('<')
  if (start < 0) return text
  const tail = text.slice(start).toLowerCase()
  return tags.some(tag => tag.startsWith(tail) && tag !== tail) ? text.slice(0, start) : text
}

export function createAssistantTextStream(onToken: (token: string) => void) {
  const tags = ['<think>', '</think>', '<tool_call>']
  let raw = ''
  let delivered = 0
  const publish = (final: boolean, truncated = false) => {
    const visible = stripPrivateReasoning(final && !truncated ? raw : stripPendingTag(raw, tags))
      .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi, '')
    const answer = truncated ? markTruncatedReply(visible) : visible
    if (answer.length > delivered) onToken(answer.slice(delivered))
    delivered = answer.length
    return answer
  }
  return {
    visible() {
      return stripPrivateReasoning(stripPendingTag(raw,tags)).replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi,'')
    },
    append(chunk: string) {
      raw += chunk
      publish(false)
    },
    finish(truncated = false) {
      return publish(true, truncated)
    },
  }
}
