import * as path from 'node:path';
import ts from 'typescript';

export const isCodeFile = (file: string) => /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file);

export function validateCodeEdit(file: string, before: string, after: string): void {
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
