const prefix = String.raw`[|｜]\s*[|｜]\s*DSML\s*[|｜]\s*[|｜]\s*`
const open = String.raw`<\s*${prefix}`
const close = String.raw`<\s*/\s*${prefix}`
const envelope = new RegExp(String.raw`${open}(calls|function_calls)\s*>([\s\S]*?)${close}\1\s*>`, 'gi')
const marker = new RegExp(String.raw`<\s*/?\s*${prefix}(?:function_calls|calls|invoke|parameter)\b`, 'i')
const markdownFence = /^ {0,3}(`{3,}|~{3,})[^\r\n]*\r?\n(?:[\s\S]*?^ {0,3}\1[ \t]*(?:\r?\n|$)|[\s\S]*$)/gm

function markupStart(text: string) {
  const first = text.search(marker)
  if (first === -1) return -1
  const fences = [...text.matchAll(markdownFence)]
  if (!fences.length) return first
  const markers = text.matchAll(new RegExp(marker.source, 'gi'))
  for (const match of markers) {
    const start = match.index!
    if (!fences.some(fence => start >= fence.index! && start < fence.index! + fence[0].length)) return start
  }
  return -1
}

export function stripProjectToolMarkup(text: string): string {
  const start = markupStart(text)
  if (start === -1) return text
  const end = text.slice(start).replace(envelope, '')
  const remaining = end.search(marker)
  return remaining === -1 ? text.slice(0, start) + end : (text.slice(0, start) + end.slice(0, remaining)).trimEnd()
}

export function parseProjectToolMarkup(text: string) {
  const start = markupStart(text)
  if (start === -1) return null
  const content = stripProjectToolMarkup(text).trim()
  const payload = text.slice(start)
  const blocks = [...payload.matchAll(envelope)]
  const block = blocks[0]
  // Recognize a single trailing envelope outside Markdown code. Quoted examples
  // and incomplete batches must never become calls.
  if (blocks.length !== 1 || block.index !== 0 || payload.slice(block[0].length).trim()) return { content, calls: [] }

  const invoke = new RegExp(String.raw`${open}invoke\s+name="([\w-]+)"\s*>([\s\S]*?)${close}invoke\s*>`, 'gi')
  const parameter = new RegExp(String.raw`${open}parameter\s+name="([\w-]+)"\s+string="(true|false)"\s*>([\s\S]*?)${close}parameter\s*>`, 'gi')
  const calls: { name: string; args: Record<string, unknown> }[] = []
  if (block[2].replace(invoke, '').trim()) return { content, calls }
  for (const [, name, body] of block[2].matchAll(invoke)) {
    if (calls.length >= 32 || body.replace(parameter, '').trim()) return { content, calls: [] }
    const args = new Map<string, unknown>()
    try {
      for (const [, key, string, value] of body.matchAll(parameter)) {
        if (args.has(key) || marker.test(value)) return { content, calls: [] }
        args.set(key, string === 'true' ? value : JSON.parse(value))
      }
    } catch {
      return { content, calls: [] }
    }
    calls.push({ name, args: Object.fromEntries(args) })
  }
  return { content, calls }
}
