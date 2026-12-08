import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import pdfParse from 'pdf-parse/lib/pdf-parse.js'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-pdf-reports-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
function generator(font, extra = {}) {
  return createTsLoader({
    './policy': { ensureWritableTarget() {}, getDefaultArtifactDir: () => root },
    fs: { ...fs, existsSync: target => target === font && fs.existsSync(target) },
    ...extra,
  }, { __dirname: path.resolve('src/main/tools') })('src/main/tools/reportTools.ts').generatePdfTool
}

for (const font of ['C:\\Windows\\Fonts\\msyh.ttc', 'C:\\Windows\\Fonts\\simsun.ttc', 'C:\\Windows\\Fonts\\simhei.ttf']) {
  test(`Chinese report embeds a concrete font and numbers every page: ${font}`, { skip: !fs.existsSync(font) }, async () => {
    const filePath = path.join(root, `${path.basename(font)}.pdf`)
    const result = await generator(font).invoke({ filePath, title: '中文报告验证', content:
      '# 执行摘要\n' + Array.from({ length: 120 }, (_, i) => `第${i + 1}条资料：这是用于验证中文字体、自动分页与报告输出的内容。`).join('\n') })
    assert.equal(result, `PDF 已生成：${filePath}`)
    const parsed = await pdfParse(new Uint8Array(fs.readFileSync(filePath)))
    assert.ok(parsed.numpages > 1)
    assert.match(parsed.text, /中文报告验证/)
    assert.match(parsed.text, /第120条资料/)
    const footers = [...parsed.text.matchAll(/第\s*(\d+)\s*\/\s*(\d+)\s*页/g)]
    assert.equal(footers.length, parsed.numpages, 'no blank footer-only pages')
    assert.deepEqual(footers.map(match => Number(match[1])), Array.from({ length: parsed.numpages }, (_, i) => i + 1))
    assert.ok(footers.every(match => Number(match[2]) === parsed.numpages))
    if (process.env.PDF_REPORT_PREVIEW && font.endsWith('msyh.ttc')) fs.copyFileSync(filePath, process.env.PDF_REPORT_PREVIEW)
  })
}

test('English report works without a system CJK font', async () => {
  const filePath = path.join(root, 'english.pdf')
  assert.match(await generator(null).invoke({ filePath, title: 'Report', content: 'Completed successfully.' }), /^PDF 已生成/)
  const parsed = await pdfParse(new Uint8Array(fs.readFileSync(filePath)))
  assert.equal(parsed.numpages, 1)
  assert.match(parsed.text, /Completed successfully/)
})

test('font encoding failure preserves an existing output and leaves no new partial PDF', async () => {
  class BrokenFontDocument extends PDFDocument {
    registerFont() { throw new Error('fixture font failure') }
  }
  // Expose a candidate so the actual generation path attempts font registration.
  const generate = createTsLoader({
    './policy': { ensureWritableTarget() {}, getDefaultArtifactDir: () => root },
    fs: { ...fs, existsSync: () => true }, pdfkit: BrokenFontDocument,
  }, { __dirname: path.resolve('src/main/tools') })('src/main/tools/reportTools.ts').generatePdfTool
  for (const exists of [false, true]) {
    const filePath = path.join(root, `failure-${exists}.pdf`)
    if (exists) fs.writeFileSync(filePath, 'original report')
    assert.match(await generate.invoke({ filePath, title: '报告', content: '正文' }), /生成 PDF 失败：fixture font failure/)
    if (exists) assert.equal(fs.readFileSync(filePath, 'utf8'), 'original report')
    else assert.equal(fs.existsSync(filePath), false)
  }
})
