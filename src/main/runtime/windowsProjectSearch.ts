// Translate simple, standalone rg queries. Expressions and pipelines stay with the shell.
export function windowsProjectSearch(command: string): string | undefined {
  const query = /^rg[ \t]+([^\r\n]+)$/i.exec(command.trim());
  if (!query) return;
  const parts = /(?:'([^'\r\n]*)'|"([^"$`\r\n]*)"|([^\s'";&|<>$`()]+))(?:\s+|$)/gy;
  const args: string[] = [];
  for (let offset = 0; offset < query[1].length;) {
    parts.lastIndex = offset;
    const part = parts.exec(query[1]);
    if (!part) return;
    args.push(part[1] ?? part[2] ?? part[3]);
    offset = parts.lastIndex;
  }

  const paths: string[] = [];
  const include: string[] = [];
  const exclude: string[] = [];
  let files = false;
  let literal = false;
  let ignoreCase = false;
  let pattern: string | undefined;
  let options = true;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!options || !arg.startsWith('-')) paths.push(arg);
    else if (arg === '--') options = false;
    else if (arg === '--files') files = true;
    else if (arg === '-g' || arg === '--glob' || arg.startsWith('--glob=')) {
      const glob = arg.startsWith('--glob=') ? arg.slice(7) : args[++index];
      if (!glob) return;
      if (glob.startsWith('!')) exclude.push(glob.slice(1));
      else include.push(glob);
    } else if (arg === '-e' || arg === '--regexp') {
      if (pattern !== undefined || args[index + 1] === undefined) return;
      pattern = args[++index];
    } else if (/^-[niF]+$/.test(arg)) {
      literal ||= arg.includes('F');
      ignoreCase ||= arg.includes('i');
    } else if (arg === '--fixed-strings') literal = true;
    else if (arg === '--ignore-case') ignoreCase = true;
    else if (arg !== '--line-number') return;
  }
  if (!files && pattern === undefined) pattern = paths.shift();
  if (!files && !pattern) return;
  if (!paths.length) paths.push('.');

  // Pass arguments as data so patterns and paths cannot become PowerShell code.
  const data = Buffer.from(JSON.stringify({ files, pattern, paths, include, exclude, literal, ignoreCase })).toString('base64');
  return `
$ErrorActionPreference = 'Stop'
$q = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
$root = (Get-Location).ProviderPath
$found = $false
try {
  foreach ($target in $q.paths) {
    $pending = New-Object 'System.Collections.Generic.Stack[System.IO.FileSystemInfo]'
    $pending.Push((Get-Item -LiteralPath $target))
    while ($pending.Count) {
      $item = $pending.Pop()
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
      if ($item.Attributes -band [IO.FileAttributes]::Directory) {
        if ($item.Name -eq '.git') { continue }
        foreach ($child in (Get-ChildItem -LiteralPath $item.FullName)) { $pending.Push($child) }
        continue
      }
      $relative = $item.FullName
      if ($relative.StartsWith($root.TrimEnd('\\') + '\\', [StringComparison]::OrdinalIgnoreCase)) {
        $relative = $relative.Substring($root.TrimEnd('\\').Length + 1)
      }
      $relative = $relative.Replace('\\', '/')
      $included = !$q.include.Count
      foreach ($glob in $q.include) {
        if ($item.Name -clike $glob -or $relative -clike $glob) { $included = $true; break }
      }
      if (!$included) { continue }
      foreach ($glob in $q.exclude) {
        if ($item.Name -clike $glob -or $relative -clike $glob) { $included = $false; break }
      }
      if (!$included) { continue }
      if ($q.files) { $relative; $found = $true; continue }
      $search = @{ LiteralPath = $item.FullName; Pattern = [string]$q.pattern; Encoding = 'UTF8';
        CaseSensitive = !$q.ignoreCase; SimpleMatch = $q.literal }
      foreach ($match in (Select-String @search)) {
        '{0}:{1}:{2}' -f $relative, $match.LineNumber, $match.Line
        $found = $true
      }
    }
  }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 2
}
if ($found) { exit 0 }
exit 1`;
}
