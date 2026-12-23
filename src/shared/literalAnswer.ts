// Only whole, unambiguous copying instructions can bypass planning.
export function literalAnswer(prompt: string): string | undefined {
  const text = prompt.trim().replace(/\r\n/g, '\n')
  const unquote = (value: string) => value.trim().replace(/^(?:「([\s\S]*)」|“([\s\S]*)”|"([\s\S]*)")$/, (_, a, b, c) => a ?? b ?? c)
  const lines = /^(?:请)?(?:用|输出)?(?:第一行(?:标题为?|写|输出)?|一行标题)\s*[:：]?\s*([^，,\n]+?)[，,\n]\s*(?:下一|第二)行\s*原样输出[：:\s]*([^\n]+)$/u.exec(text)
  if (lines) return unquote(lines[1]) + '\n' + unquote(lines[2])
  const quoted = /^(?:请)?(?:只|仅)(?:输出|回复|返回)\s*([「“"][\s\S]+[」”"])$/.exec(text)
  if (quoted) return unquote(quoted[1])
  const copy = /^(?:请)?(?:只|仅)?(?:原样|逐字|精确)(?:输出|回复|返回)(?:以下(?:内容|文本))?(?:[ \t]*[：:\n]\s*|\s*(?=[「“"]|TASK_(?:DOMAINS|MODE):|\[COMPLETE\]))([\s\S]+)$/iu.exec(text)
  if (copy) return unquote(copy[1])
}
