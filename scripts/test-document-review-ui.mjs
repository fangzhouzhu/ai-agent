import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import electron from 'electron'
import JSZip from 'jszip'
import PDFDocument from 'pdfkit'

const main = path.resolve('out/main/index.js')
assert.ok(fs.existsSync(main), 'Run npm run build before testing the desktop app')
const temporary = await fsp.mkdtemp(path.join(os.tmpdir(), 'centibot-review-'))
const before = path.join(temporary, 'before.docx')
const after = path.join(temporary, 'after.md')
const pdf = path.join(temporary, 'after.pdf')
const empty = path.join(temporary, 'empty.txt')
const report = path.join(temporary, 'report.md')
const launcher = path.join(temporary, 'launch.cjs')

try {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>标题</w:t></w:r></w:p><w:p><w:r><w:t>原价 10 元</w:t></w:r></w:p></w:body></w:document>')
  await fsp.writeFile(before, await zip.generateAsync({ type: 'nodebuffer' }))
  await fsp.writeFile(after, '标题\r\n\r\n新价 20 元 | 含税\r\n')
  await fsp.writeFile(empty, '')
  const pdfDocument = new PDFDocument()
  const pdfOutput = pdfDocument.pipe(fs.createWriteStream(pdf))
  pdfDocument.text('New price 20 dollars')
  pdfDocument.end()
  await finished(pdfOutput)

  await fsp.writeFile(launcher, `
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { Server } = require('node:net')
const { app, dialog } = require('electron')
const { main, temporary, before, after, pdf, empty, report } = ${JSON.stringify({ main, temporary, before, after, pdf, empty, report })}
const picks = [before, after, null, empty, pdf, before]
app.setPath('userData', temporary)
app.setAppPath(path.resolve(path.dirname(main), '../..'))
app.disableHardwareAcceleration()
// Isolate the test's local service from the running desktop app.
const listen = Server.prototype.listen
Server.prototype.listen = function(port, ...args) {
  return listen.call(this, port === 18790 ? 0 : port, ...args)
}
dialog.showOpenDialog = async () => {
  const file = picks.shift()
  return { canceled: !file, filePaths: file ? [file] : [] }
}
dialog.showSaveDialog = async () => ({ canceled: false, filePath: report })
const delay = () => new Promise(resolve => setTimeout(resolve, 75))
app.once('browser-window-created', (_event, window) => {
  window.show = () => {}
  const run = code => window.webContents.executeJavaScript(code)
  const waitFor = async code => {
    for (let i = 0; i < 120; i++) {
      if (await run(code)) return
      await delay()
    }
    throw new Error('Timed out waiting for ' + code)
  }
  const click = label => run('Array.from(document.querySelectorAll("button")).find(b => b.getClientRects().length && (b.getAttribute("aria-label") === ' + JSON.stringify(label) + ' || b.textContent.trim() === ' + JSON.stringify(label) + '))?.click()')
  const visibleText = text => 'document.body.innerText.includes(' + JSON.stringify(text) + ')'
  window.webContents.once('did-finish-load', async () => {
    try {
      await waitFor(visibleText('核对两版文档'))
      await click('核对两版文档查看原文差异并导出报告')
      await waitFor('document.activeElement.id === "document-review-title"')
      assert.ok(await run('Array.from(document.querySelectorAll("button")).find(b => b.textContent.trim() === "开始核对").disabled'))
      await click('选择旧版文档')
      await waitFor(visibleText('before.docx'))
      await click('选择新版文档')
      await waitFor(visibleText('after.md'))
      await click('开始核对')
      await waitFor(visibleText('新增 1 行 · 删除 1 行'))
      assert.deepEqual(await run('Array.from(document.querySelectorAll("tbody tr"), tr => Array.from(tr.cells, td => td.textContent))'), [
        ['删除', '旧版', '3', '原价 10 元'], ['新增', '新版', '3', '新价 20 元 | 含税'],
      ])
      await click('导出 Markdown')
      await waitFor(visibleText('报告已保存'))
      const content = await fs.readFile(report, 'utf8')
      assert.match(content, /旧版：before\.docx/)
      assert.ok(content.includes('新价 20 元 &#124; 含税'))
      await click('导出 Markdown')
      await waitFor(visibleText('该文件已存在'))
      assert.equal(await fs.readFile(report, 'utf8'), content)
      await click('返回对话')
      await click('文档核对')
      await waitFor(visibleText('before.docx'))
      await click('选择新版文档')
      await waitFor('!document.querySelector("[aria-label=选择新版文档]").disabled')
      assert.ok(await run(visibleText('新增 1 行 · 删除 1 行')))
      await click('选择新版文档')
      await waitFor(visibleText('没有可提取的文本'))
      assert.ok(await run(visibleText('after.md')))
      await click('选择新版文档')
      await waitFor(visibleText('after.pdf'))
      await click('开始核对')
      await waitFor(visibleText('New price 20 dollars'))
      window.setMinimumSize(640, 600)
      window.setSize(720, 800)
      await delay()
      assert.equal(await run('innerWidth'), 720)
      assert.ok(await run('document.querySelector("[aria-labelledby=document-review-title]").scrollWidth <= document.querySelector("[aria-labelledby=document-review-title]").clientWidth'))
      await click('选择新版文档')
      await waitFor('!document.querySelector("[aria-label=选择新版文档]").disabled')
      await click('开始核对')
      await waitFor(visibleText('提取的文本一致'))
      console.log('Document review UI checks passed: native file selection, DOCX/Markdown/PDF extraction, source lines, report saving, cancellation, and narrow layout.')
      app.exit(0)
    } catch (error) {
      console.error(error)
      console.error(await run('document.body.innerText').catch(() => 'Renderer unavailable'))
      app.exit(1)
    }
  })
})
require(main)
`)

  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const code = await new Promise((resolve, reject) => {
    const child = spawn(electron, [launcher], { env, windowsHide: true, stdio: 'inherit' })
    const timer = setTimeout(() => { child.kill(); reject(new Error('Desktop test timed out')) }, 45_000)
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('exit', status => { clearTimeout(timer); resolve(status) })
  })
  assert.equal(code, 0)
} finally {
  assert.equal(path.dirname(temporary), path.resolve(os.tmpdir()))
  await fsp.rm(temporary, { recursive: true, force: true })
}
