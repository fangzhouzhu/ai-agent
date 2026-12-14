import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import mammoth from 'mammoth'
import pdf from 'pdf-parse'

export async function extractDocumentText(filePath: string, bytes?: Buffer): Promise<string> {
  const extension = extname(filePath).toLowerCase()
  if (extension === '.pdf') {
    const data = bytes ?? await readFile(filePath)
    // A standalone array avoids bad cross-reference offsets in the bundled PDF parser.
    return (await pdf(new Uint8Array(data))).text || ''
  }
  if (extension === '.docx') {
    const result = await mammoth.extractRawText(bytes ? { buffer: bytes } : { path: filePath })
    return result.value || ''
  }
  return bytes ? new TextDecoder('utf-8', { fatal: true }).decode(bytes) : readFile(filePath, 'utf8')
}
