import MarkdownIt from 'markdown-it';
import type { ReportImageAsset } from './reportImages';

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false });
// Only downloaded and decoded image bytes reach Chromium; remote URLs never do.
markdown.renderer.rules.image = (tokens, index, _options, env) => {
  const token = tokens[index];
  const escape = markdown.utils.escapeHtml;
  let url = String(token.attrGet('src') || '');
  try { url = new URL(url).href; } catch {}
  const asset = (env as { images?: Map<string, ReportImageAsset> } | undefined)?.images?.get(url);
  const caption = escape(token.content || '资料配图');
  const source = asset?.sourceUrl && /^https?:\/\//i.test(asset.sourceUrl) ? `<a href="${escape(asset.sourceUrl)}">查看图片来源</a>` : '';
  if (!asset?.dataUrl || !/^data:image\/(png|jpeg|webp);base64,/.test(asset.dataUrl)) {
    return `<span class="report-image image-unavailable">图片未能嵌入：${caption}<span class="image-caption">${escape(asset?.error || '未取得可用图片')} ${source}</span></span>`;
  }
  return `<span class="report-image"><img src="${escape(asset.dataUrl)}" alt="${caption}"><span class="image-caption">${caption} · ${source}</span></span>`;
};
const defaultValidateLink = markdown.validateLink.bind(markdown);
markdown.validateLink = url => /^(https?:\/\/|mailto:|#)/i.test(url) && defaultValidateLink(url);

/** One print template for every task domain; formatting never rewrites findings. */
export function createReportHtml(title: string, content: string, images = new Map<string, ReportImageAsset>()): { html: string; landscape: boolean } {
  const tokens = markdown.parse(content, {});
  if (tokens[0]?.type === 'heading_open' && tokens[1]?.type === 'inline' &&
      tokens[1].content.trim() === title.trim()) tokens.splice(0, 3);
  let maxColumns = 0;
  let columns = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'tr_open') columns = 0;
    if (token.type === 'th_open') maxColumns = Math.max(maxColumns, ++columns);
    // A row longer than a page must flow immediately instead of leaving a blank page.
    if (token.type === 'tr_open') {
      let length = 0;
      for (let next = index + 1; next < tokens.length && tokens[next].type !== 'tr_close'; next++) {
        if (tokens[next].type === 'inline') length += tokens[next].content.length;
      }
      if (length > 1600) token.attrSet('class', 'allow-split');
    }
  }
  const landscape = maxColumns >= 6;
  const body = markdown.renderer.render(tokens, markdown.options, { images });
  const safeTitle = markdown.utils.escapeHtml(title);
  return { landscape, html: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${safeTitle}</title><style>
* { box-sizing: border-box; }
html { color: #233247; background: white; font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif; }
body { margin: 0; font-size: 10.5pt; line-height: 1.8; overflow-wrap: anywhere; }
.report-header { border-top: 3pt solid #227568; padding-top: 14pt; margin-bottom: 23pt; }
.eyebrow { color: #73818e; font-size: 8pt; letter-spacing: 1.4pt; margin-bottom: 10pt; }
.report-title { font-size: 23pt; line-height: 1.45; font-weight: 700; margin: 0; color: #173d38; }
h1, h2, h3, h4, h5, h6 { color: #193e38; font-weight: 700; line-height: 1.55; break-after: avoid; page-break-after: avoid; }
h1 { font-size: 17pt; margin: 24pt 0 10pt; padding-bottom: 7pt; border-bottom: 1pt solid #dbe6e2; }
h2 { font-size: 14pt; margin: 20pt 0 8pt; }
h3 { font-size: 11.5pt; margin: 15pt 0 6pt; }
h4, h5, h6 { font-size: 10.5pt; margin: 12pt 0 5pt; }
p { margin: 0 0 9pt; orphans: 3; widows: 3; }
strong { color: #172c3b; font-weight: 700; }
ul, ol { padding-left: 19pt; margin: 7pt 0 12pt; }
li { padding-left: 3pt; margin: 4pt 0; }
li > p { margin-bottom: 3pt; }
li > ul, li > ol { margin: 3pt 0; }
a { color: #21766b; text-decoration: underline; text-underline-offset: 2pt; word-break: break-all; }
blockquote { margin: 12pt 0; padding: 10pt 14pt; border-left: 3pt solid #4b9487; background: #f1f6f4; color: #445b60; }
blockquote p:last-child { margin-bottom: 0; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 12pt 0 18pt; font-size: ${landscape ? '9' : '9.5'}pt; line-height: 1.65; }
thead { display: table-header-group; }
th { text-align: left; font-weight: 700; color: #214a40; background: #eaf2ee; border-top: 1pt solid #91afa3; border-bottom: 1pt solid #91afa3; }
th, td { padding: 8pt 9pt; vertical-align: top; border-bottom: .6pt solid #dce5e1; overflow-wrap: anywhere; }
tbody tr:nth-child(even) { background: #f7f9f8; }
tr { break-inside: avoid; page-break-inside: avoid; }
tr.allow-split { break-inside: auto; page-break-inside: auto; }
code { font-family: "Microsoft YaHei", "Noto Sans CJK SC", monospace; font-size: .92em; background: #eef2f4; padding: 1pt 3pt; border-radius: 2pt; }
pre { padding: 12pt; background: #f3f5f7; border: .6pt solid #dce3e8; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 9pt; line-height: 1.65; }
pre code { background: none; padding: 0; }
hr { border: 0; border-top: .7pt solid #dbe4e1; margin: 18pt 0; }
.report-image { display: block; margin: 15pt 0; padding: 10pt; border: .6pt solid #dce5e1; border-radius: 4pt; text-align: center; break-inside: avoid; page-break-inside: avoid; }
.report-image img { display: block; max-width: 90%; max-height: 100mm; width: auto; height: auto; margin: 0 auto; object-fit: contain; }
.image-caption { display: block; margin-top: 7pt; font-size: 8.5pt; line-height: 1.6; color: #687a80; }
.image-unavailable { text-align: left; color: #687a80; background: #f7f9f8; border-style: dashed; font-size: 9pt; }
@media print { html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style></head><body><header class="report-header"><div class="eyebrow">CENTIBOT / 任务成果</div><h1 class="report-title">${safeTitle}</h1></header><main>${body}</main></body></html>` };
}
