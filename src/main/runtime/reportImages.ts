import { nativeImage } from 'electron';
import MarkdownIt from 'markdown-it';
import { currentToolSignal, throwIfToolAborted } from './toolContext';
import { requestReportImage } from './reportImageRequest';

export type ReportImageCandidate = { url: string; alt: string; sourceUrl: string };
export type ReportImageAsset = { dataUrl?: string; width?: number; height?: number; sourceUrl: string; error?: string };
const markdown = new MarkdownIt({ html: false });
const MAX_IMAGES = 8;
const MAX_BYTES = 3 * 1024 * 1024;

function decode(text: string): string {
  return markdown.utils.unescapeAll(text).replace(/\s+/g, ' ').trim();
}
function attribute(tag: string, name: string): string {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return decode(match?.[1] ?? match?.[2] ?? match?.[3] ?? '');
}
export function httpImageUrl(value: string, base?: string): string | null {
  try {
    const url = new URL(value, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    return url.href;
  } catch { return null; }
}

/** Preserve candidates and their source page; a candidate is not proof of relevance. */
export function extractReportImages(html: string, sourceUrl: string): ReportImageCandidate[] {
  const clean = html.replace(/<!--[\s\S]*?-->|<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const article = clean.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/i)?.[2] || clean;
  const candidates: ReportImageCandidate[] = [];
  const add = (raw: string, alt: string) => {
    const url = httpImageUrl(raw, sourceUrl);
    if (!raw || !url || /(?:logo|favicon|avatar|placeholder|loading|tracking|spacer)(?:[\W_]|$)/i.test(url)) return;
    const existing = candidates.find(item => item.url === url);
    if (existing) {
      // The same image often appears first as og:image without a description.
      if (existing.alt.includes('需核对') && !alt.includes('需核对')) existing.alt = alt.slice(0, 240);
      return;
    }
    if (candidates.length < MAX_IMAGES) candidates.push({ url, alt: alt.slice(0, 240), sourceUrl });
  };
  const lastImage = new Map<string, string>();
  for (const [tag] of clean.matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attribute(tag, 'property') || attribute(tag, 'name')).toLowerCase();
    const provider = key.split(':')[0];
    if (/^(og:image(?::url|:secure_url)?|twitter:image(?::src)?)$/.test(key)) {
      const raw = attribute(tag, 'content');
      lastImage.set(provider, raw);
      add(raw, '网页分享配图（需核对与正文的对应关系）');
    } else if (/^(og|twitter):image:alt$/.test(key)) {
      const alt = attribute(tag, 'content');
      if (alt) add(lastImage.get(provider) || '', alt);
    }
  }
  for (const [tag] of article.matchAll(/<img\b[^>]*>/gi)) {
    const width = Number.parseInt(attribute(tag, 'width'));
    const height = Number.parseInt(attribute(tag, 'height'));
    if ((width > 0 && width < 80) || (height > 0 && height < 80)) continue;
    const srcset = attribute(tag, 'data-srcset') || attribute(tag, 'srcset');
    add(attribute(tag, 'data-src') || attribute(tag, 'data-original') || srcset.split(',').at(-1)?.trim().split(/\s+/)[0] || attribute(tag, 'src'), attribute(tag, 'alt') || attribute(tag, 'title') || '正文图片（需核对图意）');
  }
  return candidates;
}

export async function downloadImage(url: string, sourceUrl: string, signal: AbortSignal): Promise<{ dataUrl: string; width: number; height: number }> {
  let target = url;
  let response: Response | undefined;
  for (let redirects = 0; redirects <= 3; redirects++) {
    signal.throwIfAborted();
    response = await requestReportImage(target, { 'user-agent': 'Mozilla/5.0', accept: 'image/png,image/jpeg,image/webp', ...(httpImageUrl(sourceUrl) ? { referer: sourceUrl } : {}) }, signal);
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location || redirects === 3) throw new Error('图片重定向过多');
    target = new URL(location, target).href;
  }
  if (!response?.ok) {
    await response?.body?.cancel();
    throw new Error(`图片服务器返回 HTTP ${response?.status ?? 0}`);
  }
  try {
    if (!/^image\/(png|jpeg|webp)(?:;|$)/i.test(response.headers.get('content-type') || '')) throw new Error('不是可用的 PNG、JPEG 或 WebP 图片');
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('图片超过 3 MB');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('图片内容为空');
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_BYTES) throw new Error('图片超过 3 MB');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    const image = nativeImage.createFromBuffer(Buffer.concat(chunks));
    if (image.isEmpty()) throw new Error('图片无法解码');
    const dimensions = image.getSize();
    if (dimensions.width < 80 || dimensions.height < 80) throw new Error('图片过小，已跳过图标或缩略图');
    if (dimensions.width * dimensions.height > 24_000_000) throw new Error('图片分辨率过大');
    const ratio = Math.min(1, 1400 / dimensions.width, 1400 / dimensions.height);
    const normalized = ratio < 1 ? image.resize({ width: Math.round(dimensions.width * ratio), height: Math.round(dimensions.height * ratio) }) : image;
    return { ...dimensions, dataUrl: normalized.toDataURL() };
  } finally { await response.body?.cancel().catch(() => {}); }
}

/** Download only explicitly selected Markdown images, never every image on a page. */
export async function prepareReportImages(content: string, limit = MAX_IMAGES): Promise<Map<string, ReportImageAsset>> {
  const selected = new Map<string, string>();
  for (const block of markdown.parse(content, {})) for (const token of block.children ?? []) {
    if (token.type !== 'image') continue;
    const url = httpImageUrl(String(token.attrGet('src') || ''));
    if (url && !selected.has(url)) selected.set(url, httpImageUrl(String(token.attrGet('title') || '')) || url);
  }
  const assets = new Map<string, ReportImageAsset>();
  const queue = [...selected.entries()];
  const deadline = AbortSignal.timeout(20_000);
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (;;) {
      const entry = queue.shift();
      if (!entry) return;
      const [url, sourceUrl] = entry;
      throwIfToolAborted();
      if (assets.size >= limit) { assets.set(url, { sourceUrl, error: `单份报告最多嵌入 ${limit} 张图片` }); continue; }
      // Reserve the slot before awaiting concurrent downloads.
      assets.set(url, { sourceUrl });
      const taskSignal = currentToolSignal();
      try { assets.set(url, { sourceUrl, ...await downloadImage(url, sourceUrl, AbortSignal.any([deadline, AbortSignal.timeout(7000), ...(taskSignal ? [taskSignal] : [])])) }); }
      catch (error) {
        throwIfToolAborted();
        assets.set(url, { sourceUrl, error: error instanceof Error && !/fetch|lookup|ENOTFOUND|timeout|abort/i.test(error.message) ? error.message : '图片不可访问或下载超时' });
      }
    }
  }));
  return assets;
}
