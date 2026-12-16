import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { app } from 'electron';
import { assertWorkspaceAccess, containsPath } from './workspaces';
import { currentProjectChanges, currentProjectRoot } from './projectContext';
import { atomicWriteJsonSync } from './persistence';
import { prepareFileOperation, validateFileOperation, withFileOperationLock, type FileOperationPlan } from './fileOperations';
import type { CodeChange, DiffLine, CodeDiff } from '../../shared/codeChanges';

type Snapshot = { change: CodeChange; root: string; before: string | null; after: string | null };
type BeforeFile = { filePath: string; text: string | null };
const directory = () => path.join(app.getPath('userData'), 'ai-agent', 'code-changes');
const recordPath = (id: string) => {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('改动记录 ID 无效。');
  return path.join(directory(), `${id}.json`);
};
function textAt(file: string): string | null {
  assertWorkspaceAccess(file, 'read');
  if (!fs.existsSync(file)) return null;
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 1_000_000) throw new Error('变更预览仅支持不超过 1 MiB 的文本文件。');
  const bytes = fs.readFileSync(file);
  if (bytes.includes(0)) throw new Error('二进制文件不生成文本差异。');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

export function diffText(before: string | null, after: string | null): DiffLine[] {
  const split = (text: string | null) => !text ? [] : text.replace(/\r\n/g, '\n').split('\n').slice(0, text.endsWith('\n') ? -1 : undefined);
  const old = split(before), next = split(after);
  let prefix = 0, suffix = 0;
  while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) prefix++;
  while (suffix < old.length - prefix && suffix < next.length - prefix && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  const a = old.slice(prefix, old.length - suffix), b = next.slice(prefix, next.length - suffix);
  const output: DiffLine[] = [];
  let oldLine = 1, newLine = 1;
  const add = (kind: DiffLine['kind'], text: string) => output.push({ kind, text, ...(kind !== 'added' ? { oldLine: oldLine++ } : {}), ...(kind !== 'removed' ? { newLine: newLine++ } : {}) });
  for (let i = 0; i < prefix; i++) add('context', old[i]);
  // Trim common regions first; bound work for complete file rewrites.
  if ((a.length + 1) * (b.length + 1) <= 1_000_000) {
    const width = b.length + 1, table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i * width + j] = a[i] === b[j] ? 1 + table[(i + 1) * width + j + 1] : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) { add('context', a[i++]); j++; }
      else if (i < a.length && (j === b.length || table[(i + 1) * width + j] >= table[i * width + j + 1])) add('removed', a[i++]);
      else add('added', b[j++]);
    }
  } else { a.forEach(text => add('removed', text)); b.forEach(text => add('added', text)); }
  for (let i = old.length - suffix; i < old.length; i++) add('context', old[i]);
  // A terminal newline change is still an edit, even when visible lines match.
  if (before !== null && after !== null && before !== after && !output.some(line => line.kind !== 'context')) {
    if (before !== null) output.push({ kind: 'removed', text: '（文件末尾换行变化）' });
    if (after !== null) output.push({ kind: 'added', text: '（文件末尾换行变化）' });
  }
  return output;
}

