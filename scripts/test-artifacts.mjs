import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import PptxGenJS from 'pptxgenjs'
import JSZip from 'jszip'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-artifacts-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const load = createTsLoader({ electron: { app: { getPath: () => root } } })
const { resolveArtifactRequirements, artifactPathFromToolResult, verifyTaskArtifacts } = load('src/main/runtime/artifactValidation.ts')
const artifactDir = path.join(root, 'ai-agent', 'artifacts')
fs.mkdirSync(artifactDir, { recursive: true })
const file = (name, data) => { const target = path.join(artifactDir, name); fs.writeFileSync(target, data); return target }
const verify = (outputFiles, formats = [], result = '已有结果') => verifyTaskArtifacts({ result, outputFiles, artifactRequirements: { requireFile: formats.length > 0, formats } })

test('only explicit deliverables become file requirements', () => {
  for (const prompt of ['总结这份PDF文档', '读取 report.pdf 并分析', '说明PPTX是什么', '请总结今天的工作', '不要生成PDF文件', 'Do not generate PDF files']) {
    assert.equal(resolveArtifactRequirements(prompt).requireFile, false, prompt)
  }
  for (const [prompt, expected] of [
    ['生成PDF和PPT', ['pdf', 'pptx']], ['请保存为Markdown文件', ['md']], ['请给我一份PPT', ['pptx']],
    ['Export the result as JSON', ['json']], ['创建一个 note.txt 文件', ['txt']],
    ['不要生成PDF，导出PPT', ['pptx']], ['将报告转换为PDF', ['pdf']],
  ]) {
    const requirements = resolveArtifactRequirements(prompt)
    assert.equal(requirements.requireFile, true, prompt)
    assert.equal(JSON.stringify(requirements.formats), JSON.stringify(expected), prompt)
  }
  assert.equal(resolveArtifactRequirements('创建一个文件').requireFile, true)
})

test('artifact discovery only accepts known tool success prefixes and preserves spaces', () => {
  const target = path.join(artifactDir, '中文 hello world.pdf')
  assert.equal(artifactPathFromToolResult('generate_pdf', `PDF 已生成：${target}\n修改前备份已保存`), target)
  assert.equal(artifactPathFromToolResult('generate_pdf', `生成 PDF 失败：${target}`), null)
  assert.equal(artifactPathFromToolResult('read_file', `PDF 已生成：${target}`), null)
  assert.equal(artifactPathFromToolResult('generate_pdf', 'PDF 已生成：relative.pdf'), null)
})

test('text-only tasks pass; missing, empty, whitespace and invalid JSON artifacts fail', async () => {
  assert.equal((await verify([])).passed, true)
  assert.equal((await verify([], [], '')).passed, false)
  assert.equal((await verify([], ['pdf'], '抱歉无法生成PDF')).passed, false)
  for (const target of [path.join(artifactDir, 'missing.txt'), file('empty.txt', ''), file('blank.md', ' \n\t'), file('invalid.json', '{broken')]) {
    const result = await verify([target])
    assert.equal(result.passed, false, target)
    assert.ok(result.checks.some(check => check.path === target && !check.ok))
  }
  assert.equal((await verify([file('valid.json', '{"ok":true}')], ['json'])).passed, true)
  const directory = path.join(artifactDir, 'directory')
  fs.mkdirSync(directory)
  assert.equal((await verify([directory])).passed, false)
  assert.equal((await verify([file('unknown.bin', 'nonempty')])).checks[0].message, '文件存在且非空（未验证该格式内部结构）')
})

test('verification respects workspace access and cancellation', async () => {
  const outside = path.join(root, 'outside.txt')
  fs.writeFileSync(outside, 'must not read')
  const denied = await verify([outside])
  assert.equal(denied.passed, false)
  assert.match(denied.checks[0].message, /未授权|不允许/)
  const controller = new AbortController()
  const reason = new Error('stop verification')
  controller.abort(reason)
  await assert.rejects(verifyTaskArtifacts({ result: 'done', outputFiles: [], artifactRequirements: { requireFile: false, formats: [] } }, controller.signal), error => error === reason)
})

test('real PDF pages are parsed; renamed or truncated PDFs fail and every requested format is required', async () => {
  const data = await new Promise((resolve, reject) => {
    const document = new PDFDocument()
    const chunks = []
    document.on('data', chunk => chunks.push(chunk))
    document.on('end', () => resolve(Buffer.concat(chunks)))
    document.on('error', reject)
    document.text('Artifact validation fixture').end()
  })
  const pdf = file('valid report.pdf', data)
  const valid = await verify([pdf], ['pdf'])
  assert.equal(valid.passed, true, JSON.stringify(valid.checks))
  assert.match(valid.checks[0].message, /PDF 可解析/)
  for (const [name, content] of [['fake.pdf', 'plain text'], ['truncated.pdf', '%PDF-1.4\nbroken']]) {
    assert.equal((await verify([file(name, content)], ['pdf'])).passed, false)
  }
  assert.equal((await verify([pdf], ['pdf', 'md'])).passed, false)
  assert.equal((await verify([pdf, file('report.md', '# Report')], ['pdf', 'md'])).passed, true)
})

test('real PPTX passes; missing slides, broken relationships and malformed XML fail', async () => {
  const deck = new PptxGenJS()
  deck.addSlide().addText('Artifact fixture')
  const target = path.join(artifactDir, 'valid slides.pptx')
  await deck.writeFile({ fileName: target })
  const original = fs.readFileSync(target)
  const good = await verify([target], ['pptx'])
  assert.equal(good.passed, true, JSON.stringify(good.checks))
  assert.equal((await verify([file('not-a-zip.pptx', 'text')], ['pptx'])).passed, false)
  for (const [name, change] of [
    ['missing-slide', zip => zip.remove('ppt/slides/slide1.xml')],
    ['missing-reference', zip => zip.remove('ppt/_rels/presentation.xml.rels')],
    ['bad-xml', zip => zip.file('ppt/slides/slide1.xml', '<p:sld><broken></p:sld>')],
    ['oversized-xml', zip => zip.file('ppt/slides/slide1.xml', 'x'.repeat(5 * 1024 * 1024))],
  ]) {
    const zip = await JSZip.loadAsync(original)
    change(zip)
    const broken = file(`${name}.pptx`, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
    assert.equal((await verify([broken], ['pptx'])).passed, false, name)
  }
})
