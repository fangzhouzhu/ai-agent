export type PreviewKind = 'html' | 'image' | 'text' | 'pdf';

export type FilePreview = { name: string; kind: PreviewKind; content?: string; dataUrl?: string };

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico']);
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.json', '.xml', '.log', '.csv', '.yaml', '.yml']);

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
