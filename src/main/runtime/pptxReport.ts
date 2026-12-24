import MarkdownIt from 'markdown-it';
import PptxGenJS from 'pptxgenjs';
import { httpImageUrl, prepareReportImages, type ReportImageAsset } from './reportImages';

const markdown = new MarkdownIt({ html: false, linkify: true });
const ink = '17263D';
const muted = '526482';
const accent = '235AA6';
const fontFace = 'Microsoft YaHei';
type Section = { title: string; content: string; notes?: string; visual?: string; layout?: string };
type Picture = { caption: string; asset?: ReportImageAsset; source: string };

function readSection(content: string, assets: Map<string, ReportImageAsset>) {
  const rows: PptxGenJS.TextProps[][] = [];
  const pictures: Picture[] = [];
  let tableRow: PptxGenJS.TextProps[] | undefined;
  let bullet = false;
  for (const token of markdown.parse(content, {})) {
    if (token.type === 'tr_open') tableRow = [];
    if (token.type === 'tr_close' && tableRow) { rows.push(tableRow); tableRow = undefined; }
    if (token.type === 'list_item_open') bullet = true;
    if (token.type === 'fence' || token.type === 'code_block') {
      for (const line of token.content.trimEnd().split('\n')) rows.push([{ text: line }]);
    }
    if (token.type !== 'inline') continue;
    const runs: PptxGenJS.TextProps[] = [];
    let link: string | undefined;
    let bold = false;
    for (const part of token.children ?? []) {
      if (part.type === 'link_open') link = httpImageUrl(String(part.attrGet('href') || '')) ?? undefined;
      if (part.type === 'link_close') link = undefined;
      if (part.type === 'strong_open') bold = true;
      if (part.type === 'strong_close') bold = false;
      if (part.type === 'image') {
        const url = httpImageUrl(String(part.attrGet('src') || ''));
        const asset = url ? assets.get(url) : undefined;
        pictures.push({ caption: part.content || '配图', asset, source: asset?.sourceUrl || url || '' });
      }
      if (part.type === 'text' || part.type === 'code_inline') {
        const label = link && part.content === link && part.content.length > 48 ? new URL(link).hostname : part.content;
        runs.push({ text: label, options: { bold, ...(link ? { hyperlink: { url: link } } : {}) } });
      }
      if (part.type === 'softbreak' || part.type === 'hardbreak') runs.push({ text: '\n' });
    }
    if (runs.some(run => run.text?.trim())) {
      if (tableRow) {
        if (tableRow.length) tableRow.push({ text: '  /  ', options: { color: muted } });
        tableRow.push(...runs);
      } else rows.push(bullet ? [{ text: '• ', options: { color: accent } }, ...runs] : runs);
    }
    bullet = false;
  }
  return { rows, pictures };
}

// Adapt Markdown tools and research reports without adding a synthetic cover.
// Full prose and references remain available in the editable notes.
export async function reportDeck(title:string, sections:Section[]): Promise<import('../../shared/presentation').Deck> {
  const { layouts } = await import('../../shared/presentation');
  const assets = await prepareReportImages(sections.map(s=>s.content).join('\n\n'),Math.min(100,sections.length));
  return {
    title,ratio:'16:9',theme:{background:'F2F5FA',foreground:ink,accent,direction:'Editorial',font:fontFace},
    slides:sections.map((section,i)=>{
      const { rows,pictures } = readSection(section.content,assets);
      const body = rows.map(row=>row.map(r=>r.text).join('')).join('\n');
      const picture = pictures[0];
      const layout = layouts.find(l=>l===section.layout) ?? (picture ? (i%2?'right':'left') : 'minimal');
      const long = body.length>380 || body.split('\n').length>7;
      const issue = picture && !picture.asset?.dataUrl ? '配图未嵌入' : pictures.length>1 ? '其余图片请查看备注' : undefined;
      return {
        title:section.title,layout,visual:section.visual || picture?.caption || '',
        content:long ? body.split('\n').slice(0,6).join('\n').slice(0,340)+'…' : body,
        notes:[section.notes, section.content || section.title].filter(Boolean).join('\n\n'),
        image:picture?.asset?.dataUrl,source:picture?.source,issue,
      };
    }),
  };
}

