import { createHash } from 'node:crypto'

export function fingerprint(name: string, args: unknown) {
  const canonical = JSON.stringify(args, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash('sha256').update(name + '\n' + canonical).digest('hex');
}

// Scope counts to a single response. Never retry a tool on behalf of the model.
export function createToolGuard(options: { repeatableTools?: readonly string[] } = {}) {
  const counts = new Map<string, number>()
  const repeatableTools = new Set(options.repeatableTools ?? [])
  return (name: string, args: unknown) => {
    if (repeatableTools.has(name)) return
    const key = fingerprint(name, args)
    const count = (counts.get(key) ?? 0) + 1
    if (count > 2) throw new Error('已停止重复调用 ' + name + '。请核对前两次的执行结果后再继续。')
    counts.set(key, count)
  }
}
