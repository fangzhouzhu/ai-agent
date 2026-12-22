import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { assertWorkspaceAccess, assertNotWorkspaceRoot, containsPath, type FileAccess } from './workspaces';
import { isRestorePending } from '../storage';
import { isCodeFile, validateCodeEdit } from './codeValidation';

type Access = { path: string; access: FileAccess; tree?: boolean; search?: boolean };
export type FileOperationPlan = { args: Record<string, unknown>; accesses: Access[]; states: string[]; preview: string; mutates: boolean };
const MAX_BYTES = 50 * 1024 * 1024;
let writer: Promise<void> = Promise.resolve();
const readers = new Set<Promise<void>>();

// A pending writer closes the current group to new readers. Wait for the actual
// operation to settle even when the caller times out or cancels.
export function withFileOperationLock<T>(work: () => Promise<T>, shared = false): Promise<T> {
  const ready = shared || !readers.size ? writer : Promise.all([writer, ...readers]);
  const operation = ready.then(() => work());
  const settled = operation.then(() => {}, () => {});
  if (shared) {
    readers.add(settled);
    void settled.then(() => readers.delete(settled));
  } else {
    writer = settled;
    readers.clear();
  }
  return operation;
}

function pathState(item: Access, budget = { count: 0, bytes: 0 }): string {
  assertWorkspaceAccess(item.path, item.access);
  const visit = (target: string, depth = 0): string => {
    assertWorkspaceAccess(target, item.access);
    let stat: fs.Stats;
    try { stat = fs.lstatSync(target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing'; throw error; }
    if (++budget.count > (item.search ? 10000 : 2000)) throw new Error(`单次操作超过 ${item.search ? 10000 : 2000} 个文件或目录，请缩小范围。`);
    if (stat.isDirectory()) {
      if (!item.tree) return `dir:${stat.dev}:${stat.ino}:${stat.mtimeMs}`;
      if (item.search && depth > 8) return 'search-depth-limit';
      const entries = fs.readdirSync(target, { withFileTypes: true }).filter(entry => !item.search || (entry.name !== 'node_modules' && (!entry.isDirectory() || !entry.name.startsWith('.')))).sort((a, b) => a.name.localeCompare(b.name));
      return createHash('sha256').update(entries.map(entry => `${entry.name}:${visit(path.join(target, entry.name), depth + 1)}`).join('\n')).digest('hex');
    }
    if (!stat.isFile()) throw new Error('只允许操作普通文件和目录。');
    if (item.search) return `file:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
    budget.bytes += stat.size;
    if (budget.bytes > MAX_BYTES) throw new Error('单次文件操作超过 50 MiB，请缩小范围。');
    return `${stat.dev}:${stat.ino}:${createHash('sha256').update(fs.readFileSync(target)).digest('hex')}`;
  };
  return visit(item.path);
}

export function prepareFileOperation(name: string, input: unknown, options?: { restoreSnapshot?: boolean }): FileOperationPlan | null {
  const definitions: Record<string, Array<[string, FileAccess, boolean?]>> = {
    read_file: [['filePath', 'read']], read_json: [['filePath', 'read']], read_csv: [['filePath', 'read']],
    file_exists: [['targetPath', 'read']], path_stat: [['targetPath', 'read']],
    // Searches enforce workspace access per visited path themselves. Do not
    // hash the entire project (including node_modules) merely to read names.
    list_directory: [['dirPath', 'read']], search_files: [['dirPath', 'read', true]], search_file_content: [['dirPath', 'read', true]],
    write_file: [['filePath', 'write']], append_file: [['filePath', 'write']], write_json: [['filePath', 'write']],
    insert_into_file: [['filePath', 'write']], replace_in_file: [['filePath', 'write']], replace_regex_in_file: [['filePath', 'write']],
    create_directory: [['dirPath', 'write']], delete_file: [['filePath', 'delete']],
    copy_file: [['sourcePath', 'read'], ['destinationPath', 'write']],
    move_file: [['sourcePath', 'write'], ['destinationPath', 'write']],
    copy_directory: [['sourcePath', 'read', true], ['destinationPath', 'write', true]],
    move_directory: [['sourcePath', 'write', true], ['destinationPath', 'write', true]],
    make_zip: [['sourcePath', 'read', true], ['zipPath', 'write']],
    extract_zip: [['zipPath', 'read'], ['destinationPath', 'write', true]],
    open_path: [['targetPath', 'read']], reveal_in_folder: [['targetPath', 'read']],
    generate_pdf: [['filePath', 'write']], generate_pptx: [['filePath', 'write']],
  };
  if (!Object.prototype.hasOwnProperty.call(definitions, name)) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('文件工具参数必须是对象。');
  const args = JSON.parse(JSON.stringify(input)) as Record<string, unknown>;
  if (name === 'generate_pdf' || name === 'generate_pptx') {
    const suffix = name === 'generate_pdf' ? '.pdf' : '.pptx';
    if (typeof args.filePath === 'string' && !args.filePath.endsWith(suffix)) args.filePath += suffix;
  }
  const accesses = definitions[name].map(([key, access, tree]) => {
    if (typeof args[key] !== 'string') throw new Error(`缺少有效文件路径：${key}`);
    const normalized = assertWorkspaceAccess(args[key] as string, access);
    args[key] = normalized;
    return { path: normalized, access, tree, search: name === 'search_files' || name === 'search_file_content' };
  });
  if (['copy_directory', 'move_directory', 'make_zip'].includes(name)) {
    if (containsPath(accesses[0].path, accesses[1].path) || containsPath(accesses[1].path, accesses[0].path)) throw new Error('源路径与目标路径不能相同或互相包含。');
  }
  if (['copy_file', 'move_file'].includes(name) && accesses[0].path === accesses[1].path) throw new Error('源文件和目标文件不能相同。');
  if (['copy_directory', 'move_directory', 'extract_zip'].includes(name) && fs.existsSync(accesses[1].path)) throw new Error('目标目录已存在。为保护原内容，请选择新的目录；不支持删除原目录后覆盖。');
  if (name === 'move_file' && fs.existsSync(accesses[1].path)) throw new Error('目标文件已存在，请选择新的文件名。');
  if (name === 'move_directory') assertNotWorkspaceRoot(accesses[0].path);
  const budget = { count: 0, bytes: 0 };
  const states = accesses.map(item => pathState(item, budget));
  if (name === 'write_file' && args.createOnly && states[0] !== 'missing') throw new Error('文件已经存在，请使用编辑命令。');
  const rewriting = name === 'write_file' && args.existingOnly === true;
  if (rewriting) {
    if (states[0] === 'missing') throw new Error('待重写的文件不存在，请重新检查路径。');
    const target = assertWorkspaceAccess(accesses[0].path, 'read');
    const stat = fs.statSync(target);
    const content = String(args.content);
    if (!stat.isFile() || stat.size > 1_000_000 || Buffer.byteLength(content) > 1_000_000 || content.includes('\0')) {
      throw new Error('整份重写只支持不超过 1 MiB 的 UTF-8 文本文件。');
    }
  }
  let preview = accesses.map(item => `${item.access === 'read' ? '读取' : item.access === 'delete' ? '删除（移入回收站）' : fs.existsSync(item.path) ? '修改' : '创建'}：${item.path}`).join('\n');
  if (['write_file', 'append_file', 'write_json', 'replace_in_file', 'replace_regex_in_file', 'insert_into_file'].includes(name)) {
    const target = accesses[0].path;
    if (!fs.existsSync(target) || (fs.statSync(target).isFile() && fs.statSync(target).size <= 1_000_000)) {
      const bytes = fs.existsSync(target) ? fs.readFileSync(target) : Buffer.alloc(0);
      if (rewriting && bytes.includes(0)) throw new Error('无法重写二进制文件。');
      const before = rewriting ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) : bytes.toString('utf8');
      let after = before;
      if (name === 'write_file') after = String(args.content);
      if (name === 'append_file') after += String(args.content);
      if (name === 'write_json') after = JSON.stringify(args.data, null, args.pretty === false ? 0 : 2);
      if (name === 'replace_in_file') {
        const search = String(args.searchText);
        if (!search) throw new Error('替换文本不能为空。');
        const matches = before.split(search).length - 1;
        if (!args.replaceAll && matches > 1) throw new Error(`替换内容匹配 ${matches} 处，请提供包含上下文的唯一匹配文本，不能只用组件名等短词定位。`);
        after = args.replaceAll ? before.split(search).join(String(args.replaceText)) : before.replace(search, String(args.replaceText));
      }
      if (name === 'replace_regex_in_file') after = before.replace(new RegExp(String(args.pattern), String(args.flags || '')), String(args.replaceText));
      if (name === 'insert_into_file') {
        const lines = before.split(/\r?\n/);
        const index = Math.max(1, Math.min(Number(args.lineNumber), lines.length + 1)) - 1;
        lines.splice(args.position === 'before' ? index : index + 1, 0, String(args.text));
        after = lines.join('\n');
      }
      // Explicit snapshot restoration may restore a pre-existing syntax error.
      // This option is never accepted from model tool arguments.
      if (!options?.restoreSnapshot) validateCodeEdit(target, before, after);
      const excerpt = (value: string) => value.length > 1600 ? value.slice(0, 1600) + '\n…（预览已截断）' : value || '（空内容）';
      preview += `\n\n修改前：\n${excerpt(before)}\n\n修改后：\n${excerpt(after)}`;
    } else if (isCodeFile(target)) throw new Error('代码文件超过 1 MiB，请缩小编辑范围。');
    else preview += '\n文件较大，不展示完整内容。';
  }
  return { args, accesses, states, preview, mutates: accesses.some(item => item.access !== 'read') };
}

export function validateFileOperation(plan: FileOperationPlan): void {
  if (isRestorePending()) throw new Error('备份已恢复，请重启后执行文件操作。');
  const budget = { count: 0, bytes: 0 };
  for (let i = 0; i < plan.accesses.length; i++) {
    if (pathState(plan.accesses[i], budget) !== plan.states[i]) throw new Error('文件或目录在确认期间发生变化，已停止执行，请重新发起操作。');
  }
}
