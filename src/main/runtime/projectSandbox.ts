import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative as relativePath } from 'node:path';
import ts from 'typescript';
import { textAt } from './changeSet';
import { checkHtmlScripts } from './codeValidation';
import { previewLocalHtml } from './browserCheck';
import type { SafeCheck } from './projectRisk';
import { assertWorkspaceAccess } from './workspaces';

export function snapshotProject(entry: string, signal?: AbortSignal, workspace = false) {
  if (entry && entry !== '-' && (isAbsolute(entry) || entry.includes('..') || !/^[\w./\\-]+\.[cm]?js$/.test(entry)))
    throw new Error('隔离脚本路径无效。');
  const root = mkdtempSync(join(tmpdir(), 'sage-check-'));
  const dispose = () => {
    if (relativePath(tmpdir(), root).match(/^sage-check-[a-zA-Z0-9]{6}$/))
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  };
  let count = 0, bytes = 0;
  function copy(relative: string, depth: number) {
    if (depth > 20) throw new Error('隔离检查的项目层级过深。');
    for (const item of readdirSync(assertWorkspaceAccess(relative), { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (++count > (workspace ? 80000 : 2000)) throw new Error('隔离检查超过文件数量限制。');
      if (item.name.startsWith('.') || (!workspace && item.name.toLowerCase() === 'node_modules') || item.isSymbolicLink()) continue;
      if (workspace && relative === '.' && /^dist$/i.test(item.name)) continue;
      const name = join(relative, item.name);
      const dest = join(root, name);
      if (item.isDirectory()) {
        if (!relativePath(assertWorkspaceAccess(name), root)) continue;
        mkdirSync(dest);
        copy(name, depth + 1);
      } else if (item.isFile() && /(?:\.[cm]?[jt]sx?|\.html?|\.svg|\.css|\.md|\.txt|\.json)$/i.test(item.name)) {
        const source = assertWorkspaceAccess(name);
        const stat = lstatSync(source);
        if (!stat.isFile() || stat.nlink !== 1) throw new Error('隔离检查不复制链接。');
        bytes += stat.size;
        if (stat.size > (workspace ? 16_000_000 : 1_000_000) || bytes > (workspace ? 256_000_000 : 16_000_000)) throw new Error('隔离源码快照超过限制。');
        copyFileSync(source, dest);
      }
    }
  }
  try {
    copy('.', 0);
    if (workspace) mkdirSync(join(root, 'dist'));
    if (entry && entry !== '-' && !lstatSync(join(root, entry), { throwIfNoEntry: false })?.isFile())
      throw new Error('隔离快照中没有指定脚本。');
    return { root, dispose };
  } catch (error) { dispose(); throw error; }
}

// Keep the compiler and its standard library inside the disposable sandbox.
// Even compiler configuration and TypeScript imports cannot grant host reads.
export function stageCompiler(root: string, args: string[]) {
  const lib = dirname(ts.sys.getExecutingFilePath());
  const dest = join(root, '.sage-compiler');
  mkdirSync(dest);
  copyFileSync(join(lib, 'typescript.js'), join(dest, 'typescript.cjs'));
  for (const file of readdirSync(lib)) {
    if (/^lib(?:\.[\w.-]+)?\.d\.ts$/.test(file)) copyFileSync(join(lib, file), join(dest, file));
  }
  return [
    "const ts = require('./.sage-compiler/typescript.cjs');",
    "const sys = { ...ts.sys, writeFile() {}, createDirectory() {} };",
    'ts.executeCommandLine(sys, () => {}, ' + JSON.stringify(args) + ');',
  ].join('\n');
}

export async function verifySource(check: Extract<SafeCheck, { file: string }>, signal?: AbortSignal) {
  if (isAbsolute(check.file)) throw new Error('仅允许项目内相对路径。');
  const file = assertWorkspaceAccess(check.file);
  if (lstatSync(file).nlink !== 1) throw new Error('隔离检查不支持硬链接。');
  const source = textAt(file);
  if (!source) throw new Error('待验证文件为空。');
  if (check.kind === 'html') {
    const syntax = checkHtmlScripts(check.file, source);
    return syntax + '\n' + await previewLocalHtml(source, signal);
  }
  const result = ts.transpileModule(source, {
    fileName: check.file, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const error = result.diagnostics?.find(d => d.category === ts.DiagnosticCategory.Error);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return '已在内存中完成单文件 TypeScript 转译，未执行产物或检查跨文件类型。';
}
