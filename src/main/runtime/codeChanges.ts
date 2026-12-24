import { previewKindOf, type FilePreview } from '../../shared/preview';
import { dataRoot } from './dataLocation'
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { textAt, prepareEdit, commitEdits, type Edit } from './changeSet';
import { assertWorkspaceAccess, containsPath } from './workspaces';
import { currentProjectChanges, currentProjectRoot } from './projectContext';
import { atomicWriteJsonSync } from './persistence';
import { withFileOperationLock, type FileOperationPlan } from './fileOperations';
import type { CodeChange, DiffLine, CodeDiff } from '../../shared/codeChanges';

type Snapshot = { originalMode?: number; change: CodeChange; root: string; before: string | null; after: string | null };
type BeforeFile = { filePath: string; text: string | null };
const directory = () => path.join(dataRoot(), 'code-changes');
const recordPath = (id: string) => {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('改动记录 ID 无效。');
  return path.join(directory(), `${id}.json`);
};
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
export function previewChange(id: string): FilePreview {
  // Revalidate the current workspace grant even when a snapshot predates revocation.
  const { change, after } = readSnapshot(id);
  const kind = previewKindOf(change.filePath);
  if (after === null || (kind !== 'html' && kind !== 'text')) throw new Error('此版本没有可预览的文本。');
  if (Buffer.byteLength(after) > 8 * 1024 * 1024) throw new Error('历史版本超过 8MB，无法预览。');
  return { name: path.basename(change.filePath), content: after, kind };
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
  if (!currentProjectRoot() || !currentProjectChanges()) return;
  const edits = files.flatMap(({ filePath, text }) => {
    const after = textAt(filePath);
    return text === after ? [] : [{ filePath, before: text, after }];
  });
  const items = buildSnapshots(edits);
  publishSnapshots(items);
  updateChanges(items);
}

// A crash may leave the previous diff, the updated diff, or no diff at all.
// Rebuild from the first pre-edit contents without applying the patch again.
export function reconcileChanges(edits: Edit[]) {
  const changes = currentProjectChanges()!;
  const missing: BeforeFile[] = [];
  for (const edit of edits) {
    if (textAt(edit.filePath) !== edit.after) throw new Error('恢复期间文件已变化：' + edit.filePath);
    const change = changes.get(edit.filePath);
    const prior = change && readSnapshot(change.id);
    if (prior?.after === edit.after) continue;
    if (prior && prior.after !== edit.before) throw new Error('变更记录冲突：' + edit.filePath);
    missing.push({ filePath: edit.filePath, text: edit.before });
  }
  recordCodeChanges(missing);
}

export function undoCodeChanges(ids: string[]): Promise<CodeChange[]> {
  return withFileOperationLock(async () => {
    if (!Array.isArray(ids) || ids.length > 100 || new Set(ids).size !== ids.length) throw new Error('改动记录参数无效。');
    const snapshots = ids.map(readSnapshot);
    if (new Set(snapshots.map(snapshot => snapshot.change.filePath)).size !== snapshots.length) throw new Error('同一文件的多个历史版本不能同时撤销，请选择一个版本。');
    const active = snapshots.filter(item => !item.change.reverted);
    const edits = active.map(({ change, before, after, originalMode }) => {
      if (textAt(change.filePath) !== after) throw new Error('文件已有后续修改，无法安全撤销：' + change.relativePath);
      const edit = prepareEdit({ filePath: change.filePath, before: after, after: before }, true);
      if (after === null && originalMode !== undefined) edit.mode = originalMode;
      return edit;
    });
    commitEdits(edits, () => publishSnapshots(active.map(item => ({
      ...item, change: { ...item.change, reverted: true },
    }))));
    return snapshots.map(item => ({ ...item.change, reverted: true }));
  });
}

// Keep the existing single-file diff IDs and compensate partially published metadata.
function publishSnapshots(items: Snapshot[]) {
  const previous = items.map(item => {
    const file = recordPath(item.change.id);
    return { file, saved: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null };
  });
  let count = 0;
  const revert = () => {
    for (const { file, saved } of previous.slice(0, count).reverse()) {
      if (saved === null) fs.unlinkSync(file);
      else atomicWriteJsonSync(file, saved);
    }
  };
  try {
    for (const item of items) {
      atomicWriteJsonSync(recordPath(item.change.id), JSON.stringify(item));
      count++;
    }
  } catch (error) {
    revert();
    throw error;
  }
  return revert;
}

function buildSnapshots(edits: (Edit & { mode?: number })[]): Snapshot[] {
  const root = currentProjectRoot(), changes = currentProjectChanges();
  if (!root || !changes) throw new Error('未选择代码项目。');
  const paths = new Set(changes.keys());
  for (const edit of edits) paths.add(edit.filePath);
  if (paths.size > 100) throw new Error("单次任务最多记录 100 个文件的变更。");
  return edits.map(({ filePath, before, after, mode }) => {
    const existing = changes.get(filePath);
    if (existing) {
      const prior = readSnapshot(existing.id);
      if (prior.after !== before) throw new Error('文件已有外部修改：' + filePath);
      before = prior.before;
      mode = prior.originalMode ?? mode;
    }
    const lines = diffText(before, after);
    const change: CodeChange = {
      id: existing?.id ?? randomUUID(), filePath, relativePath: path.relative(root, filePath).split(path.sep).join('/'),
      operation: after === null ? 'deleted' : before === null ? 'created' : 'edited',
      added: lines.filter(line => line.kind === 'added').length,
      removed: lines.filter(line => line.kind === 'removed').length, reverted: before === after,
    };
    return { root, change, before, after, originalMode: mode };
  });
}

function updateChanges(items: Snapshot[]) {
  const changes = currentProjectChanges()!;
  for (const { change } of items) {
    if (change.reverted) changes.delete(change.filePath);
    else changes.set(change.filePath, change);
  }
}

export function applyCodeEdits(edits: ReturnType<typeof prepareEdit>[], signal?: AbortSignal) {
  const items = buildSnapshots(edits);
  commitEdits(edits, () => publishSnapshots(items), signal);
  updateChanges(items);
}
