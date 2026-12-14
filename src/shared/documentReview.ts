import type { DiffLine } from './codeChanges'
import { compareTextLines } from './lineDiff'

export type ReviewVersion = 'before' | 'after'
export type ReviewDocument = { name: string; text: string }
export const REVIEW_VERSION_LABELS = { before: '旧版', after: '新版' }
export const REVIEW_ALIGNMENT_NOTICE = '差异区间较大，按整段列出两版原文。区间内可能含有相同的行。'

export function normalizeReviewText(text: string) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '')
}

export function reviewDocuments(before: ReviewDocument, after: ReviewDocument) {
  const { lines, exactAlignment } = compareTextLines(before.text, after.text)
  const changes: DiffLine[] = []
  let added = 0
  let removed = 0
  for (const line of lines) {
    if (line.kind === 'context') continue
    changes.push(line)
    if (line.kind === 'added') added++
    else removed++
  }
  return { before: before.name, after: after.name, changes, added, removed, exactAlignment }
}

export type DocumentReview = ReturnType<typeof reviewDocuments>

function escapeMarkdown(text: string) {
  return text.replace(/[\r\n]+/g, ' ').replace(/[&<>|\\`*_{}\[\]()#!~]/g, character => `&#${character.charCodeAt(0)};`)
}

export function formatReviewReport(review: DocumentReview) {
  const header = [
    '# 文档核对',
    '',
    `- 旧版：${escapeMarkdown(review.before)}`,
    `- 新版：${escapeMarkdown(review.after)}`,
    '- 范围：提取的文本。原文行号按提取后的文本计算。',
    '',
  ]
  if (!review.changes.length) return [...header, '提取的文本一致。', ''].join('\n')
  if (review.exactAlignment) header.push(`新增 ${review.added} 行，删除 ${review.removed} 行。`)
  else header.push(REVIEW_ALIGNMENT_NOTICE)
  return [
    ...header,
    '',
    '| 变动 | 版本 | 原文行 | 原文 |',
    '| --- | --- | ---: | --- |',
    ...review.changes.map(line => line.kind === 'added'
      ? `| ${review.exactAlignment ? '新增' : '待核对'} | 新版 | ${line.newLine} | ${escapeMarkdown(line.text) || '（空行）'} |`
      : `| ${review.exactAlignment ? '删除' : '待核对'} | 旧版 | ${line.oldLine} | ${escapeMarkdown(line.text) || '（空行）'} |`),
    '',
  ].join('\n')
}
