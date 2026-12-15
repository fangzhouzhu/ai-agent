import { createHash } from 'node:crypto'

// Scope counts to a single response. Never retry a tool on behalf of the model.
export function createToolGuard() {
  const counts = new Map<string, number>()
  return (name: string, args: unknown) => {
    const canonical = JSON.stringify(args, (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)
    const key = createHash('sha256').update(name + '\n' + canonical).digest('hex')
    const count = (counts.get(key) ?? 0) + 1
    if (count > 2) throw new Error('已停止重复调用 ' + name + '。请核对前两次的执行结果后再继续。')
    counts.set(key, count)
  }
}
