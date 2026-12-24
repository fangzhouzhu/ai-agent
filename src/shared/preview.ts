export type PreviewKind = 'html' | 'image' | 'text' | 'pdf';

export type FilePreview = { name: string; kind: PreviewKind; content?: string; dataUrl?: string };

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico']);
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.json', '.xml', '.log', '.csv', '.yaml', '.yml',
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.css', '.sql', '.sh', '.java', '.go', '.rs', '.cpp', '.c', '.vue']);

export function fileExtension(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export function previewKindOf(path: string): PreviewKind | null {
  const ext = fileExtension(path);
  if (ext === '.html' || ext === '.htm' || ext === '.svg') return 'html';
  if (ext === '.pdf') return 'pdf';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  return null;
}

export type PreviewTarget = { filePath: string; source?: boolean };

export function pathKey(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/^\.\//, '').replaceAll('/./', '/');
  return /^[a-z]:\//i.test(normalized) ? normalized.toLowerCase() : normalized;
}
