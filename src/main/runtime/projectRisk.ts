import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { inspection, type Inspection } from './projectInspection';
import { textAt } from './changeSet';
import { assertWorkspaceAccess } from './workspaces';

// A low-risk decision is a capability, never permission to run the original text.
// Do not rely on model annotations, shell token splitting, or a denylist to approve.
export type SafeStep =
  | Inspection
  | { kind: 'environment' }
  | { kind: 'html' | 'compile'; file: string }
  | { kind: 'stdin'; command: string; source?: string }
  | { kind: 'snapshot'; test: boolean; entry: string; source?: string; compiler?: string[] };

export type SafeCheck = SafeStep | { kind: 'sequence'; steps: SafeStep[] };

function environmentProbe(command: string) {
  const tools = /^(?:Get-Command|where(?:\.exe)?|which) +((?:node|python3?|chrome|msedge)(?:, *(?:node|python3?|chrome|msedge))*)(?: +-ErrorAction +SilentlyContinue)?(?: *\| *Select-Object +-ExpandProperty +Source)?$/i;
  if (tools.test(command)) return true;
  const match = /^python(?:3)? -c "import importlib\.util as u; *([^"]+)"(?:; *(.+))?$/.exec(command);
  if (!match || (match[2] && !tools.test(match[2]))) return false;
  return match[1].split(/; */).every(part =>
    /^print\('(cairosvg|playwright)', *bool\(u\.find_spec\('\1'\)\)\)$/.test(part));
}

function nodeCheck(command: string): SafeStep | undefined {
  const match = /^node +(?:(--check|--test) +)?([\w./\\-]+\.[cm]?js)$/.exec(command);
  if (/[\r\n\0]/.test(command)) return;
  if (command === 'node --test') return { kind: 'snapshot', test: true, entry: '' };
  if (!match) return;
  const entry = match[2].replace(/\\/g, '/');
  if (/^[-/]/.test(entry) || entry.includes('..')) return;
  return match[1] === '--check' ? { kind: 'stdin', command: 'node --check ' + entry }
    : { kind: 'snapshot', test: match[1] === '--test', entry };
}

function inlineNode(command: string): SafeStep | undefined {
  // Transport JS as data over stdin. Do not evaluate shell interpolation,
  // expand variables, or add flags taken from the command line.
  const match = /^node +(?:-e|--eval) +(?:"((?:[^"\\]|\\.)*)"|'([^']*)')$/.exec(command);
  if (!match) return;
  const source = match[2] ?? match[1].replace(/\\"/g, '"');
  return { kind: 'snapshot', test: false, entry: '-', source };
}

function compiler(command: string): SafeStep | undefined {
  if (!/^tsc(?:\.cmd)?(?: +(?:--noEmit|--pretty false|--skipLibCheck|-p [\w./-]+\.json|--project [\w./-]+\.json))*$/.test(command)
    || command.includes('..') || command.includes(' /')) return;
  return { kind: 'snapshot', test: false, entry: '-', compiler: command.split(/ +/).slice(1) };
}

function builtin(command: string): SafeStep | undefined {
  if (command === 'inspect_environment') return { kind: 'environment' };
  const match = /^(verify_html|compile_ts) +([^;&|<>]+)$/i.exec(command);
  if (!match) return;
  const file = match[2].replace(/^(['"])(.*)\1$/, '$2');
  if (/^verify_html$/i.test(match[1]) && /\.html?$/i.test(file)) return { kind: 'html', file };
  if (/^compile_ts$/i.test(match[1]) && /\.[cm]?tsx?$/i.test(file)) return { kind: 'compile', file };
}

// Recognize only sequential operators outside quotes. A quoted separator
// belongs to the step (for instance JS source), not to the command chain.
function sequence(value: string) {
  const parts: string[] = [];
  let start = 0, quote = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i++;
      else if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === ';' || value.startsWith('&&', i)) {
      parts.push(value.slice(start, i));
      if (ch === '&') i++;
      start = i + 1;
    }
  }
  if (quote) return [];
  return [...parts, value.slice(start)];
}

export function safeCheck(raw: string, stdin?: string, builtinsOnly = false): SafeCheck | undefined {
  const command = raw.trim();
  if (/[\r\n\0]/.test(command)) return;
  if (stdin !== undefined) {
    if (builtinsOnly) return;
    if (command === 'node -' && stdin) return { kind: 'snapshot', entry: '-', test: false, source: stdin };
    if (command === 'node --check -') return { kind: 'stdin', command, source: stdin };
    return;
  }
  if (builtinsOnly) return builtin(command);
  const steps: SafeStep[] = [];
  let scripts: Record<string, unknown> | undefined;
  let budget = 24;
  // Expand and review the entire chain before any step can run. Even after
  // approval only these immutable operations run, never a package manager.
  function expand(input: string, depth: number): boolean {
    if (--budget < 0 || depth > 6 || input.length > 16384 || /[\r\n\0]/.test(input)) return false;
    const part = input.trim();
    if (!part || steps.length >= 8) return false;
    const direct = inlineNode(part) ?? builtin(part);
    if (direct) { steps.push(direct); return true; }
    if (environmentProbe(part)) { steps.push({ kind: 'environment' }); return true; }
    const parts = sequence(part);
    if (!parts.length || parts.length > 8) return false;
    if (parts.length > 1) return parts.every(item => expand(item, depth + 1));
    const script = /^(npm|pnpm|yarn)(?:\.cmd)? +(?:run +)?(test|build|check|typecheck|lint)(:[a-zA-Z0-9_:-]+)?$/.exec(part);
    if (script) {
      if (script[1] === 'npm' && !/ +run +/.test(part) && part.split(/ +/)[1] !== 'test') return false;
      const name = script[2] + (script[3] ?? '');
      scripts ??= JSON.parse(textAt(assertWorkspaceAccess('package.json')) ?? '{}').scripts;
      if (!scripts || typeof scripts[name] !== 'string') return false;
      const keys = ['pre' + name, name, 'post' + name];
      for (const key of keys) {
        if (!Object.hasOwn(scripts, key)) continue;
        const body: unknown = scripts[key];
        if ((key !== name && script[1] !== 'npm') || typeof body !== 'string' || !expand(body, depth + 1)) return false;
      }
      return true;
    }
    if (/^node (?:-v|--version)$/.test(part)) {
      steps.push({ kind: 'stdin', command: 'node -', source: 'console.log(process.version)' });
      return true;
    }
    const step = nodeCheck(part) ?? compiler(part) ?? inspection(part);
    if (!step) return false;
    steps.push(step);
    return true;
  }
  try {
    if (!expand(command, 0) || !steps.length) return;
    return steps.length === 1 ? steps[0] : { kind: 'sequence', steps };
  } catch { return; }
}

export function hostRisk(command: string): string {
  if (/\b(?:rm|rmdir|del|remove-item|erase|reset|clean|format)\b/i.test(command)) return '可能删除或覆盖数据';
  if (/\b(?:install|add|ci|curl|wget|invoke-webrequest|push|publish)\b/i.test(command)) return '可能联网、安装依赖或向外发送数据';
  if (/\b(?:reg|set-executionpolicy|setx|sudo|runas|chmod|icacls)\b/i.test(command)) return '可能更改系统配置或访问权限';
  if (/^(?:npm|pnpm|yarn)(?:\.cmd)?\s/.test(command))
    return '项目脚本或其前后置步骤无法全部隔离，可能执行第三方代码';
  if (/[;&|<>$\x60]/.test(command)) return '组合命令含未能隔离的步骤、重定向或动态求值';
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
