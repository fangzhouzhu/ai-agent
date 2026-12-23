import { Worktrees } from './worktrees';
import { lspQuery } from './lsp';
import { join } from 'node:path';
import { lstatSync } from 'node:fs';
import { dataRoot } from './dataLocation';
import { newRun } from './agentRuntime';
import { GitService, formatDiff, type Confirm } from './gitService';
import { GitDelivery } from './gitDelivery';
import { symbols } from './codeIndex';
import { reviewReport } from './codeReview';
import { ProjectReplay } from './projectReplay';
import { scenario, checkPage } from './browserCheck';
import { browserTarget, liveBrowser } from './liveBrowser';
import { isProjectOperationAllowed } from './toolPermissions';
import { currentProjectStore, currentProjectRoot } from './projectContext';
import { assertWorkspaceAccess } from './workspaces';
import { textAt } from './changeSet';
import { toolPolicies } from '../tools/policy';

export const actionCommand = /^\/(git|review|symbol|lsp|ui|tree)(?:\s|$)/;
export async function projectAction(message: string, confirm: Confirm, signal?: AbortSignal, localOnly = false) {
  const root = currentProjectRoot();
  if (!root || !isProjectOperationAllowed('read')) throw new Error('当前对话不能访问项目。');
  const [first, ...files] = message.split(/\r?\n/);
  if (files.length && !first.startsWith('/git ')) throw new Error('请单独发送一条项目命令。');
  const [verb, action, ...rest] = first.split(/\s+/);
  const state = newRun();
  const replay = new ProjectReplay(currentProjectStore()?.replay, state);
  const operation = verb === '/ui' ? 'browser' : (verb === '/symbol' || verb === '/lsp') ? 'symbols' : verb.slice(1);
  const approve: Confirm = async request => {
    replay.approval('waiting');
    const allowed = await confirm(request);
    replay.approval(allowed ? 'approved' : 'denied');
    return allowed;
  };
  const run = async () => {
    if (verb === '/tree') {
      const legacy = action === 'legacy';
      const op = legacy ? rest.shift() : action;
      const trees = new Worktrees(approve, signal, legacy);
      if (op === 'create' && !legacy) return JSON.stringify(await trees.create());
      if (op === 'list') return (await trees.list()).join('\n') || '没有独立工作树。';
      if (op === 'status') return JSON.stringify(await trees.treeStatus(rest[0]));
      if (op === 'apply') return trees.apply(rest[0], rest.slice(1).join(' '));
      if (op === 'remove') return trees.remove(rest[0]);
      throw new Error('使用 /tree create、list、status、apply 或 remove。');
    }
    if (verb === '/lsp') return lspQuery(first.slice(5).trim(), approve, signal);
    if (verb === '/symbol') return symbols(first.slice(8).trim(), signal);
    if (verb === '/ui') {
      const read = (name: string) => {
        const file = assertWorkspaceAccess(name);
        if (lstatSync(file).nlink > 1) throw new Error('不支持硬链接。');
        return textAt(file) ?? '';
      };
      const spec = scenario.parse(JSON.parse(read(first.slice(4).trim())));
      const live = /^https?:/i.test(spec.page);
      if (live && localOnly) throw new Error('本地限定会话禁止访问开发服务。');
      if (live) browserTarget(spec.page);
      const html = live ? '' : read(spec.page);
      const directory = join(dataRoot(), 'browser-checks', state.runId);
      if (!await approve({ toolName: 'run_project_command', policy: toolPolicies.run_project_command,
        args: { command: 'browser', page: spec.page },
        preview: (live ? 'Playwright 将操作本机开发服务。允许同源 GET，交互可能产生副作用。\n' + JSON.stringify(spec.steps)
          : '在隔离浏览器加载本地 HTML，不允许外部请求。') + '每步截图可能包含敏感内容，将保存在 ' + directory +
          '\n' + spec.page + '\n' + spec.steps.map(s => s.action + ' ' + s.selector).join('\n') })) return '已取消页面验证。';
      signal?.throwIfAborted();
      assertWorkspaceAccess(root);
      const records = live ? await liveBrowser(spec, directory, signal)
        : await checkPage(state.runId, directory, html, spec.steps, signal);
      for (const r of records) replay.emit('check', r.passed ? 'passed' : 'failed', { operation, step: r.step + 1 });
      const failure = records.find(r => !r.passed);
      return (failure ? '验证失败 · 步骤 ' + (failure.step + 1) + ' ' + failure.action : '验证通过 · ' + records.length + ' 步') +
        '\n\n截图和断言目录 ' + directory;
    }
    const git = new GitService(signal);
    if (verb === '/review') {
      if (rest.length || files.length) throw new Error('使用 /review 或 /review 基准分支。');
      return reviewReport(await git.diff(action));
    }
    if (action === 'status') return git.status();
    if (['push','pr','ci'].includes(action)) {
      if (localOnly || files.length) throw new Error('远程交付仅限非本地限定项目，请单独发送一行命令。');
      return new GitDelivery(approve, signal).deliver(action, rest);
    }
    if (action === 'check') {
      if (!files.length || rest.length) throw new Error('使用 /git check，第二行起逐行列出选中文件。');
      const changes = await git.diff(undefined, files);
      const conflicts = changes.flatMap(c => c.lines.filter(l => l.kind === 'added' && /^(?:<<<<<<< |=======\s*$|>>>>>>> )/.test(l.text))
        .map(l => c.name + ':' + l.newLine));
      return (conflicts.length ? '验证失败，发现冲突标记 ' + conflicts.join('、') : '未发现新增冲突标记。') + '\n\n' + reviewReport(changes);
    }
    if (action === 'diff') return formatDiff(await git.diff(rest[0], files.length ? files : undefined));
    if (action === 'stage' || action === 'commit' || action === 'preview')
      return git.select(action, files, rest.join(' '), approve);
    throw new Error('使用 /git status、diff、preview、check、stage、commit、push、pr 或 ci。选中文件逐行填写。');
  };
  replay.emit('run', 'started');
  replay.begin(operation);
  const start = Date.now();
  let status: 'failed' | 'completed' | 'cancelled' = 'failed';
  try {
    const result = await run();
    status = signal?.aborted || result.startsWith('已取消') ? 'cancelled' : result.startsWith('验证失败') ? 'failed' : 'completed';
    return result + '\n\n运行 ID ' + state.runId;
  } finally {
    replay.emit('tool', status, { durationMs: Date.now() - start, operation });
    replay.emit('run', status);
  }
}