function readSnapshot(id: string): Snapshot {
  const value = JSON.parse(fs.readFileSync(recordPath(id), 'utf8')) as Snapshot;
  if (!value?.change || value.change.id !== id || typeof value.root !== 'string' || !path.isAbsolute(value.root) || typeof value.change.filePath !== 'string' || !containsPath(value.root, value.change.filePath) || ![value.before, value.after].every(text => text === null || typeof text === 'string')) throw new Error('改动快照无效。');
  const checked = assertWorkspaceAccess(value.change.filePath, 'read');
  if (!containsPath(value.root, checked)) throw new Error('改动路径超出项目。');
  return value;
}
export function getCodeChanges(ids: string[]): CodeChange[] {
  if (!Array.isArray(ids) || ids.length > 100) throw new Error('改动记录参数无效。');
  return ids.map(id => readSnapshot(id).change);
}
export function readCodeDiff(id: string): CodeDiff {
  const snapshot = readSnapshot(id);
  return { change: snapshot.change, lines: diffText(snapshot.before, snapshot.after) };
}
export function verifyProjectChanges(): Promise<void> {
  return withFileOperationLock(async () => {
    for (const change of currentProjectChanges()?.values() ?? []) {
      if (textAt(change.filePath) !== readSnapshot(change.id).after) {
        throw new Error(`文件内容与本轮变更记录不一致：${change.relativePath}`);
      }
    }
  });
}
export function captureCodeBefore(plan: Pick<FileOperationPlan, 'accesses'>): BeforeFile[] {
  const root = currentProjectRoot();
  if (!root || !currentProjectChanges()) return [];
  return plan.accesses.filter(item => item.access !== 'read' && !item.tree).flatMap(item => {
    if (!containsPath(root, item.path)) return [];
    try { return [{ filePath: item.path, text: textAt(item.path) }]; } catch { return []; }
  });
}
export function recordCodeChanges(files: BeforeFile[]): void {
  const root = currentProjectRoot(), changes = currentProjectChanges();
  if (!root || !changes) return;
  for (const file of files) {
    let after: string | null;
    try { after = textAt(file.filePath); } catch { continue; }
    if (after === file.text) continue;
    const previous = changes.get(file.filePath);
    const before = previous ? readSnapshot(previous.id).before : file.text;
    if (previous && before === after) {
      const snapshot = readSnapshot(previous.id);
      snapshot.change.reverted = true;
      atomicWriteJsonSync(recordPath(previous.id), JSON.stringify(snapshot));
      changes.delete(file.filePath);
      continue;
    }
    const lines = diffText(before, after);
    const change: CodeChange = { id: previous?.id ?? randomUUID(), filePath: file.filePath, relativePath: path.relative(root, file.filePath).split(path.sep).join('/'), added: lines.filter(line => line.kind === 'added').length, removed: lines.filter(line => line.kind === 'removed').length, reverted: false };
    fs.mkdirSync(directory(), { recursive: true });
    atomicWriteJsonSync(recordPath(change.id), JSON.stringify({ change, root, before, after } satisfies Snapshot));
    changes.set(file.filePath, change);
  }
}
export function undoCodeChanges(ids: string[]): Promise<CodeChange[]> {
  return withFileOperationLock(async () => {
    if (!Array.isArray(ids) || ids.length > 100 || new Set(ids).size !== ids.length) throw new Error('改动记录参数无效。');
    const snapshots = ids.map(readSnapshot);
    if (new Set(snapshots.map(snapshot => snapshot.change.filePath)).size !== snapshots.length) throw new Error('同一文件的多个历史版本不能同时撤销，请选择一个版本。');
    // Validate every target before changing any file.
    const prepared = snapshots.filter(snapshot => !snapshot.change.reverted).map(snapshot => {
      const target = snapshot.change.filePath;
      if (textAt(target) !== snapshot.after) throw new Error(`文件已有后续修改，无法安全撤销：${snapshot.change.relativePath}`);
      assertWorkspaceAccess(target, snapshot.before === null ? 'delete' : 'write');
      const plan = prepareFileOperation(snapshot.before === null ? 'delete_file' : 'write_file', { filePath: target, ...(snapshot.before === null ? {} : { content: snapshot.before }) }, { restoreSnapshot: true })!;
      return { snapshot, plan };
    });
    for (const { snapshot, plan } of prepared) {
      validateFileOperation(plan);
      const target = snapshot.change.filePath;
      if (snapshot.before === null) fs.unlinkSync(target);
      else {
        const temporary = path.join(path.dirname(target), `.centibot-undo-${randomUUID()}.tmp`);
        try {
          fs.writeFileSync(temporary, snapshot.before, { flag: 'wx', mode: fs.existsSync(target) ? fs.statSync(target).mode : undefined });
          validateFileOperation(plan);
          fs.renameSync(temporary, target);
        } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
      }
      snapshot.change.reverted = true;
      atomicWriteJsonSync(recordPath(snapshot.change.id), JSON.stringify(snapshot));
    }
    return snapshots.map(snapshot => snapshot.change);
  });
}
