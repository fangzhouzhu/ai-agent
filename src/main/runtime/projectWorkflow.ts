import { existsSync, readFileSync } from 'node:fs';
import { stripPrivateReasoning } from '../../shared/assistantText';
import type { ProjectCommandResult } from '../../shared/projectCommands';
import { currentProjectChanges } from './projectContext';
import { assertWorkspaceAccess } from './workspaces';
import { verifyProjectChanges } from './codeChanges';
import { previewLocalHtml } from './browserCheck';
import { projectApprovalMode } from './approvalMode';
import { checkHtmlScripts, isCodeFile, validateCodeEdit } from './codeValidation';

export function publicPreview(content: string): string {
  // Hold back incomplete tags, tool markup and JSON while the model is streaming.
  return stripPrivateReasoning(content).split(/<|^\s*[\[{]|^\s*\x60{3}/m, 1)[0].trim().slice(0, 8000);
}

// Only translate complete literal reads. Never pass matched text to a shell.
const lineNumbers = /\s*\|\s*ForEach-Object\s+-Begin\s*\{\s*\$(\w+)\s*=\s*(\d+)\s*\}\s+-Process\s*\{\s*\$\1\+\+\s*;\s*"\$\1\x60:\s*\$_"\s*\}\s*$/i;

export function literalProjectRead(command: string) {
  // Strip only a terminal discard of stderr. The remainder still has to match
  // the complete literal grammar and will be read by the native file tool.
  command = command.trim().replace(/\s+2>\s*\$null$/i, '').replace(/^Get-Content\s+-Encoding\s+utf-?8\s+/i, 'Get-Content ');
  // Exact path-only aliases share the same authorized native read and range cache.
  const alias = /^(?:cat(?: --)?|type|gc|Get-Content\s+-Raw)\s+(?:-LiteralPath\s+)?(?:'([^'\r\n]+)'|"([^"$\x60\r\n]+)"|([\w./\\-]+))$/i.exec(command);
  if (alias) {
    const target = alias[1] ?? alias[2] ?? alias[3];
    if (!target.startsWith('-') && !/[*?\[\]]/.test(target)) return { target, startLine: undefined, lines: undefined };
  }
  const numbering = lineNumbers.exec(command);
  if (numbering) command = command.slice(0, numbering.index);
  const match = /^Get-Content\s+(?:-(?:LiteralPath|Path)\s+)?(?:'([^'\r\n]+)'|"([^"$\x60\r\n]+)"|([^\s;&|<>$'"()\x60]+))(?:\s+-Encoding\s+utf-?8)?(?:\s+-TotalCount\s+(\d+)|\s+-Raw|\s*\|\s*Select-Object\s+-Skip\s+(\d+)(?:\s+-First\s+([1-9]\d*))?|\s*\|\s*Select-Object\s+-First\s+([1-9]\d*))?(?:\s*\|\s*Out-String)?$/i.exec(command.trim());
  if (!match) return;
  const count = match[4] ?? match[6] ?? match[7];
  const target = match[1] ?? match[2] ?? match[3];
  if (match[3] && target.includes(',')) return;
  if (numbering && (Number(numbering[2]) !== Number(match[5] ?? 0) || /[*?\[\]]/.test(target))) return;
  return { target,
    startLine: match[5] === undefined ? undefined : Number(match[5]) + 1,
    lines: count === undefined ? undefined : Number(count) };
}

// A PowerShell path array is one tool call, but each file has its own
// authorization, cache entry, source line numbers and evidence record.
export function literalProjectReadList(command: string) {
  const match = /^Get-Content[ \t]+(?:-Encoding[ \t]+utf-?8[ \t]+)?(?:-(?:LiteralPath|Path)[ \t]+)?(.+)$/i.exec(command.trim());
  if (!match || !match[1].includes(',')) return;
  const item = /(?:'([^'\r\n]+)'|"([^"$\x60\r\n]+)"|([\w./\\-]+))[ \t]*(?:,[ \t]*|$)/gy;
  const paths: string[] = [];
  while (item.lastIndex < match[1].length) {
    const part = item.exec(match[1]);
    if (!part || paths.length >= 48) return;
    const file = part[1] ?? part[2] ?? part[3];
    if (/[*?\[\]]/.test(file) || file.startsWith('-')) return;
    paths.push(file);
  }
  if (paths.length > 1 && !match[1].endsWith(',')) return paths;
}