function wrapRuns(row: PptxGenJS.TextProps[], width: number): PptxGenJS.TextProps[][] {
  const lines: PptxGenJS.TextProps[][] = [[]];
  let used = 0;
  for (const run of row) {
    let text = '';
    for (const character of run.text ?? '') {
      const units = /^[\x20-\x7E]$/.test(character) ? 1 : 2;
      if (character === '\n' || used + units > width) {
        if (text) lines.at(-1)!.push({ ...run, text });
        lines.push([]);
        used = 0;
        text = '';
      }
      if (character !== '\n') { text += character; used += units; }
    }
    if (text) lines.at(-1)!.push({ ...run, text });
  }
  return lines;
}

export async function createPptxReport(title: string, sections: Section[]): Promise<PptxGenJS> {
  const assets = await prepareReportImages(sections.map(section => section.content).join('\n\n'), Math.min(100, Math.max(8, sections.length)));
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Sage';
  pptx.title = title;

  // ── 封面幻灯片 ────────────────────────────────────────────────────────
  const cover = pptx.addSlide();
  cover.background = { color: ink };
  cover.addText(title, { x: 0.95, y: 2.1, w: 11.4, h: 3.1, margin: 0, fontSize: 36, fontFace, bold: true, color: 'FFFFFF', fit: 'shrink', valign: 'middle' });

  const drawPicture = (slide: PptxGenJS.Slide, picture: Picture, x: number, y: number, w: number) => {
    const { dataUrl: data, width, height } = picture.asset ?? {};
    if (data && width && height) {
      const scale = Math.min(w / width, 3.7 / height);
      const imageWidth = width * scale, imageHeight = height * scale;
      slide.addImage({ data, x: x + (w - imageWidth) / 2, y: y + (3.7 - imageHeight) / 2, w: imageWidth, h: imageHeight, altText: picture.caption });
    }
    const caption = data ? picture.caption : `${picture.caption}（图片未能嵌入）`;
    slide.addText(caption, { x, y: data ? y + 3.76 : y, w, h: 0.72, margin: 0, fontSize: 12, fontFace, color: muted, fit: 'shrink',
      ...(picture.source ? { hyperlink: { url: picture.source, tooltip: '查看图片来源' } } : {}) });
  };

  // ── 内容幻灯片 ────────────────────────────────────────────────────────
  // 按可见文字行分页，保持图片和选取它的章节相邻。
  for (const section of sections) {
    const { rows, pictures } = readSection(section.content, assets);
    if (!rows.length && !pictures.length) continue;
    let page = 0;
    const newSlide = (picture?: Picture) => {
      page++;
      const slide = pptx.addSlide();
      slide.background = { color: 'F5F7FB' };
      // 左侧蓝色装饰条
      slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.08, h: 7.5, fill: { color: accent }, line: { color: accent } });
      // 幻灯片标题
      const heading = page === 1 ? section.title : `${section.title} · 续`;
      slide.addText(heading, { x: 0.7, y: 0.44, w: 11.9, h: 0.93, margin: 0, fontFace, fontSize: 26, bold: true, color: ink, fit: 'shrink' });
      // 分隔线
      slide.addShape(pptx.ShapeType.line, { x: 0.7, y: 1.48, w: 11.9, h: 0, line: { color: accent, width: 1.25 } });
      const y = 1.76;
      if (picture) drawPicture(slide, picture, rows.length ? 8.2 : 0.7, y, rows.length ? 4.4 : 11.9);
      return { slide, y, w: picture ? 7.2 : 11.9 };
    };
    let layout = newSlide(pictures[0]);
    // 内容区：保留列表项目符号，正文、链接和表格行按可见文字分页。
    for (const row of rows) {
      if (layout.y > 6.65) layout = newSlide();
      const lines = wrapRuns(row, layout.w < 8 ? 45 : 78);
      for (const line of lines) {
        if (layout.y > 6.65) layout = newSlide();
        layout.slide.addText(line, { x: 0.7, y: layout.y, w: layout.w, h: 0.34, margin: 0, fontFace, fontSize: 16, color: ink, valign: 'middle' });
        layout.y += 0.35;
      }
      layout.y += 0.11;
    }
    for (const picture of pictures.slice(1)) {
      const gallery = newSlide();
      drawPicture(gallery.slide, picture, 0.7, gallery.y, 11.9);
    }
  }
  return pptx;
}
