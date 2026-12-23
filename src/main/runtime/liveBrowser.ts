import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { scenario } from './browserCheck';
import type { z } from 'zod';
import { getToolPermissions, isProjectOperationAllowed } from './toolPermissions';
import { assertWorkspaceAccess, projectExecution } from './workspaces';
import { currentProjectRoot } from './projectContext';

type Spec = z.infer<typeof scenario>;
export function browserTarget(page: string) {
  const url = new URL(page);
  if (!/^http:\/\/127\.0\.0\.1:\d+(?:\/|$)/.test(page) || !url.port || url.username || url.password)
    throw new Error('仅支持 http://127.0.0.1:端口/ 本机开发页面。');
  const root = currentProjectRoot();
  if (!root || projectExecution(root) !== 'host' || !isProjectOperationAllowed('host') || !getToolPermissions().allowNetwork)
    throw new Error('访问本机开发页面需要宿主及网络权限。');
  assertWorkspaceAccess(root);
  return url;
}

export async function liveBrowser(spec: Spec, directory: string, signal?: AbortSignal) {
  const target = browserTarget(spec.page);
  const stop = AbortSignal.any([AbortSignal.timeout(60000), ...(signal ? [signal] : [])]);
  stop.throwIfAborted();
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : 'chrome',
    chromiumSandbox: true, headless: true, timeout: 15000 });
  const close = () => { void browser.close().catch(() => {}); };
  stop.addEventListener('abort', close, { once: true });
  try {
    stop.throwIfAborted();
    const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block',
      viewport: { width: 1000, height: 600 } });
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', async route => {
      const request = route.request();
      if (new URL(request.url()).origin !== target.origin || request.method() !== 'GET') return route.abort();
      try {
        browserTarget(spec.page);
        const response = await route.fetch({ maxRedirects: 0, timeout: 5000 });
        if (response.status() >= 300 && response.status() < 400) return await route.abort();
        await route.fulfill({ response });
      } catch { await route.abort().catch(() => {}); }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}); });
    const errors: string[] = [];
    page.on('pageerror', e => { if (errors.length < 10) errors.push(e.message.slice(0, 300)); });
    const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 10000 });
    if (!response?.ok()) throw new Error('开发页面加载失败。');
    mkdirSync(directory, { recursive: true });
    const records = [];
    for (const [step, item] of spec.steps.entries()) {
      stop.throwIfAborted();
      browserTarget(spec.page);
      const locator = page.locator('css=' + item.selector);
      let failure = '';
      try {
        if (item.action === 'click') await locator.click();
        else if (item.action === 'fill') await locator.fill(item.value);
        else {
          await locator.waitFor({ state: 'visible' });
          await page.waitForFunction(({ selector, text }) =>
            (document.querySelector(selector) as HTMLElement | null)?.innerText?.includes(text),
            { selector: item.selector, text: item.text });
        }
      } catch (e) { failure = String(e).slice(0, 400); }
      stop.throwIfAborted();
      await page.screenshot({ path: join(directory, step + '.png'), timeout: 5000 });
      const passed = !failure && !errors.length;
      records.push({ step, action: item.action, selector: item.selector, passed, failure, errors: [...errors] });
      writeFileSync(join(directory, 'checks.json'), JSON.stringify(records, null, 2));
      if (!passed) break;
    }
    return records;
  } finally {
    stop.removeEventListener('abort', close);
    await browser.close();
  }
}
