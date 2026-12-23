import { literalAnswer } from '../../shared/literalAnswer'
export { literalAnswer }

// Planner controls must be consecutive, at the start of the planner response.
// Never scan examples, user material or subsequent lines for strategy hints.
export function parsePlan(raw: string) {
  const lines = raw.trim().split(/\r?\n/)
  const domains = /^TASK_DOMAINS:[ \t]*(.*)$/i.exec(lines[0])
  if (domains) lines.shift()
  const mode = /^TASK_MODE:[ \t]*(response|research|action)[ \t]*$/i.exec(lines[0])
  if (mode) lines.shift()
  return {
    domains: domains?.[1].split(/[,，\s]+/) ?? [],
    mode: mode?.[1].toLowerCase() as 'response' | 'research' | 'action' | undefined,
    plan: lines.join('\n').trim(),
  }
}

export function checkTaskText(prompt: string, result: string) {
  const checks: { ok: boolean; message: string }[] = []
  const check = (ok: boolean, message: string) => checks.push({ ok, message })
  const literal = literalAnswer(prompt)
  const body = result.replace(/\r\n/g, '\n')
  if (literal !== undefined) {
    check(body === literal, '逐字输出必须与原始请求一致（含换行和空格）')
    return checks
  }
  const exact = /(?:^|[，,。；;\n])\s*(?:请)?(?:只|仅)(?:输出|回复|返回)\s*[「“"]([^」”"]+)[」”"]\s*[。！!]?$/.exec(prompt)
  if (exact) check(body === exact[1], '只允许输出指定文本')
  const count = /(?:只|仅|严格|恰好|共)?(?:输出|返回|回复|写出)\s*(\d{1,4}|[一二两三四五六七八九十])\s*行(?:[，,。；;！!\s]|$)/.exec(prompt)?.[1]
  if (count) {
    const expected = Number(count) || '零一二三四五六七八九十'.indexOf(count.replace('两','二'))
    check(body.trim().split('\n').length === expected, '要求输出 ' + expected + ' 行')
  }
  if (/(?:只|仅)(?:输出|返回|回复)(?:一个|合法的?|有效的?|纯|\s)*JSON(?!\s*文件)/i.test(prompt)) {
    let valid = true
    try { JSON.parse(body) } catch { valid = false }
    check(valid, '要求返回可解析的纯 JSON')
  }
  if (/(?:只|仅)(?:输出|返回|回复)(?:一个)?数字(?:[。！!，,]|$)/.test(prompt))
    check(/^[+-]?\d+(?:\.\d+)?$/.test(body.trim()), '要求仅返回数字')
  return checks
}
