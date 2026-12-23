import fs from 'node:fs';
import path from 'node:path';
import { fileExtension, previewKindOf, type FilePreview } from '../../shared/preview';

const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

export function readFilePreview(filePath: string): FilePreview {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('预览路径无效。');
  const kind = previewKindOf(filePath);
  if (!kind) throw new Error('该文件类型不支持预览。');
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error('目标不是文件，无法预览。');
  if (stat.size > MAX_PREVIEW_BYTES) throw new Error('文件超过 8MB，无法在应用内预览。');
  const name = path.basename(filePath);
  if (kind === 'pdf') {
    const bytes = fs.readFileSync(filePath);
    if (!bytes.subarray(0, 1024).includes('%PDF-')) throw new Error('PDF 文件格式无效。');
    return { name, kind, dataUrl: 'data:application/pdf;base64,' + bytes.toString('base64') };
  }
  if (kind === 'image') {
    const mime = IMAGE_MIME[fileExtension(filePath)] ?? 'application/octet-stream';
    return { name, kind, dataUrl: `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}` };
  }
  return { name, kind, content: fs.readFileSync(filePath, 'utf8') };
}
