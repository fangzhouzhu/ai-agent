import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { normalizeReviewText, REVIEW_VERSION_LABELS } from '../../shared/documentReview'
import { extractDocumentText } from '../documentText'
import { assertTrustedRenderer } from './trustedRenderer'

const extensions = ['docx', 'pdf', 'txt', 'md']
const maxFileBytes = 10 * 1024 * 1024

function parentWindow(event: IpcMainInvokeEvent) {
  assertTrustedRenderer(event, '无法从当前窗口执行文档核对。')
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) throw new Error('无法从当前窗口执行文档核对。')
  return window
}

export function registerDocumentReviewIpcHandlers() {
  ipcMain.handle('document-review:pick', async (event, version: unknown) => {
    if (version !== 'before' && version !== 'after') throw new Error('请选择文档版本。')
    const selection = await dialog.showOpenDialog(parentWindow(event), {
      title: `选择${REVIEW_VERSION_LABELS[version]}文档`,
      properties: ['openFile'],
      filters: [{ name: '文档', extensions }],
    })
    if (selection.canceled || !selection.filePaths.length) return null
    assertTrustedRenderer(event, '无法从当前窗口执行文档核对。')

    const [filePath] = selection.filePaths
    const name = basename(filePath)
    if (!extensions.includes(extname(name).slice(1).toLowerCase())) {
      throw new Error('请选择 DOCX、PDF、TXT 或 Markdown 文件。')
    }
    const file = await stat(filePath)
    if (!file.isFile() || file.size > maxFileBytes) throw new Error('请选择不超过 10 MB 的普通文件。')
    const bytes = await readFile(filePath)
    if (bytes.length > maxFileBytes) throw new Error('请选择不超过 10 MB 的文件。')

    let text: string
    try {
      text = normalizeReviewText(await extractDocumentText(filePath, bytes))
    } catch {
      throw new Error(`无法读取“${name}”。请检查文件是否损坏、加密，或将纯文本文件编码为 UTF-8。`)
    }
    if (!text.trim()) {
      const hint = extname(name).toLowerCase() === '.pdf' ? '扫描版 PDF 需先进行文字识别。' : ''
      throw new Error(`“${name}”没有可提取的文本。${hint}`)
    }
    if (text.length > 500_000 || text.split('\n').length > 20_000) {
      throw new Error(`“${name}”的文本超过 50 万字符或 2 万行，请分段核对。`)
    }
    return { name, text }
  })

  ipcMain.handle('document-review:save', async (event, report: unknown) => {
    if (typeof report !== 'string' || !report || Buffer.byteLength(report) > 12 * 1024 * 1024) {
      throw new Error('报告内容为空或超过 12 MB。')
    }
    const selection = await dialog.showSaveDialog(parentWindow(event), {
      title: '保存文档核对报告',
      defaultPath: '文档核对报告.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (selection.canceled || !selection.filePath) return false
    assertTrustedRenderer(event, '无法从当前窗口执行文档核对。')

    const filePath = extname(selection.filePath).toLowerCase() === '.md' ? selection.filePath : selection.filePath + '.md'
    try {
      await writeFile(filePath, report, { flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('该文件已存在，请为报告取一个新名称。')
      throw new Error('报告保存失败，请检查目标目录的写入权限和剩余空间。')
    }
    return true
  })
}
