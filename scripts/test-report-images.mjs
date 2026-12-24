import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import JSZip from 'jszip';
import { createTsLoader } from './lib/load-typescript.mjs';

const globals = { Headers, Response, ReadableStream };
const { extractReportImages } = createTsLoader()('src/main/runtime/reportImages.ts');

test('web extraction preserves source, metadata, lazy image URLs and relevant article images', () => {
  const images = extractReportImages(`<meta property="og:image" content="/cover.jpg"><main>
    <img src="/logo.png"><img src="/small.png" width="20"><img data-src="/content.png?a=1&amp;b=2" alt="分析图">
    <img srcset="/small.jpg 1x, /large.jpg 2x"><img src="/cover.jpg">
    <script>const html='<img src="/bad.png">'</script></main><img src="/outside.jpg">`, 'https://example.org/report');
  assert.deepEqual(Array.from(images, item => item.url), ['https://example.org/cover.jpg', 'https://example.org/content.png?a=1&b=2', 'https://example.org/large.jpg']);
  assert.ok(images.every(item => item.sourceUrl === 'https://example.org/report'));
  assert.equal(images[1].alt, '分析图');
  assert.equal(extractReportImages(Array.from({ length: 50 }, (_, i) => `<img src="/${i}.jpg">`).join(''), 'https://example.org').length, 8);
});

test('image-only pages retain real captions for duplicate cover images and social metadata', async () => {
  const html = `<meta property="og:image" content="/city.jpg">
    <meta name="twitter:image" content="/moon.jpg"><meta name="twitter:image:alt" content="月球基地">
    <main><img src="/city.jpg" alt="未来城市"></main>`;
  const { fetchUrlTool } = createTsLoader({ '../runtime/toolContext': { fetchWithToolSignal: async () => new Response(html) } })('src/main/tools/webTools.ts');
  const result = await fetchUrlTool.invoke({ url: 'https://example.org/gallery' });
  const images = JSON.parse(result.match(/^图片候选: (.+)$/m)[1]);
  assert.deepEqual(images.map(item => item.alt), ['未来城市', '月球基地']);
  assert.match(result, /未提取到正文内容/);
});

test('research accepts selected source images, rejects invented URLs and incorrect source labels', () => {
  const { collectTaskEvidence, evaluateTaskEvidence, resolveTaskStrategy } = createTsLoader()('src/main/runtime/taskStrategy.ts');
  const strategy = { ...resolveTaskStrategy('研究公开数据'), minSources: 1, minHosts: 1 };
  const candidates = [{ url: 'https://cdn.example.org/chart.png', alt: '原文图表', sourceUrl: 'https://example.org/report' }];
  const evidence = collectTaskEvidence(`网页标题: 核验报告\n链接: https://example.org/report\n图片候选: ${JSON.stringify(candidates)}\n正文:\n${'已取得原文依据。'.repeat(10)}`, strategy);
  assert.deepEqual(JSON.parse(JSON.stringify(evidence.images)), candidates);
  const answer = '[原文](https://example.org/report)\n\n![原文图表](https://cdn.example.org/chart.png "https://example.org/report")';
  assert.deepEqual(Array.from(evaluateTaskEvidence(strategy, [evidence], answer)), []);
  assert.ok(evaluateTaskEvidence(strategy, [evidence], answer.replace('chart.png', 'invented.png')).some(item => item.includes('配图尚无')));
  assert.ok(evaluateTaskEvidence(strategy, [evidence], answer.replace('"https://example.org/report"', '"https://example.org/other"')).some(item => item.includes('不一致')));
});

function imageLoader(request, image = {}) {
  return createTsLoader({
    './reportImageRequest': { requestReportImage: request },
    electron: { nativeImage: { createFromBuffer: () => ({ isEmpty: () => false, getSize: () => ({ width: 640, height: 360 }), toDataURL: () => 'data:image/png;base64,fixture', ...image }) } },
  }, globals)('src/main/runtime/reportImages.ts');
}

test('selected images are downloaded once, decoded and embedded with captions and page sources', async () => {
  let calls = 0;
  const { prepareReportImages } = imageLoader(async (_url, headers) => {
    calls++;
    assert.equal(headers.referer, 'https://example.org/report');
    return new Response(Buffer.from('fixture image'), { headers: { 'content-type': 'image/png' } });
  });
  const content = '![核验图](https://cdn.example.org/chart.png "https://example.org/report")\n\n![重复图](https://cdn.example.org/chart.png "https://example.org/report")';
  const images = await prepareReportImages(content);
  assert.equal(calls, 1);
  assert.equal(images.get('https://cdn.example.org/chart.png').dataUrl, 'data:image/png;base64,fixture');
  const { createReportHtml } = createTsLoader()('src/main/runtime/reportTemplate.ts');
  const html = createReportHtml('图文报告', content, images).html;
  assert.ok(html.includes('<img src="data:image/png;base64,fixture"'));
  assert.ok(html.includes('href="https://example.org/report"'));
  assert.ok(!html.includes('<img src="https:'));
});

