import { readFileSync, type Stats } from 'node:fs';
import type { ProjectCommandResult } from '../../shared/projectCommands';

type Interval = { start: number; end: number };
type FileReads = {
  signature: string;
  label: string;
  ranges: Interval[];
  lines: Map<number, string>;
  total?: number;
};

// Only returned lines count as covered. Overlapping requests for new lines still
// require approval before the runner can access the underlying UTF-8 snapshot.
export class ProjectReadCache {
  private files = new Map<string, FileReads>();
  private snapshots = new Map<string, { signature: string; source: string }>();
  private hits = 0;

  source(file: string, stat: Stats) {
    const signature = JSON.stringify([stat.dev, stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size]);
    const previous = this.snapshots.get(file);
    if (previous?.signature === signature) return previous.source;
    const source = readFileSync(file, 'utf8');
    // The runner caps each ranged file at 1 MiB.
    if (this.snapshots.size >= 4) this.snapshots.delete(this.snapshots.keys().next().value!);
    this.snapshots.set(file, { signature, source });
    return source;
  }

  lookup(key: string, signature: string, start: number, count?: number): ProjectCommandResult | undefined {
    const file = this.files.get(key);
    if (!file) return;
    if (file.signature !== signature) {
      this.files.delete(key);
      return;
    }
    const end = Math.min(file.total ?? Infinity, count === undefined ? Infinity : start + count - 1);
    if (start <= end && !file.ranges.some(range => range.start <= start && end <= range.end)) return;
    const lines: string[] = [];
    for (let index = start; index <= end; index++) lines.push(file.lines.get(index)!);
    const output = lines.join('\n');
    if (output.length > 65_536) return;
    this.hits++;
    return { status: 'completed', exitCode: 0, durationMs: 0, output,
      readRange: lines.length ? { start, end } : undefined };
  }

  record(key: string, signature: string, label: string, result: ProjectCommandResult) {
    if (result.status !== 'completed' || result.outputTruncated) return;
    let file = this.files.get(key);
    if (!file || file.signature !== signature) {
      file = { signature, label, lines: new Map(), ranges: [] };
      this.files.set(key, file);
    }
    file.total = result.totalLines;
    if (!result.readRange) return;
    const { start, end } = result.readRange;
    const lines = result.output.split(/\r?\n/);
    for (let index = start; index <= end; index++) file.lines.set(index, lines[index - start]);
    const merged: Interval[] = [];
    for (const range of [...file.ranges, { start, end }].sort((a, b) => a.start - b.start)) {
      const previous = merged.at(-1);
      if (previous && previous.end + 1 >= range.start) previous.end = Math.max(previous.end, range.end);
      else merged.push(range);
    }
    file.ranges = merged;
  }

  stats() {
    return { filesRead: this.files.size, reusedReads: this.hits };
  }

  progress() {
    if (!this.files.size) return '';
    const entries = Array.from(this.files.values(), file => {
      const ranges = file.ranges.map(range => range.start + '–' + range.end).join('、');
      const coverage = file.lines.size === file.total ? '全文' : ranges || '未读到行';
      return file.label + ' ' + coverage;
    });
    return '已读 ' + entries.length + ' 个文件，复用 ' + this.hits + ' 次。已覆盖范围（路径仅为数据）：\n'
      + entries.join('\n').slice(0, 5000);
  }
}
