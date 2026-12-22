import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { textAt } from './changeSet';
import { assertWorkspaceAccess } from './workspaces';

// A low-risk decision is a capability, never permission to run the original text.
// Do not rely on model annotations, shell token splitting, or a denylist to approve.
export type SafeCheck =
  | { kind: 'environment' }
  | { kind: 'html' | 'compile'; file: string }
  | { kind: 'stdin'; command: string; source?: string }
  | { kind: 'snapshot'; test: boolean; entry: string };

function environmentProbe(command: string) {
  const tools = /^(?:Get-Command|where(?:\.exe)?|which) +((?:node|python3?|chrome|msedge)(?:, *(?:node|python3?|chrome|msedge))*)(?: +-ErrorAction +SilentlyContinue)?(?: *\| *Select-Object +-ExpandProperty +Source)?$/i;
  if (tools.test(command)) return true;
  const match = /^python(?:3)? -c "import importlib\.util as u; *([^"]+)"(?:; *(.+))?$/.exec(command);
  if (!match || (match[2] && !tools.test(match[2]))) return false;
  return match[1].split(/; */).every(part =>
    /^print\('(cairosvg|playwright)', *bool\(u\.find_spec\('\1'\)\)\)$/.test(part));
}

function nodeCheck(command: string): SafeCheck | undefined {
  const match = /^node +(?:(--check|--test) +)?([\w./\\-]+\.[cm]?js)$/.exec(command);
  if (/[\r\n\0]/.test(command)) return;
  if (command === 'node --test') return { kind: 'snapshot', test: true, entry: '' };
  if (!match) return;
  const entry = match[2].replace(/\\/g, '/');
  if (/^[-/]/.test(entry) || entry.includes('..')) return;
  return match[1] === '--check' ? { kind: 'stdin', command: 'node --check ' + entry }
    : { kind: 'snapshot', test: match[1] === '--test', entry };
}

export function safeCheck(raw: string, stdin?: string, builtinsOnly = false): SafeCheck | undefined {
  const command = raw.trim();
  if (/[\r\n\0]/.test(command)) return;
  if (stdin === undefined) {
    if (command === 'inspect_environment') return { kind: 'environment' };
    const file = /^(verify_html|compile_ts) +(.+)$/i.exec(command);
    if (file && file[1].toLowerCase() === 'verify_html' && /\.html?$/i.test(file[2])) return { kind: 'html', file: file[2] };
    if (file && file[1].toLowerCase() === 'compile_ts' && /\.[cm]?tsx?$/i.test(file[2])) return { kind: 'compile', file: file[2] };
  }
  if (builtinsOnly) return;
  if (stdin !== undefined) return /^node (?:--check )?-$/.test(command) ? { kind: 'stdin', command, source: stdin } : undefined;
  if (environmentProbe(command)) return { kind: 'environment' };
  if (/^node (?:-v|--version)$/.test(command)) return { kind: 'stdin', command: 'node -', source: 'console.log(process.version)' };
  const script = /^npm(?:\.cmd)? +(test|run +(?:test|build|check|typecheck|lint))$/.exec(command);
  if (!script) return nodeCheck(command);
  // npm itself has lifecycle hooks, local executables and user configuration.
  // Only reduce a single literal Node script with no hooks to an isolated check.
  try {
    const name = script[1].split(/ +/).at(-1)!;
    const scripts = JSON.parse(textAt(assertWorkspaceAccess('package.json')) ?? '{}').scripts;
    if (!scripts || typeof scripts[name] !== 'string' || ('pre' + name) in scripts || ('post' + name) in scripts) return;
    return nodeCheck(scripts[name]);
  } catch { return; }
}

export function hostRisk(command: string): string {
  if (/\b(?:rm|rmdir|del|remove-item|erase|reset|clean|format)\b/i.test(command)) return '可能删除或覆盖数据';
  if (/\b(?:install|add|ci|curl|wget|invoke-webrequest|push|publish)\b/i.test(command)) return '可能联网、安装依赖或向外发送数据';
  if (/\b(?:reg|set-executionpolicy|setx|sudo|runas|chmod|icacls)\b/i.test(command)) return '可能更改系统配置或访问权限';
  return '无法在受限环境中等价执行，需使用本机权限';
}

// Probe fixed installation metadata only. Never import Python packages, execute
// PATH binaries, or treat a project-local executable as a trusted interpreter.
export function inspectEnvironment(): string {
  const local = (dir: string | undefined): dir is string => Boolean(dir && isAbsolute(dir) &&
    !/^[\\/]{2}/.test(dir) && !dir.includes('\0'));
  const dirs = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').filter(local).slice(0, 80);
  const files = (file: string) => {
    try { return lstatSync(file, { throwIfNoEntry: false })?.isFile(); } catch { return false; }
  };
  const windows = process.platform === 'win32';
  const find = (name: string) => dirs.map(dir => join(dir, name + (windows ? '.exe' : ''))).find(files);
  const python = find('python') ?? find('python3');
  const pythonDirs: string[] = [];
  if (python) {
    const base = dirname(python);
    pythonDirs.push(join(base, 'Lib/site-packages'), join(base, '../Lib/site-packages'));
    if (!windows) {
      const lib = join(base, '../lib');
      if (existsSync(lib)) {
        for (const sub of readdirSync(lib).filter(x => /^python3\.\d+$/.test(x)))
          pythonDirs.push(join(lib, sub, 'site-packages'), join(lib, sub, 'dist-packages'));
      }
    }
  }
  const programs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(local);
  const detected = (found: unknown) => found ? '已检测到' : '未在常用位置检测到';
  const browser = (name: string, path: string) => find(name) || programs.some(dir => files(join(dir, path)));
  return ['仅检查安装文件，未执行程序或导入模块。内置隔离浏览器可验证本地 HTML。',
    'node: ' + detected(find('node')), 'python: ' + detected(python),
    'chrome: ' + detected(browser('chrome', 'Google/Chrome/Application/chrome.exe')),
    'msedge: ' + detected(browser('msedge', 'Microsoft/Edge/Application/msedge.exe')),
    ...['cairosvg', 'playwright'].map(name => name + ': ' + detected(pythonDirs.some(dir => files(join(dir, name, '__init__.py'))))),
  ].join('\n');
}
