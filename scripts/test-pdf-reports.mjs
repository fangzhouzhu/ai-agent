import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-pdf-reports-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const { createReportHtml } = createTsLoader()('src/main/runtime/reportTemplate.ts')

test('Markdown renders semantic tables and rich text, with one report title', () => {
  const report = createReportHtml('报告标题', '# 报告标题\n\n## 主要结论\n\n**已经核实**，保留 *不确定性* 与 `代码`。\n\n| 项目 | 状态 |\n| --- | --- |\n| 资料 | 已取得 |\n\n> 尚需进一步核验。\n\n1. 核验日期\n2. [原文来源](https://example.org/source)')
  assert.equal(report.landscape, false)
  for (const fragment of ['<table>', '<thead>', '<td>资料</td>', '<strong>已经核实</strong>', '<em>不确定性</em>', '<code>代码</code>', '<blockquote>', '<ol>', 'href="https://example.org/source"']) assert.ok(report.html.includes(fragment), fragment)
  assert.equal((report.html.match(/>报告标题<\/h1>/g) || []).length, 1)
  assert.ok(!report.html.includes('| --- |'))
})

test('wide tables switch orientation; escaped pipes remain inside their cells', () => {
  const report = createReportHtml('宽表', '| A | B | C | D | E | F |\n|---|---|---|---|---|---|\n| a\\|b | 2 | 3 | 4 | 5 | 6 |')
  assert.equal(report.landscape, true)
  assert.ok(report.html.includes('<td>a|b</td>'))
})

test('untrusted report content cannot run HTML or load local and remote resources', () => {
  const { html } = createReportHtml('<script>title</script>', '<script>alert(1)</script>\n\n![图片](https://example.org/tracker.png)\n\n[本地文件](file:///C:/secret.txt) [脚本](javascript:alert(1)) [原文](https://example.org)')
  assert.ok(!html.includes('<script>'))
  assert.ok(!html.includes('<img'))
  assert.ok(!html.includes('href="file:'))
  assert.ok(!html.includes('href="javascript:'))
  assert.ok(html.includes('href="https://example.org"'))
  assert.ok(html.includes("default-src 'none'"))
})

test('PDF output is written only after successful rendering', async () => {
  let fail = false
  const { generatePdfTool } = createTsLoader({
    './policy': { ensureWritableTarget() {}, getDefaultArtifactDir: () => root },
    '../runtime/pdfReport': { renderPdfReport: async (title, content) => {
      assert.equal(title, '报告'); assert.equal(content, '**正文**')
      if (fail) throw new Error('fixture print failure')
      return Buffer.from('complete PDF fixture')
    } },
  })('src/main/tools/reportTools.ts')
  const filePath = path.join(root, 'report.pdf')
  assert.equal(await generatePdfTool.invoke({ filePath, title: '报告', content: '**正文**' }), `PDF 已生成：${filePath}`)
  fail = true
  for (const target of [filePath, path.join(root, 'missing.pdf')]) {
    assert.match(await generatePdfTool.invoke({ filePath: target, title: '报告', content: '**正文**' }), /生成 PDF 失败：fixture print failure/)
  }
  assert.equal(fs.readFileSync(filePath, 'utf8'), 'complete PDF fixture')
  assert.equal(fs.existsSync(path.join(root, 'missing.pdf')), false)
})

test('hidden print window is isolated and destroyed after success or failure', async () => {
  for (const fail of [false, true]) {
    let destroyed = false
    let printOptions
    class Window {
      constructor(options) {
        assert.equal(options.show, false)
        assert.equal(options.webPreferences.javascript, false)
        assert.equal(options.webPreferences.nodeIntegration, false)
        assert.equal(options.webPreferences.sandbox, true)
        this.webContents = {
          setWindowOpenHandler: handler => assert.equal(handler().action, 'deny'),
          on() {},
          printToPDF: async options => { printOptions = options; if (fail) throw new Error('print failed'); return Buffer.from('pdf') },
        }
      }
      async loadURL(url) { assert.ok(url.startsWith('data:text/html;')) }
      isDestroyed() { return destroyed }
      destroy() { destroyed = true }
    }
    const { renderPdfReport } = createTsLoader({ electron: { BrowserWindow: Window } })('src/main/runtime/pdfReport.ts')
    if (fail) await assert.rejects(renderPdfReport('测试', '正文'), /print failed/)
    else assert.equal((await renderPdfReport('测试', '正文')).toString(), 'pdf')
    assert.equal(destroyed, true)
    assert.equal(printOptions.printBackground, true)
    assert.equal(printOptions.pageSize, 'A4')
  }
})
