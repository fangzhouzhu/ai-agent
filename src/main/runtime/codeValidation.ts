import * as path from 'node:path';
import ts from 'typescript';

export const isCodeFile = (file: string) => /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file);

function inlineScripts(html: string) {
  const scripts: string[] = [];
  for (const match of html.matchAll(/<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const [, attributes, source] = match;
    if (!source?.trim() || /\bsrc\s*=/i.test(attributes)) continue;
    const type = attributes.match(/(?:^|\s)type\s*=\s*["']?([^\s"']*)/i)?.[1];
    if (type && !/^(?:module|(?:text|application)\/(?:java|ecma)script)$/i.test(type)) continue;
    scripts.push(source);
  }
  return scripts;
}

export function checkHtmlScripts(file: string, html: string): string {
  const scripts = inlineScripts(html);
  scripts.forEach((source, index) => validateCodeEdit(`${file}#script-${index + 1}.js`, '', source));
  return scripts.length
    ? `${file} 的 ${scripts.length} 段内嵌 JavaScript 已通过静态语法检查。未运行页面。`
    : `${file} 中未找到可检查的内嵌 JavaScript。未运行页面。`;
}

export function validateCodeEdit(file: string, before: string, after: string): void {
  if (/\.html?$/i.test(file) && before !== after) {
    const previous = inlineScripts(before);
    inlineScripts(after).forEach((source, index) => {
      validateCodeEdit(`${file}#script-${index + 1}.js`, previous[index] ?? '', source);
    });
    return;
  }
  if (!isCodeFile(file) || before === after) return;
  if (Buffer.byteLength(after) > 1_000_000) throw new Error('代码文件超过 1 MiB，无法完成编辑前语法校验。');
  const kind = /\.tsx$/i.test(file) ? ts.ScriptKind.TSX : /\.jsx$/i.test(file) ? ts.ScriptKind.JSX : /\.[cm]?js$/i.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const diagnostics = (text: string) => (ts.createSourceFile(path.basename(file), text, ts.ScriptTarget.Latest, true, kind) as ts.SourceFile & { parseDiagnostics: readonly ts.DiagnosticWithLocation[] }).parseDiagnostics;
  const existing = new Map<string, number>();
  const key = (item: ts.Diagnostic) => `${item.code}:${ts.flattenDiagnosticMessageText(item.messageText, ' ')}`;
  for (const error of diagnostics(before)) existing.set(key(error), (existing.get(key(error)) ?? 0) + 1);
  for (const error of diagnostics(after)) {
    const count = existing.get(key(error)) ?? 0;
    if (count > 0) { existing.set(key(error), count - 1); continue; }
    const position = error.file?.getLineAndCharacterOfPosition(error.start ?? 0);
    throw new Error(`代码语法校验失败：${path.basename(file)}:${(position?.line ?? 0) + 1}:${(position?.character ?? 0) + 1} ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}。文件未修改，请定位实际组件或样式后重新编辑。`);
  }
}
