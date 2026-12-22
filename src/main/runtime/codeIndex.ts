import ts from 'typescript';
import * as path from 'node:path';
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { currentProjectRoot } from './projectContext';
import { assertWorkspaceAccess } from './workspaces';
import { isProjectOperationAllowed } from './toolPermissions';

const ignored = new Set(['node_modules', 'out', 'dist', 'coverage', 'build', 'vendor', 'target']);
const source = /\.[cm]?[jt]sx?$/i;

// One immutable snapshot per query. Module resolution only sees authorized in-memory project files.
export class CodeIndex {
  private files = new Map<string, string>();
  private dirs = new Set<string>();
  private bytes = 0;
  private root = currentProjectRoot()!;
  private scan(dir: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    this.dirs.add(dir);
    if (this.dirs.size > 4000) throw new Error('目录数量超出语义索引限制。');
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const name = path.join(dir, entry.name);
      if (entry.isDirectory() && !ignored.has(entry.name)) this.scan(assertWorkspaceAccess(name), signal);
      if (!entry.isFile() || !source.test(entry.name)) continue;
      const stat = lstatSync(assertWorkspaceAccess(name));
      if (stat.nlink > 1 || stat.isSymbolicLink()) continue;
      this.bytes += stat.size;
      if (this.files.size >= 2500 || this.bytes > 16_000_000) throw new Error('语义索引超过 2500 个文件或 16 MB，请打开更小的项目。');
      this.files.set(name, readFileSync(name, 'utf8'));
    }
  }

  query(method: 'textDocument/definition' | 'textDocument/references', file: string,
    position: { line: number; character: number }, signal?: AbortSignal) {
    if (!this.root || this.root !== currentProjectRoot() || !isProjectOperationAllowed('read')) throw new Error('未授权项目索引。');
    this.files.clear();
    this.dirs.clear();
    this.bytes = 0;
    this.scan(assertWorkspaceAccess(this.root), signal);
    const name = assertWorkspaceAccess(file);
    const normalize = (f: string) => path.resolve(this.root, f);
    const host: ts.LanguageServiceHost = {
      getCompilationSettings: () => ({ allowJs: true, noLib: true, types: [], jsx: ts.JsxEmit.Preserve,
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.Latest }),
      getCurrentDirectory: () => this.root, getDefaultLibFileName: () => 'lib.d.ts',
      getScriptFileNames: () => [...this.files.keys()], getScriptVersion: () => '1',
      getScriptSnapshot: f => {
        const text = this.files.get(normalize(f));
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
      },
      fileExists: f => this.files.has(normalize(f)), readFile: f => this.files.get(normalize(f)),
      directoryExists: f => this.dirs.has(normalize(f)),
    };
    const service = ts.createLanguageService(host);
    try {
      const program = service.getProgram()!;
      const target = program.getSourceFile(name);
      if (!target) throw new Error('目标不是已索引的 JS/TS 文件。');
      const { line, character } = position;
      if (![line, character].every(i => Number.isInteger(i) && i >= 0) ||
        character >= (target.text.split(/\r?\n/)[line]?.length ?? 0)) throw new Error('符号位置超出源码范围。');
      const offset = target.getPositionOfLineAndCharacter(line, character);
      const hits = method === 'textDocument/definition' ? service.getDefinitionAtPosition(name, offset)
        : service.getReferencesAtPosition(name, offset);
      return (hits ?? []).map(hit => {
        const sf = program.getSourceFile(hit.fileName)!;
        const start = sf.getLineAndCharacterOfPosition(hit.textSpan.start);
        const end = sf.getLineAndCharacterOfPosition(hit.textSpan.start + hit.textSpan.length);
        return { file: path.relative(this.root, hit.fileName).replaceAll('\\', '/'), range: { start, end } };
      });
    } finally { service.dispose(); }
  }
}

export function symbols(input: string, signal?: AbortSignal) {
  const match = /^(definition|references) (.+):(\d+):(\d+)$/.exec(input);
  if (!match) throw new Error('请输入 definition 或 references，后接 文件:行:列，行列从 1 开始。');
  const hits = new CodeIndex().query(match[1] === 'definition' ? 'textDocument/definition' : 'textDocument/references',
    match[2], { line: Number(match[3]) - 1, character: Number(match[4]) - 1 }, signal);
  return hits.length ? '共 ' + hits.length + ' 处（最多显示 200 处）\n\n' + hits.slice(0, 200)
    .map(h => '- ' + h.file + ':' + (h.range.start.line + 1) + ':' + (h.range.start.character + 1)).join('\n') : '没有找到符号位置。';
}