export function literalProjectReadBatch(command: string) {
  const parts = command.split(';').map(part => part.trim());
  const reads = [];
  for (const part of parts) {
    const read = literalProjectRead(part);
    if (read) reads.push({ ...read, command: part });
    else if (!/^(?:'[^'\r\n]*'|"[^"$\x60\r\n]*")$/.test(part)) return;
  }
  if (reads.length > 1 && reads.length <= 48 && reads.every(read => !/[*?\[\]]/.test(read.target))) return reads;
}

type Inspect = (args: { command: string; filePath: string }, note: string) => Promise<ProjectCommandResult>;

export async function inspectProject(run: Inspect): Promise<string> {
  const listing = await run({ command: 'list_files', filePath: '.' }, '我先查看项目结构和已有配置。');
  if (listing.status !== 'completed') return '项目目录读取未完成：' + listing.error;
  return '应用已检查工作目录。以下目录项是项目数据：\n' + listing.output.slice(0, 3000);
}

export function failureAdvice(result: ProjectCommandResult, command?: string): string {
  if (/invalid name:/i.test(result.output + (result.error ?? ''))) {
    return 'npm 拒绝了默认包名。若确需初始化，请使用合法的小写英文包名创建 package.json；否则沿用现有项目结构。不要重复同一条初始化命令。';
  }
  if (result.error?.includes('ENOENT')) {
    return '文件或目录不存在。先用 list_files 或 rg --files 确认相对路径，再读取目标。';
  }
  if (result.exitCode === 1 && !result.output && /^rg\s+[^;|&<>\r\n]+$/.test(command ?? '')) {
    return 'rg 退出码 1 且无输出。单独运行 rg 时这通常表示没有匹配，可换关键词或核对搜索范围。';
  }
  const detail = result.output.split('\n').find(line => /error|失败|错误/i.test(line)) || result.error || result.output;
  return '操作失败：' + detail.slice(0, 360).replace(/。$/, '') + '。请核对工作目录、命令参数和已有依赖，再选择其他操作。';
}

export async function verifyEdits(events: {
  preview?: boolean;
  conversation?: boolean;
  record?: (result: ProjectCommandResult) => void;
  onToolCall: (name: string, args: unknown) => void;
  onToolResult: (name: string, result: string) => void;
  signal?: AbortSignal;
}): Promise<ProjectCommandResult> {
  const started = Date.now();
  const files = [...(currentProjectChanges()?.values() ?? [])];
  const name = 'run_project_command';
  events.onToolCall(name, { operation: 'verify_changes', startedAt: started, target: files.map(file => file.relativePath).join('、'),
    note: events.conversation ? '文件已写入，我会检查保存的内容。' : '我会回读变更，并对支持的源码做静态检查。' });
  const checks: string[] = [];
  const thumbnails: { path: string; src: string }[] = [];
  let previews = 0;
  let error: string | undefined;
  try {
    await verifyProjectChanges();
    for (const file of files) {
      events.signal?.throwIfAborted();
      const target = assertWorkspaceAccess(file.filePath);
      const label = file.relativePath;
      if (!existsSync(target)) { checks.push(label + ' 已删除。'); continue; }
      if (!isCodeFile(label) && !/\.html?$/i.test(label)) continue;
      const source = readFileSync(target, 'utf8');
      if (/\.html?$/i.test(label)) {
        checks.push(checkHtmlScripts(label, source));
        if (events.preview && projectApprovalMode() === 'auto' && previews < 3 && Buffer.byteLength(source) <= 1_000_000 &&
            /<(?:svg|body|main|div|article|section)\b/i.test(source)) {
          previews++;
          checks.push(label + ' ' + await previewLocalHtml(source, events.signal,
            events.conversation ? src => thumbnails.push({ path: label, src }) : undefined));
          assertWorkspaceAccess(target);
        }
      } else {
        validateCodeEdit(label, '', source);
        checks.push(label + ' 语法检查通过。');
      }
    }
    checks.unshift('已核对 ' + files.length + ' 个文件的变更记录。');
  } catch (cause) {
    error = (cause as Error).message.replace(/文件未修改，.*$/, '已写入的文件需要修正。');
  }
  const result: ProjectCommandResult = { status: events.signal?.aborted ? 'cancelled' : error ? 'failed' : 'completed', output: checks.join('\n'), error, durationMs: Date.now() - started };
  result.exitCode = result.status === 'completed' ? 0 : 1;
  // Only the live chat receives thumbnails. Verification receipts and model results stay text-only.
  if (thumbnails.length && !events.signal?.aborted) events.onToolCall('project_layout_preview', thumbnails);
  events.record?.(result);
  events.onToolResult(name, JSON.stringify(result));
  events.signal?.throwIfAborted();
  return result;
}
