import type { DiffLine } from './codeChanges';

export function compareTextLines(before: string | null, after: string | null): { lines: DiffLine[]; exactAlignment: boolean } {
  const split = (text: string | null) => text
    ? text.replace(/\r\n/g, '\n').split('\n').slice(0, text.endsWith('\n') ? -1 : undefined)
    : [];
  const old = split(before);
  const next = split(after);
  let prefix = 0;
  let suffix = 0;
  while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) prefix++;
  while (suffix < old.length - prefix && suffix < next.length - prefix && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  const a = old.slice(prefix, old.length - suffix);
  const b = next.slice(prefix, next.length - suffix);
  const output: DiffLine[] = [];
  let oldLine = 1;
  let newLine = 1;
  const add = (kind: DiffLine['kind'], text: string) => {
    const line: DiffLine = { kind, text };
    if (kind !== 'added') line.oldLine = oldLine++;
    if (kind !== 'removed') line.newLine = newLine++;
    output.push(line);
  };
  for (let i = 0; i < prefix; i++) add('context', old[i]);
  // Trim common regions first; bound work for complete file rewrites.
  const exactAlignment = (a.length + 1) * (b.length + 1) <= 1_000_000;
  if (exactAlignment) {
    const width = b.length + 1;
    const table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        table[i * width + j] = a[i] === b[j]
          ? 1 + table[(i + 1) * width + j + 1]
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        add('context', a[i++]);
        j++;
      } else if (i < a.length && (j === b.length || table[(i + 1) * width + j] >= table[i * width + j + 1])) {
        add('removed', a[i++]);
      } else {
        add('added', b[j++]);
      }
    }
  } else {
    a.forEach(text => add('removed', text));
    b.forEach(text => add('added', text));
  }
  for (let i = old.length - suffix; i < old.length; i++) add('context', old[i]);
  // A terminal newline change is still an edit, even when visible lines match.
  if (before !== null && after !== null && before !== after && !output.some(line => line.kind !== 'context')) {
    output.push({ kind: 'removed', text: '（文件末尾换行变化）' });
    output.push({ kind: 'added', text: '（文件末尾换行变化）' });
  }
  return { lines: output, exactAlignment };
}
