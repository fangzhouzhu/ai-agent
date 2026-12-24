import { literalAnswer } from './literalAnswer'
export type ArtifactRequirements = { requireFile: boolean; formats: string[] }

// Only explicit output instructions create file requirements. Mentions of input
// documents and ordinary requests to summarize must remain text-capable.
export function resolveArtifactRequirements(prompt: string): ArtifactRequirements {
  if (literalAnswer(prompt) !== undefined) return { requireFile: false, formats: [] };
  const formats = new Set<string>();
  let requireFile = false;
  for (const clause of prompt.replace(/《[^》\n]*》|“[^”\n]*”|"[^"\n]*"/g, title => title.replace(/[，,。；;！？!?]/g, ' ')).split(/[，,。；;！？!?\n]/)) {
    if (/(?:不要|无需|不用|不必|不需要|禁止).*(?:生成|导出|保存|创建|新建|制作|文件|ppt|pdf)|\b(?:do not|don't|no need to)\b/i.test(clause)) continue;
    const action = /生成|导出|保存|创建|新建|写入|制作|创作|设计|交付|提供|给我|整理成|转换[为成]|转为|做(?:一[个份])?|输出[为成]|\b(?:make|build|generate|export|save|create|write)\b/i.exec(clause);
    if (!action) continue;
    const output = clause.slice(action.index + action[0].length);
    const patterns: Array<[string, RegExp]> = [
      ['pdf', /\bpdf\b/i], ['pptx', /\b(?:pptx?|powerpoint|presentation|slide deck)\b|演示文稿|幻灯片/i],
      ['md', /\bmarkdown\b|\bmd\b/i], ['txt', /\btxt\b|文本文件/i],
      ['json', /\bjson\b/i], ['csv', /\bcsv\b/i],
      ['docx', /\b(?:word|docx)\b/i], ['xlsx', /\b(?:excel|xlsx)\b/i],
    ];
    for (const [format, pattern] of patterns) if (pattern.test(output)) formats.add(format);
    if (/文件|附件|\bfile\b/i.test(output)) requireFile = true;
  }
  if (/(?:只要|仅需|只需|仅输出|只输出).{0,10}(?:文案|大纲|提示词|讲稿)|(?:pptx?|演示文稿)(?:的)?(?:大纲|提示词|制作教程|生成工具|生成器|模板代码)|(?:不要|无需|不用).{0,5}(?:生成文件|导出文件)|(?:outline|prompt) for (?:a )?(?:presentation|powerpoint)/i.test(prompt)
    && !/(?:另|并|同时|然后).{0,8}(?:导出|生成|制作).{0,6}(?:ppt|演示文稿)/i.test(prompt)) formats.delete('pptx')
  return { requireFile: requireFile || formats.size > 0, formats: [...formats] };
}


export function deckIntent(prompt: string) {
  const { formats } = resolveArtifactRequirements(prompt)
  return formats.length === 1 && formats[0] === 'pptx'
}

export function slideCount(prompt: string) {
  const normalized = prompt.normalize('NFKC')
  const count = /(?:^|[^第\d一二三四五六七八九十])(\d{1,4}|[一二两三四五六七八九十]{1,3})\s*(?:页|张幻灯片|[- ]?slides?\b)/i.exec(normalized)?.[1]
  if (!count) return undefined
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s.replace('两', '二'))
  const [tens, units] = count.split('十')
  return Number(count) || (units === undefined ? digit(tens) : 10 * (tens ? digit(tens) : 1) + (units ? digit(units) : 0))
}
