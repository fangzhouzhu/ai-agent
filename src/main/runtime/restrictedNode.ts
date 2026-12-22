import { app } from 'electron';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { assertWorkspaceAccess } from './workspaces';

// Only source bytes cross the boundary. Neither the working directory nor
// model-supplied flags, environment or filenames reach the launcher.
export function restrictedNode(command: string, stdin?: string) {
  const match = /^node (?:(--check) )?(?:-|([^\r\n]+\.[cm]?js))$/i.exec(command.trim());
  if (!match) throw new Error('隔离模式仅支持 node --check 文件.js、node 文件.js 或 node -，不会改用宿主终端。');
  let source = stdin;
  if (match[2]) {
    if (isAbsolute(match[2]) || stdin !== undefined) throw new Error('隔离执行只接受项目内相对路径或标准输入，不能同时使用。');
    const file = assertWorkspaceAccess(match[2]);
    const stat = statSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1_000_000) throw new Error('隔离脚本需为不超过 1 MB 的普通文件。');
    source = readFileSync(file, 'utf8');
  }
  if (!source) throw new Error('请提供隔离脚本内容。');
  return { ...nodeLauncher(Boolean(match[1])), source };
}

export function nodeLauncher(syntaxOnly = false) {
  if (process.platform !== 'win32') throw new Error('当前平台不支持 Windows 隔离执行，已停止。');
  const { SystemRoot, ProgramFiles, TEMP, TMP, USERPROFILE, APPDATA, LOCALAPPDATA } = process.env;
  if (!SystemRoot || !ProgramFiles) throw new Error('无法定位 Windows 隔离环境。');
  const cwd = join(SystemRoot, 'System32');
  const executable = join(cwd, 'WindowsPowerShell/v1.0/powershell.exe');
  const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build');
  if (!resources) throw new Error('无法定位隔离启动器。');
  const helper = join(resources, 'sandbox/RestrictedNode.cs');
  const node = join(ProgramFiles, 'nodejs/node.exe');
  if (![node, helper, executable].every(file => statSync(file, { throwIfNoEntry: false })?.isFile())) {
    throw new Error('隔离启动器不可用。请检查 Windows PowerShell 和 Program Files 下的 Node.js 24 或更高版本。');
  }
  return {
    cwd, executable,
    env: { SystemRoot, TEMP, TMP, USERPROFILE, APPDATA, LOCALAPPDATA, SAGE_HELPER: helper, SAGE_NODE: node },
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; Add-Type -LiteralPath $env:SAGE_HELPER; exit [RestrictedNode]::Run($env:SAGE_NODE," +
      (syntaxOnly ? '$true' : '$false') + ')'],
  };
}