test('PPT embeds selected images, preserves clickable citations and paginates long sections', async () => {
  const sourceUrl = 'https://example.org/device';
  const url = 'https://cdn.example.org/front.png';
  const { createPptxReport } = createTsLoader({ './reportImages': {
    httpImageUrl: value => /^https?:\/\//.test(value) ? value : null,
    prepareReportImages: async () => new Map([[url, { sourceUrl, width: 400, height: 800,
      dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWisAAAAASUVORK5CYII=' }]]),
  } })('src/main/runtime/pptxReport.ts');
  const lines = Array.from({ length: 30 }, (_, index) => `- 参数 ${index + 1}：测试内容`);
  const pptx = await createPptxReport('新品对照', [{ title: '机型 A',
    content: `![正面外观](${url} "${sourceUrl}")\n\n${lines.join('\n')}\n\n[发布原文](${sourceUrl})` }]);
  const zip = await JSZip.loadAsync(await pptx.write({ outputType: 'nodebuffer' }));
  const slides = await Promise.all(zip.file(/^ppt\/slides\/slide\d+\.xml$/).map(entry => entry.async('string')));
  const relations = await Promise.all(zip.file(/^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/).map(entry => entry.async('string')));
  assert.ok(slides.length > 2);
  assert.equal(zip.file(/^ppt\/media\/.+\.png$/).length, 1);
  assert.match(slides[1], /<p:pic>/);
  assert.match(slides[1], /正面外观/);
  assert.match(slides.join(''), /参数 30：测试内容/);
  assert.match(slides.join(''), /发布原文/);
  assert.doesNotMatch(slides.join(''), /cdn\.example\.org/);
  assert.ok(relations.some(xml => xml.includes(`Target="${sourceUrl}"`)));
});

test('failed, oversized, undecodable and private redirect images degrade to explicit notes', async () => {
  for (const [request, decoder] of [
    [async () => new Response('denied', { status: 403 }), {}],
    [async () => new Response('html', { headers: { 'content-type': 'text/html' } }), {}],
    [async () => new Response('big', { headers: { 'content-type': 'image/png', 'content-length': String(4 * 1024 * 1024) } }), {}],
    [async () => new Response('x', { headers: { 'content-type': 'image/png' } }), { isEmpty: () => true }],
    [async url => { if (url.includes('private')) throw new Error('不读取本地或内网图片'); return new Response(null, { status: 302, headers: { location: 'https://private.invalid/image' } }); }, {}],
  ]) {
    const assets = await imageLoader(request, decoder).prepareReportImages('![资料图](https://cdn.example.org/x.png)');
    const image = assets.get('https://cdn.example.org/x.png');
    assert.ok(image.error);
    assert.equal(image.dataUrl, undefined);
    const html = createTsLoader()('src/main/runtime/reportTemplate.ts').createReportHtml('测试', '![资料图](https://cdn.example.org/x.png)', assets).html;
    assert.ok(html.includes('图片未能嵌入'));
    assert.ok(!html.includes('<img'));
  }
});

test('image budget is bounded and task cancellation propagates instead of becoming a success note', async () => {
  let calls = 0;
  const loader = imageLoader(async () => { calls++; return new Response('x', { headers: { 'content-type': 'image/png' } }); });
  const content = Array.from({ length: 20 }, (_, i) => `![图${i}](https://cdn.example.org/${i}.png)`).join('\n\n');
  const assets = await loader.prepareReportImages(content);
  assert.equal(calls, 8);
  assert.equal([...assets.values()].filter(item => item.dataUrl).length, 8);
  const cancellation = new AbortController();
  const load = createTsLoader({ './reportImageRequest': { requestReportImage: async () => { cancellation.abort(new Error('user cancelled')); throw new Error('aborted'); } } }, globals);
  const { withToolSignal } = load('src/main/runtime/toolContext.ts');
  await assert.rejects(withToolSignal(cancellation.signal, () => load('src/main/runtime/reportImages.ts').prepareReportImages(content)), /user cancelled/);
});

test('image requests reject local and mapped addresses and pin the validated DNS result', async () => {
  let connections = 0;
  const request = (_url, options, onResponse) => {
    const emitter = new EventEmitter();
    emitter.end = () => options.lookup('example.org', {}, (error, address) => {
      if (error) { emitter.emit('error', error); return; }
      assert.equal(address, '93.184.216.34'); connections++;
      const response = Readable.from([Buffer.from('png')]);
      response.statusCode = 200; response.headers = { 'content-type': 'image/png' };
      onResponse(response);
    });
    return emitter;
  };
  const load = createTsLoader({
    'node:dns/promises': { lookup: async host => [{ address: host === 'private.example' ? '127.0.0.1' : '93.184.216.34', family: 4 }] },
    'node:http': { request }, 'node:https': { request },
  }, globals);
  const { requestReportImage, isPublicImageAddress } = load('src/main/runtime/reportImageRequest.ts');
  for (const address of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fc00::1']) assert.equal(isPublicImageAddress(address), false);
  for (const url of ['file:///x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://localhost/x', 'https://u:p@example.org/x']) assert.throws(() => requestReportImage(url, {}, new AbortController().signal));
  await assert.rejects(requestReportImage('https://private.example/x', {}, new AbortController().signal), /内网/);
  const response = await requestReportImage('https://example.org/x', {}, new AbortController().signal);
  assert.equal(await response.text(), 'png');
  assert.equal(connections, 1);
});
