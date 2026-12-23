import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { GitService, type Confirm } from './gitService';
import { currentProjectRoot } from './projectContext';
import { assertWorkspaceAccess, projectExecution } from './workspaces';
import { getToolPermissions, isProjectOperationAllowed } from './toolPermissions';
import { toolPolicies } from '../tools/policy';
import { isRestorePending } from '../storage';

const branchName = /^[a-zA-Z0-9_][a-zA-Z0-9_.\/-]{0,199}$/;
const prInfo = z.object({
  headRefOid: z.string().regex(/^[a-f0-9]{40,64}$/),
  statusCheckRollup: z.array(z.object({
    context: z.string().optional(), name: z.string().optional(), state: z.string().optional(),
    conclusion: z.string().nullable().optional(), status: z.string().optional(),
  })).nullable(),
});

export class GitDelivery extends GitService {
  constructor(private approve: Confirm, private stop?: AbortSignal) { super(stop); }

  private authorize() {
    this.stop?.throwIfAborted();
    const root = currentProjectRoot()!;
    if (isRestorePending() || !getToolPermissions().allowNetwork || !isProjectOperationAllowed('host')
      || projectExecution(root) !== 'host') throw new Error('交付需要项目宿主与网络授权。');
    assertWorkspaceAccess(root, 'write');
  }

  protected async github(args: string[]) {
    const binary = process.env.SAGE_GH_PATH || (process.platform === 'win32'
      ? (process.env.ProgramFiles ?? 'C:\\Program Files') + '\\GitHub CLI\\gh.exe' : '/usr/bin/gh');
    if (!isAbsolute(binary)) throw new Error('SAGE_GH_PATH 必须是已安装 gh 的绝对路径。');
    try {
      const result = await promisify(execFile)(binary, args, {
        cwd: currentProjectRoot(), signal: this.stop, windowsHide: true, timeout: 60000, maxBuffer: 1000000,
        env: { ...process.env, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
      });
      return result.stdout.trim();
    } catch {
      throw new Error('未确认 GitHub 操作结果。请核对远端 PR、gh 安装位置与登录状态，再决定是否重试。');
    }
  }

  private async identity() {
    const head = await this.head();
    const branch = (await this.git('branch','--show-current')).trim();
    if (!head || !branchName.test(branch)) throw new Error('请先提交并切换到具名分支。');
    const remote = (await this.git('remote','get-url','--push','--all','origin')).trim();
    const github = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(remote);
    if (!github && !(isAbsolute(remote) && !/[\r\n]/.test(remote))) throw new Error('仅支持单一 GitHub 仓库或本地绝对路径 origin。');
    return { head, branch, remote, repo: github?.[1] };
  }

  async deliver(action: string, args: string[]) {
    this.authorize();
    const before = await this.identity();
    const { head, branch, remote, repo } = before;
    const [base, ...words] = args;
    const title = words.join(' ').trim();
    if (action !== 'push' && !repo) throw new Error('PR 与 CI 需要 github.com 仓库。');
    if (action === 'push' && args.length) throw new Error('使用 /git push 推送当前分支。');
    if (action === 'pr') {
      if (!base || !branchName.test(base) || base === branch || !title || title.length > 200)
        throw new Error('使用 /git pr 基准分支 标题。');
      await this.git('check-ref-format','--branch',base);
    } else if (action === 'ci') {
      if (args.length !== 1 || !/^[1-9]\d{0,9}$/.test(base)) throw new Error('使用 /git ci PR编号。');
    } else if (action !== 'push') throw new Error('未知交付操作。');
    const description = action === 'push' ? '推送当前提交及其历史，可能运行仓库钩子。'
      : action === 'pr' ? '创建草稿 PR 到 ' + base + '\n标题 ' + title : '查询 PR #' + base + ' 的检查状态。';
    if (!await this.approve({toolName:'run_project_command',policy:toolPolicies.run_project_command,
      args:{command:'git '+action,branch,head,remote},preview:description + '\n' + remote + '\n' + branch + ' @ ' + head}))
      return '已取消交付。';
    this.authorize();
    if (JSON.stringify(await this.identity()) !== JSON.stringify(before)) throw new Error('审批后分支、HEAD 或远程目标已变化。');
    this.authorize();
    const ref = 'refs/heads/' + branch;
    if (action === 'push') {
      try {
        await this.git('push','--porcelain','--no-follow-tags','--recurse-submodules=no','--',remote,head + ':' + ref);
      } catch { throw new Error('推送未确认，请核对远端分支与权限。不会强制推送。'); }
      return '已推送 ' + branch + ' @ ' + head;
    }
    if (action === 'pr') {
      const tip = (await this.git('ls-remote','--refs',remote,ref)).trim();
      if (tip !== head + '\t' + ref) throw new Error('远端分支与本次提交不一致，请先核对推送。');
      this.authorize();
      const url = await this.github(['pr','create','--repo','github.com/'+repo,'--head',branch,'--base',base,
        '--draft','--title',title,'--body','Reviewed revision: '+head]);
      if (!url.startsWith('https://github.com/'+repo+'/pull/') || !/\/pull\/\d+$/.test(url))
        throw new Error('未确认草稿地址，请核对远端 PR，避免重复创建。');
      return '已创建草稿 ' + url;
    }
    const raw = await this.github(['pr','view',base,'--repo','github.com/'+repo,'--json','headRefOid,statusCheckRollup']);
    const data = prInfo.parse(JSON.parse(raw));
    const rows = data.statusCheckRollup ?? [];
    return ['PR #' + base + ' · ' + data.headRefOid, data.headRefOid !== head ? '该结果不对应本地 HEAD。' : '',
      ...rows.map(row => (row.name || row.context || '检查') + ' · ' + (row.conclusion || row.state || row.status || '未知')),
      !rows.length ? '尚无检查回执。' : ''].filter(Boolean).join('\n\n');
  }
}
