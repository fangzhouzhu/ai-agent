import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

const require = createRequire(import.meta.url);
const root = process.cwd();
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-pdf-layout-'));
const output = process.env.PDF_REPORT_OUTPUT_DIR ? path.resolve(process.env.PDF_REPORT_OUTPUT_DIR) : temporary;
fs.mkdirSync(output, { recursive: true });
const portrait = `# 公开资料核验报告

## 执行摘要

本报告是**排版测试样例**，数据均为测试占位，不代表真实业务结论。重点检查中文字体、表格、链接与多页排版。

> 核验说明：保留内容中的限制条件，不将“待核实”包装成确定结论。

### 已完成与待处理

- **已完成**：资料结构整理、字段对齐与来源归档。
- **待处理**：部分记录缺少生效日期，需继续核对原文。
  - 区分发布日期与生效日期。
  - 保留不确定性说明。

## 信息分级

| 等级 | 含义 | 处理方式 |
| :--- | :--- | :--- |
| 已核实 | 已取得直接依据 | 列明出处，保留适用范围 |
| 待核实 | 关键字段尚缺依据 | 显式标记，不作确定推断 |
| 不适用 | 不符合本次整理条件 | 说明排除原因 |

## 后续建议

1. 优先补齐关键字段，再形成最终结论。
2. 点击[原文来源](https://example.org/source)回看依据。
3. 对长链接保持可读换行：https://example.org/reports/reference/long-path-for-layout-verification

### 示例记录

\`\`\`json
{ "status": "待核实", "reason": "缺少日期依据", "source": "example.org" }
\`\`\`

---

${Array.from({ length: 10 }, (_, i) => `### 附录 ${i + 1}：核验记录\n\n**记录 ${i + 1}**：这是用于验证分页的中文说明。保留来源、时间、适用范围及未核实事项，确保报告中的说明不会因自动排版而遗漏。`).join('\n\n')}
`;
const wide = `# 多字段资料对照报告

## 对照说明

此页使用**横向排版**展示多字段资料；以下内容为排版测试数据，链接用于检查点击与换行。

| 项目 | 类别 | 核验状态 | 日期依据 | 原文来源 | 说明 |
| --- | --- | --- | --- | --- | --- |
${Array.from({ length: 28 }, (_, i) => `| 样例项目 ${i + 1} | ${i % 2 ? '资料整理' : '公开记录'} | **${i % 3 ? '已核实' : '待补充'}** | 仅作格式示例 | [来源 ${i + 1}](https://example.org/record/${i + 1}) | 保留适用条件与限制。${i % 4 === 0 ? '本条说明较长，用于核对行高、单元格换行以及表格跨页时的边界。' : ''} |`).join('\n')}

## 结尾核验

