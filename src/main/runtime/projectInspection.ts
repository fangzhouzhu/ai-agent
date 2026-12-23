import { lstatSync, readdirSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { textAt } from './changeSet';
import { currentProjectDirectory, currentProjectRoot } from './projectContext';
import { GitService, formatDiff } from './gitService';
import { assertWorkspaceAccess, isConversationWorkspace } from './workspaces';

export type Inspection = {
  kind: 'inspect';
  action: 'cwd' | 'list' | 'read' | 'exists' | 'stat' | 'files' | 'search' | 'status' | 'diff';
  path: string;
  limit?: number;
  literal?: string;
  fields?: string[];
  filesOnly?: boolean;
};

// Parse literal arguments only. The original strings never enter a shell.
export function inspection(command: string): Inspection | undefined {
  // Never pass the rewritten string to a shell. inspectProjectPath uses structured fields only.
  command = command.replace(/\s+2>\s*\$null$/i, '');
  if (/[;&<>$\x60\r\n]/.test(command)) return;
  const match = /^(.*?)(?:\s*\|\s*Select-Object\s+(-First\s+\d+|(?:Name|Length|FullName|LastWriteTime)(?:,\s*(?:Name|Length|FullName|LastWriteTime))*))?$/i.exec(command);
  if (!match || match[1].includes('|')) return;
  const tokens = match[1].match(/"[^"]*"|'[^']*'|[^\s"']+/g);
  if (!tokens || tokens.join(' ') !== match[1].trim().replace(/ +/g, ' ')) return;
  const [verb, ...args] = tokens.map(value => value.replace(/^(['"])(.*)\1$/, '$2'));
  const name = verb.toLowerCase();
  if (['pwd', 'get-location'].includes(name) && !args.length && !match[2]) return { kind: 'inspect', action: 'cwd', path: '.' };
  if (name === 'git' && !match[2] && currentProjectRoot() === currentProjectDirectory() &&
      currentProjectRoot() && !isConversationWorkspace(currentProjectRoot()!)) {
    if (/^status(?: -s|-sb| --short)?$/.test(args.join(' '))) return { kind: 'inspect', action: 'status', path: '.' };
    if (args.length === 1 && args[0] === 'diff') return { kind: 'inspect', action: 'diff', path: '.' };
  }
  if (/^-(?:LiteralPath|Path)$/i.test(args[0])) args.shift();
  let action: Inspection['action'];
  let literal: string | undefined;
  let filesOnly = false;
  if (['ls', 'dir', 'get-childitem'].includes(name)) {
    if (/^-(?:la|al|l|name|force)$/i.test(args[0])) args.shift();
    if (/^-file$/i.test(args[0])) { args.shift(); filesOnly = true; }
    if (/^-file$/i.test(args.at(-1) ?? '')) { args.pop(); filesOnly = true; }
    action = 'list';
  } else if (['cat', 'type', 'get-content'].includes(name)) {
    action = 'read';
    if (/^-raw$/i.test(args.at(-1) ?? '')) args.pop();
  } else if (name === 'test-path') action = 'exists';
  else if (name === 'get-item' || name === 'stat') action = 'stat';
  else if (name === 'rg') {
    if (args[0] === '--files') { args.shift(); action = 'files'; }
    else {
      while (args[0] === '-n' || args[0] === '-F' || args[0] === '--fixed-strings') args.shift();
      literal = args.shift();
      if (!literal || literal.startsWith('-') || !/^[\p{L}\p{N}_ :/-]{1,128}$/u.test(literal)) return;
      action = 'search';
    }
  } else return;
  if (args.length > 1 || (!args.length && ['read', 'exists', 'stat'].includes(action))) return;
  const path = args[0] ?? '.';
  if (!path || path.startsWith('-') || isAbsolute(path) || /[:*?[\]]/.test(path) || path.split(/[\\/]/).includes('..')) return;
  const limit = match[2]?.match(/^-First\s+(\d+)$/i)?.[1];
  if (match[2] && !limit && action !== 'list' && action !== 'stat') return;
  const fields = match[2] && !limit ? match[2].toLowerCase().split(/,\s*/) : undefined;
  return { kind: 'inspect', action, path, literal, filesOnly, fields, limit: limit ? Math.min(Number(limit), 500) : 500 };
}

export async function inspectProjectPath(step: Inspection, signal?: AbortSignal) {
  const target = assertWorkspaceAccess(step.path);
  const limit = step.limit ?? 500;
  if (step.action === 'cwd') return target;
  if (step.action === 'status') return new GitService(signal).status();
  if (step.action === 'diff') return formatDiff(await new GitService(signal).diff());
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (step.action === 'exists') return String(Boolean(stat));
  if (!stat) throw new Error('检查目标不存在。');
  const metadata = (file: string) => {
    const info = lstatSync(file);
    const fields: Record<string, string> = { name: basename(file), fullname: file, length: String(info.size), lastwritetime: info.mtime.toISOString() };
    return (step.fields ?? ['name', 'length', 'lastwritetime']).map(key => fields[key]).join(' ');
  };
  if (step.action === 'stat') return metadata(target);
  if (step.action === 'list') return readdirSync(target, { withFileTypes: true })
    .filter(item => !step.filesOnly || item.isFile()).slice(0, limit)
    .map(item => step.fields ? metadata(join(target, item.name)) : item.name).join('\n');
  if (step.action === 'read') {
    if (stat.nlink !== 1) throw new Error('不允许读取硬链接。');
    return (textAt(target) ?? '').split(/\r?\n/, limit).join('\n');
  }

  let count = 0, bytes = 0;
  const lines: string[] = [];
  const pending = [step.path];
  while (pending.length && lines.length < limit) {
    signal?.throwIfAborted();
    const name = pending.pop()!;
    const file = assertWorkspaceAccess(name);
    const info = lstatSync(file);
    if (info.isDirectory()) {
      for (const entry of readdirSync(file, { withFileTypes: true })) {
        if (++count > 2000) throw new Error('受限搜索超过 2000 项，请缩小目录。');
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules' && !entry.isSymbolicLink())
          pending.push(join(name, entry.name));
      }
    } else if (info.isFile() && info.nlink === 1) {
      if (!step.literal) { lines.push(name); continue; }
      if (info.size > 1_000_000) continue;
      if ((bytes += info.size) > 16_000_000) throw new Error('受限搜索超过 16 MB，请缩小目录。');
      const content = textAt(file) ?? '';
      for (const [index, line] of content.split(/\r?\n/).entries()) {
        if (line.includes(step.literal)) lines.push(name + ':' + (index + 1) + ':' + line.slice(0, 500));
        if (lines.length >= limit) break;
      }
    }
  }
  return '内置搜索（跳过隐藏项、链接和 node_modules，最多 ' + limit + ' 条）\n' + lines.join('\n');
}
