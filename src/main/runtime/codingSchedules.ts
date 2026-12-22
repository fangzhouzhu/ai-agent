import { getEffectiveAgentProfile } from './agentAccess';
import { app } from 'electron';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { nextOccurrence } from '../../shared/automation';
import { atomicWriteJsonSync, readActiveConfig } from './persistence';
import { isRestorePending, getConversationMeta, projectRunStore } from '../storage';
import { getProject } from './projects';
import { isShutdownPending, trackShutdownWork } from './shutdown';
import { currentProjectRoot, withProjectRoot } from './projectContext';
import { assertWorkspaceAccess, projectExecution } from './workspaces';
import { GitService, type Confirm } from './gitService';
import { review } from './codeReview';
import { textAt } from './changeSet';
import { runProjectCommand } from './projectCommandRunner';
import { ProjectReplay } from './projectReplay';
import { newRun } from './agentRuntime';
import { toolPolicies } from '../tools/policy';
import { writeAppLog } from './logger';
import { isProjectOperationAllowed, withToolPermissions } from './toolPermissions';

type Job = {
  id: string; project: string; chat: string; root: string; action: 'review' | 'test';
  frequency: 'hourly' | 'daily'; time: string; weekday: number; next: number;
  file?: string; hash?: string; result?: string; run?: string;
};
const path = () => join(app.getPath('userData'), 'sage-code-schedules.json');
const read = () => readActiveConfig<Job[]>(path(), []);
const save = (rows: Job[]) => atomicWriteJsonSync(path(), JSON.stringify(rows));
const active = new Set<string>();
const digest = (source: string) => createHash('sha256').update(source).digest('hex');
const unavailable = () => isShutdownPending() || isRestorePending();
function script(root: string, file: string) {
  const name = assertWorkspaceAccess(file);
  if (!/\.[cm]?js$/i.test(file) || projectExecution(root) !== 'isolated' || !isProjectOperationAllowed('isolated'))
    throw new Error('定时测试仅接受隔离授权项目的独立 Node 脚本，不会使用宿主终端。');
  const source = textAt(name);
  if (!source) throw new Error('测试脚本为空。');
  return source;
}

export async function scheduleCommand(message: string, project: string, chat: string, confirm: Confirm, signal: AbortSignal, now = Date.now()) {
  const root = currentProjectRoot()!;
  if (!root || unavailable() || !isProjectOperationAllowed('read')) throw new Error('项目调度不可用。');
  const items = read().filter(j => j.project === project && j.chat === chat);
  if (message === '/schedule list') return items.map(j => [j.id, j.action, j.file, j.frequency, j.time,
    '下次 ' + new Date(j.next).toLocaleString(), j.result, j.run].filter(Boolean).join(' · ')).join('\n\n') || '暂无编码计划。';
  if (message.startsWith('/schedule remove ')) {
    const job = items.find(j => j.id === message.slice(17).trim());
    if (!job || active.has(job.id)) throw new Error('计划不存在或正在运行。');
    save(read().filter(j => j.id !== job.id));
    return '已移除计划。';
  }
  const match = /^\/schedule (review|test) (daily|hourly) ((?:[01]\d|2[0-3]):[0-5]\d)(?: (.+))?$/.exec(message);
  if (!match || (match[1] === 'test') !== Boolean(match[4])) throw new Error('使用 /schedule review daily 09:00 或 /schedule test daily 09:00 checks.js');
  const [, action, frequency, time, file] = match;
  const source = file ? script(root, file) : '';
  const job: Job = { project, chat, root, action: action === 'test' ? 'test' : 'review', file,
    frequency: frequency === 'daily' ? 'daily' : 'hourly', time, weekday: 0, id: randomUUID(), next: 0,
    hash: source ? digest(source) : undefined };
  if (!await confirm({ toolName: 'run_project_command', policy: toolPolicies.run_project_command, args: { command: message },
    preview: '仅应用运行时定时执行，按本地时间。' + message + '\n' + root + '\n' +
      (source ? '仅隔离执行以下固定脚本，内容变化需重新创建计划。\n' + source : '只读审查工作区，不修改文件。') })) return '已取消。';
  signal.throwIfAborted();
  if (unavailable()) throw new Error('应用正在退出或等待重启。');
  const rows = read();
  if (rows.some(j => j.chat === chat && j.action === action && j.file === file && j.frequency === frequency &&
    (frequency === 'daily' ? j.time === time : j.time.slice(-2) === time.slice(-2)))) throw new Error('计划重复。');
  job.next = nextOccurrence(job, now);
  save([...rows, job]);
  return '已创建 ' + job.id + ' · ' + new Date(job.next).toLocaleString();
}

async function execute(job: Job) {
  if (unavailable() || getConversationMeta(job.chat)?.projectId !== job.project || getProject(job.project).root !== job.root)
    throw new Error('计划授权失效。');
  const store = projectRunStore(job.chat);
  const state = { ...newRun(), runId: job.run! };
  const replay = new ProjectReplay(store.replay, state);
  replay.emit('run','started');
  try {
    if (store.read()) throw new Error('项目有未完成检查点。');
    const permissions = getEffectiveAgentProfile(job.chat)?.tools;
    const report = await withToolPermissions(permissions, () => withProjectRoot(job.root, async () => {
      if (job.action === 'review') {
        const { findings, scanned } = review(await new GitService().diff());
        return '审查 ' + scanned + ' 个文件，发现 ' + findings.length + ' 项 ' +
          findings.slice(0, 8).map(f => f.severity + ' ' + f.file + ':' + f.line).join('、');
      }
      const source = script(job.root, job.file!);
      if (digest(source) !== job.hash) throw new Error('脚本变化，请重建计划。');
      const result = await runProjectCommand('node -', { stdin: source, confirm: async () =>
        !unavailable() && projectExecution(job.root) === 'isolated' && read().some(j => j.id === job.id && j.run === job.run) });
      if (result.status !== 'completed' || result.exitCode !== 0) throw new Error('隔离测试失败，退出码 ' + (result.exitCode ?? '未知'));
      return '隔离测试通过';
    }));
    replay.emit('check','passed',{ step: 1, operation: job.action });
    replay.emit('run','completed');
    return report;
  } catch (e) {
    replay.emit('check','failed',{ step: 1, operation: job.action });
    replay.emit('run','failed');
    throw e;
  }
}

export async function dispatchCoding(now = Date.now()) {
  if (unavailable()) return;
  const runs: Promise<void>[] = [];
  for (const job of read()) {
    if (active.has(job.id) || !Number.isFinite(job.next) || job.next > now) continue;
    const missed = now - job.next > 90000;
    const rows = read();
    const row = rows.find(j => j.id === job.id && j.next === job.next);
    if (!row) continue;
    row.next = nextOccurrence(job, now);
    row.run = missed ? undefined : randomUUID();
    row.result = missed ? '客户端离线，已跳过' : '已领取，若中断请查回放';
    save(rows);
    if (missed) continue;
    active.add(job.id);
    runs.push(trackShutdownWork(async () => {
      try { row.result = await execute(row); }
      catch (error) {
        row.result = '失败 ' + String(error).slice(0, 300);
        writeAppLog('error','coding-schedule','定时任务失败',{ id: row.id, run: row.run, issue: row.result });
      } finally { active.delete(job.id); }
      const latest = read();
      const current = latest.find(j => j.id === row.id && j.run === row.run);
      if (current) { current.result = row.result; save(latest); }
    }));
  }
  await Promise.all(runs);
}