所有样例记录均应保留，末条记录：**样例项目 28**。
`;
const tall = '| 字段 | 长内容 |\n| --- | --- |\n| 长记录 | ' + '用于检查超过一页的单元格内容不会丢失。'.repeat(180) + '长记录结束标记 |';
const fixtures = [
  { file: 'report-layout.pdf', title: '公开资料核验报告', content: portrait, landscape: false, last: '附录 10' },
  { file: 'wide-table.pdf', title: '多字段资料对照报告', content: wide, landscape: true, last: '样例项目 28' },
  { file: 'tall-row.pdf', title: '超长记录测试', content: tall, landscape: false, last: '长记录结束标记' },
  { file: 'illustrated-report.pdf', title: '图文排版验证', content: '# 图文排版验证\n\n## 视觉材料\n\n下图为自动测试生成的示意图，用于验证图片清晰度、比例、图注与来源，并非业务数据。\n\n![示意图：三项指标对照](https://images.example.org/chart.png "https://example.org/report")\n\n## 下载失败时保留说明\n\n![无法访问的样例图片](https://images.example.org/denied.png "https://example.org/report")\n\n## 正文继续交付\n\n图片获取失败不影响这里的说明、表格和来源链接。\n\n| 检查项 | 结果 |\n| --- | --- |\n| 图片比例 | 自动适应版心 |\n| 图注和来源 | 保留 |', landscape: false, last: '图注和来源', illustrated: true },
];

const entry = path.join(temporary, 'print.cjs');
fs.writeFileSync(entry, `
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.disableHardwareAcceleration();
app.setPath('userData', path.join(${JSON.stringify(temporary)}, 'profile'));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  try {
    const { createTsLoader } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'scripts/lib/load-typescript.mjs')).href)});
    const width = 640, height = 320;
    const bitmap = Buffer.alloc(width * height * 4, 255);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const bar = (x > 90 && x < 190 && y > 160 && y < 275) || (x > 270 && x < 370 && y > 100 && y < 275) || (x > 450 && x < 550 && y > 45 && y < 275);
      const offset = (y * width + x) * 4;
      bitmap[offset] = bar ? 104 : 244; bitmap[offset + 1] = bar ? 117 : 247; bitmap[offset + 2] = bar ? 34 : 246;
    }
    const png = nativeImage.createFromBitmap(bitmap, { width, height }).toPNG();
    const { renderPdfReport } = createTsLoader({ './reportImageRequest': {
      requestReportImage: async url => url.includes('denied') ? new Response('denied', {status:403}) : new Response(png, {headers:{'content-type':'image/png'}}),
    } })('src/main/runtime/pdfReport.ts');
    for (const fixture of ${JSON.stringify(fixtures)}) {
      fs.writeFileSync(path.join(${JSON.stringify(output)}, fixture.file), await renderPdfReport(fixture.title, fixture.content));
      if (BrowserWindow.getAllWindows().length) throw new Error('Print window leaked');
    }
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
});
`);
try {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  await new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [entry], { cwd: root, env, windowsHide: true, stdio: 'inherit' });
    const timer = setTimeout(() => { child.kill(); reject(new Error('PDF integration test timed out')); }, 90_000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`PDF print failed: ${code}`)); });
  });
  for (const fixture of fixtures) {
    const pages = [];
    const parsed = await pdfParse(new Uint8Array(fs.readFileSync(path.join(output, fixture.file))), {
      pagerender: async page => {
        const viewport = page.getViewport(1);
        const text = (await page.getTextContent()).items.map(item => item.str).join('');
        pages.push({ width: viewport.width, height: viewport.height, text });
        return text;
      },
    });
    assert.ok(parsed.numpages >= (fixture.illustrated ? 1 : 2), fixture.file);
    assert.ok(parsed.text.includes(fixture.last), fixture.last);
    assert.ok(!parsed.text.includes('| --- |'));
    assert.ok(!parsed.text.includes('**'));
    if (fixture.illustrated) {
      assert.ok(fs.readFileSync(path.join(output, fixture.file)).includes(Buffer.from('/Subtype /Image')), 'PDF contains an embedded image object');
      assert.ok(parsed.text.includes('查看图片来源'));
      assert.ok(parsed.text.includes('图片未能嵌入'));
      assert.ok(parsed.text.includes('HTTP 403'));
    }
    if (fixture.file === 'tall-row.pdf') {
      assert.ok(pages[0].text.includes('用于检查超过一页'), 'a long row does not leave the first page empty');
      const continuous = parsed.text.replace(/\s/g, '').replace(/第\d+\/\d+页/g, '').replace(/字段长内容/g, '');
      assert.equal((continuous.match(/用于检查超过一页的单元格内容不会丢失。/g) || []).length, 180);
    }
    for (const [i, page] of pages.entries()) {
      assert.equal(page.width > page.height, fixture.landscape, fixture.file);
      assert.match(page.text, new RegExp(`第\\s*${i + 1}\\s*/\\s*${parsed.numpages}\\s*页`));
    }
    if (fixture.landscape) {
      const tablePages = pages.filter(page => /样例项目\s*\d/.test(page.text));
      assert.ok(tablePages.length > 1);
      for (const page of tablePages) assert.ok(page.text.includes('核验状态'), 'table header repeats');
    }
    console.log(`PDF layout passed: ${fixture.file}, ${parsed.numpages} pages, ${fixture.landscape ? 'landscape' : 'portrait'}`);
  }
  if (output !== temporary) console.log(`Preview output: ${output}`);
} finally {
  // mkdtemp owns this exact temporary directory; never remove the preview destination.
  fs.rmSync(temporary, { recursive: true, force: true });
}
