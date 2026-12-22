import { randomUUID } from 'node:crypto';
import { BrowserWindow, session } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { runWithSignal } from './async';

const selector = z.string().min(1).max(256);
export const scenario = z.object({
  page: z.string().min(1).max(512),
  steps: z.array(z.discriminatedUnion('action', [
    z.object({ action: z.literal('fill'), selector, value: z.string().max(1000) }).strict(),
    z.object({ action: z.literal('click'), selector }).strict(),
    z.object({ action: z.literal('expect'), selector, text: z.string().max(500) }).strict(),
  ])).min(1).max(30),
}).strict().refine(s => s.steps.some(step => step.action === 'expect'), '至少需要一个 expect 断言。');
type Step = z.infer<typeof scenario>['steps'][number];

// Serialized into an isolated world. Never interpolate scenario text as executable source.
function interact(step: Step) {
  const el = document.querySelector(step.selector);
  if (!(el instanceof HTMLElement) || !el.getClientRects().length) return false;
  if (step.action === 'expect') return el.innerText.includes(step.text);
  if (el.matches(':disabled')) return false;
  if (step.action === 'click') el.click();
  else {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) || el.type === 'file' || el.readOnly) return false;
    el.focus();
    el.value = step.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return true;
}

function isolatedPage(runId: string, html: string, scripts: boolean) {
  const isolated = session.fromPartition('check-' + runId, { cache: false });
  isolated.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on('will-download', e => e.preventDefault());
  const policy = "default-src 'none'; script-src " + (scripts ? "'unsafe-inline'" : "'none'") + "; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
  const url = 'data:text/html;charset=utf-8,' + encodeURIComponent(
    '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">' + html);
  isolated.webRequest.onBeforeRequest((request, done) => done({ cancel: request.resourceType !== 'mainFrame' || request.url !== url }));
  const win = new BrowserWindow({ show: false, width: 1000, height: 600, useContentSize: true,
    webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, devTools: false, backgroundThrottling: false, disableDialogs: true } });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', e => e.preventDefault());
  return { wc, url, close: async () => {
    if (!win.isDestroyed()) win.destroy();
    isolated.webRequest.onBeforeRequest(null);
    await isolated.clearStorageData();
  } };
}

// Automatic checks never run page scripts, save screenshots or send markup
// outside the isolated session. Interactive scenarios remain opt-in.
export async function previewLocalHtml(html: string, signal?: AbortSignal, thumbnail?: (jpeg: string) => void) {
  const page = isolatedPage(randomUUID(), html, false);
  try {
    return await runWithSignal(async abort => {
      await page.wc.loadURL(page.url);
      abort.throwIfAborted();
      const result = await page.wc.executeJavaScriptInIsolatedWorld(999, [{ code:
        '({text:!!document.body.textContent.trim(),elements:document.body.querySelectorAll("*").length,svg:[...document.querySelectorAll("svg")].filter(x=>x.getBoundingClientRect().width && x.getBoundingClientRect().height).length})' }]);
      if ((!result.elements && !result.text) || (/<svg[\s>]/i.test(html) && !result.svg)) throw new Error('页面没有正文元素或 SVG 布局尺寸为零。');
      if (thumbnail) {
        // An unavailable compositor must not turn a successful layout check into a failure.
        const image = await runWithSignal(() => page.wc.capturePage(), {
          signal: abort, timeoutMs: 1500, label: '静态布局缩略图',
        }).catch(() => undefined);
        abort.throwIfAborted();
        if (image && !image.isEmpty()) {
          const bytes = image.resize({ width: 240 }).toJPEG(80);
          if (bytes.length <= 32_768) thumbnail('data:image/jpeg;base64,' + bytes.toString('base64'));
        }
      }
      return '隔离浏览器已加载静态布局，正文元素 ' + result.elements + ' 个，有尺寸的 SVG ' + result.svg + ' 个。未运行页面脚本或检查动画。';
    }, { signal, timeoutMs: 10000, label: '隔离页面检查' });
  } finally { await page.close(); }
}

export async function checkPage(runId: string, directory: string, html: string, steps: Step[], signal?: AbortSignal) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const { wc, url, close } = isolatedPage(runId, html, true);
  const records: { step: number; action: string; passed: boolean; screenshot?: string }[] = [];
  const save = () => writeFileSync(join(directory, 'assertions.json'), JSON.stringify({ runId, records }, null, 2));
  const capture = async (action: string, passed: boolean) => {
    const step = records.length;
    const image = await wc.capturePage();
    if (image.isEmpty()) throw new Error('页面截图为空。');
    const screenshot = step + '.png';
    writeFileSync(join(directory, screenshot), image.toPNG());
    records.push({ step, action, passed, screenshot });
    save();
  };
  try {
    await runWithSignal(async abort => {
      await wc.loadURL(url);
      await capture('load', true);
      for (const step of steps) {
        let passed = false;
        const deadline = Date.now() + 2500;
        do {
          abort.throwIfAborted();
          passed = await wc.executeJavaScriptInIsolatedWorld(999, [{ code: '(' + interact.toString() + ')(' + JSON.stringify(step) + ')' }]);
          await new Promise(resolve => setTimeout(resolve, 60));
        } while (!passed && Date.now() < deadline);
        abort.throwIfAborted();
        await capture(step.action, passed);
        if (!passed) break;
      }
    }, { signal, timeoutMs: 30000, label: '页面验证' });
  } catch {
    records.push({ step: records.length, action: steps[records.length - 1]?.action ?? 'load', passed: false });
    save();
  } finally { await close(); }
  return records;
}
