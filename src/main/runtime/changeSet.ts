import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { dataRoot } from './dataLocation';
import { atomicWriteJsonSync } from './persistence';
import { assertWorkspaceAccess } from './workspaces';
import { prepareFileOperation, validateFileOperation, type FileOperationPlan } from './fileOperations';

export function textAt(file: string): string | null {
  assertWorkspaceAccess(file, 'read');
  if (!fs.existsSync(file)) return null;
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 1_000_000) throw new Error('变更预览仅支持不超过 1 MB 的文本文件。');
  const bytes = fs.readFileSync(file);
  if (bytes.includes(0)) throw new Error('二进制文件不生成文本差异。');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

export type Edit = { filePath: string; before: string | null; after: string | null };
type Prepared = Edit & { plan: FileOperationPlan; mode?: number };
export function prepareEdit(edit: Edit, restore = false): Prepared {
  const { filePath, before, after } = edit;
  if (before === after) throw new Error('没有内容变化：' + filePath);
  if (after !== null && (Buffer.byteLength(after) > 1_000_000 || after.includes('\0') ||
      Buffer.from(after).toString() !== after)) throw new Error('仅支持不超过 1 MB 的 UTF-8 文本。');
  assertWorkspaceAccess(filePath, after === null ? 'delete' : 'write');
  // Compensation needs the reverse permission too.
  assertWorkspaceAccess(filePath, before === null ? 'delete' : 'write');
  if (!fs.statSync(path.dirname(filePath)).isDirectory()) throw new Error('目标目录不存在。');
  const plan = prepareFileOperation(after === null ? 'delete_file' : 'write_file',
    after === null ? { filePath } : { filePath, content: after, createOnly: before === null, existingOnly: before !== null },
    { restoreSnapshot: restore })!;
  if (textAt(filePath) !== before) throw new Error('文件已有后续修改，无法安全操作：' + filePath);
  return { ...edit, plan, mode: before === null ? undefined : fs.statSync(filePath).mode };
}

function write(edit: Prepared) {
  const { filePath, before, after, plan, mode } = edit;
  validateFileOperation(plan);
  if (after === null) return fs.unlinkSync(filePath);
  const tmp = path.join(path.dirname(filePath), '.sage-' + randomUUID() + '.tmp');
  const fd = fs.openSync(tmp, 'wx', mode);
  try {
    try { fs.writeFileSync(fd, after); } finally { fs.closeSync(fd); }
    validateFileOperation(plan);
    if (before === null) fs.linkSync(tmp, filePath); // exclusive publication, never replace a racing create
    else fs.renameSync(tmp, filePath);
  } finally {
    try { fs.unlinkSync(tmp); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !fs.existsSync(filePath)) throw error;
    }
  }
}

export function assertUniqueTargets(edits: Pick<Edit, 'filePath'>[]) {
  const key = (file: string) => process.platform === 'win32' ? file.toLowerCase() : file;
  if (new Set(edits.map(edit => key(edit.filePath))).size !== edits.length) throw new Error('变更集含重复路径。请将同一文件的修改合并为一项后重新提交。');
}

// Called under the file operation lock. Never hold it while awaiting approval.
export function commitEdits(edits: Prepared[], publish: () => () => void, signal?: AbortSignal) {
  if (!edits.length) return;
  assertUniqueTargets(edits);
  const id = randomUUID();
  const dir = path.join(dataRoot(), 'code-changes', 'sets', id);
  const entries = edits.map(({ filePath, before, after, plan, mode }) => ({
    filePath, before, after, mode, version: plan.states[0],
    operation: before === null ? 'create' : after === null ? 'delete' : 'update',
  }));
  const progress = edits.map(({ filePath }) => ({ filePath, status: 'pending', version: '', error: '' }));
  const persist = (status: string, error = '') => atomicWriteJsonSync(path.join(dir, 'progress.json'),
    JSON.stringify({ id, status, error, progress }));
  signal?.throwIfAborted();
  for (const edit of edits) validateFileOperation(edit.plan);
  fs.mkdirSync(dir, { recursive: true });
  const snapshot = path.join(dir, 'snapshot.json');
  const payload = JSON.stringify(entries);
  atomicWriteJsonSync(snapshot, payload);
  if (fs.readFileSync(snapshot, 'utf8') !== payload) throw new Error('快照校验失败，未写入项目。');
  persist('prepared');
  let unpublish: (() => void) | undefined;
  const undo: Prepared[] = [];
  try {
    for (const [index, edit] of edits.entries()) {
      signal?.throwIfAborted();
      const step = progress[index];
      step.status = 'writing';
      persist('applying');
      write(edit);
      step.status = 'written';
      const reverse = prepareEdit({ filePath: edit.filePath, before: edit.after, after: edit.before }, true);
      reverse.mode = edit.mode;
      undo.push(reverse);
      step.version = reverse.plan.states[0];
      persist('applying');
    }
    for (const edit of undo) validateFileOperation(edit.plan);
    signal?.throwIfAborted();
    persist('publishing');
    unpublish = publish();
    persist('completed');
  } catch (error) {
    const conflicts: string[] = [];
    try { unpublish?.(); } catch (reason) { conflicts.push('变更记录恢复失败 ' + String(reason)); }
    for (let index = edits.length - 1; index >= 0; index--) {
      const step = progress[index];
      if (step.status === 'writing') {
        step.status = 'failed';
        step.error = String(error);
      }
      if (step.status !== 'written') continue;
      try {
        if (!undo[index]) throw new Error('无法确认写入后版本。');
        write(undo[index]);
        step.status = 'restored';
      } catch (reason) {
        step.status = 'conflict';
        step.error = String(reason);
        conflicts.push(step.filePath);
      }
      try { persist('rolling_back', String(error)); } catch { /* Attempt all restorations even if storage is full. */ }
    }
    let warning = '';
    try { persist(conflicts.length ? 'conflict' : 'rolled_back', String(error)); }
    catch { warning = '恢复进度保存失败。'; }
    throw new Error(String(error) + ' 变更集 ' + id + (conflicts.length ?
      ' 回滚冲突，请手动核对：' + conflicts.join('、') : ' 已回滚。') + warning);
  }
}
