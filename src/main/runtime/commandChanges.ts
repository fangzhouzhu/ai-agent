import * as fs from 'node:fs';
import * as path from 'node:path';
import { textAt } from './changeSet';
import { recordCodeChanges } from './codeChanges';
import { currentProjectChanges, currentProjectRoot } from './projectContext';
import { assertWorkspaceAccess } from './workspaces';
import type { ProjectCommandResult } from '../../shared/projectCommands';

export const commandWarning = '仅尝试记录项目内普通 UTF-8 文本（含未跟踪文件，单文件 1 MB、总计 16 MB、最多扫描 2000 项）。跳过 .git、node_modules、链接和 .env 等敏感文件。超限、二进制、项目外变更和其他副作用无法保证撤销。命令期间请勿同时编辑。';

async function scan(root: string) {
  const files = new Map<string, string | undefined>();
  const directories = [root];
  let count = 0, bytes = 0, incomplete = false;
  while (directories.length && !incomplete) {
    const dir = directories.pop()!;
    try {
      const directory = await fs.promises.opendir(assertWorkspaceAccess(dir));
      for await (const entry of directory) {
        if (++count > 2000) { incomplete = true; break; }
        if (/^(?:\.git|node_modules|\.env(?:\..*)?|\.npmrc|.*\.(?:pem|key))$/i.test(entry.name)) continue;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) { directories.push(file); continue; }
        files.set(file, undefined);
        if (!entry.isFile()) continue;
        try {
          const stat = fs.lstatSync(file);
          if (stat.nlink !== 1 || stat.size > 1_000_000) continue;
          bytes += stat.size;
          if (bytes > 16_000_000) { incomplete = true; break; }
          files.set(file, textAt(file) ?? undefined);
        } catch { /* Never interpret an unreadable file as a creation or deletion. */ }
      }
    } catch { incomplete = true; }
  }
  return { files, incomplete };
}

export async function trackCommandChanges(run: () => Promise<ProjectCommandResult>, declared?: string) {
  const root = currentProjectRoot()!;
  const before = await scan(root);
  const outcome = await run();
  const after = await scan(root);
  const recorded: string[] = [], unknown: string[] = [];
  for (const file of new Set([...before.files.keys(), ...after.files.keys()])) {
    const prior = before.files.has(file) ? before.files.get(file) : before.incomplete ? undefined : null;
    const next = after.files.has(file) ? after.files.get(file) : after.incomplete ? undefined : null;
    if (prior === next) continue;
    const label = path.relative(root, file);
    if (prior === undefined || next === undefined || recorded.length >= 100) {
      unknown.push(label);
      continue;
    }
    try {
      if (textAt(file) !== next || (currentProjectChanges()!.size >= 100 && !currentProjectChanges()!.has(file)))
        throw new Error('变更记录超限或版本冲突');
      recordCodeChanges([{ filePath: file, text: prior }]);
      recorded.push(file);
      if (declared === file && next !== null) outcome.filePath = file;
    } catch { unknown.push(label); }
  }
  if (recorded.length) {
    outcome.changedFiles = recorded;
    outcome.output += '\n命令期间检测到文本变化（可能包含并发编辑，撤销前请核对）：' +
      recorded.map(file => path.relative(root, file) + (file === declared ? '' : '（未声明）')).join('、');
  }
  if (before.incomplete || after.incomplete || unknown.length)
    outcome.output += '\n扫描或快照不完整，未记录部分无法撤销。' + unknown.slice(0, 20).join('、');
  return outcome;
}
