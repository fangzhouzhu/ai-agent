import type { RunState, ToolReceipt } from './agentRuntime';
import type { VerificationReceipt } from '../../shared/projectCommands';
import { writeAppLog } from './logger';
import { writeFile } from 'node:fs/promises';

export type ReplayStore = {
  append(run: string, payload: string, start: boolean): void;
  list(): { run: string; payload: string }[];
  events(run: string): { seq: number; payload: string }[];
};

const kinds = ['run', 'model', 'tool', 'approval', 'change', 'baseline', 'check', 'queue', 'usage', 'route'] as const;
const statuses = ['started', 'resumed', 'completed', 'partial', 'failed', 'timeout', 'cancelled', 'invalid',
  'cached', 'duplicate', 'budget', 'denied', 'approved', 'automatic', 'waiting', 'truncated', 'passed',
  'existing', 'skipped', 'stale', 'reconciled', 'discarded'] as const;
const operations = ['read_file', 'list_directory', 'write_file', 'replace_in_file', 'apply_patch', 'verify_command',
  'search_files', 'search_file_content', 'run_project_command', 'verify_changes', 'test', 'lint', 'typecheck', 'build', 'check',
  'browser', 'symbols', 'git', 'review', 'tree', 'code', 'research', 'mcp', 'plugin', 'schedule', 'configured_window', 'compact_memory', 'balanced_memory', 'local_only', 'local_profile', 'online_profile'];
type Status = typeof statuses[number];
type Event = import('./projectBudget').Usage & {
  kind: typeof kinds[number]; status: Status; at: number; round: number;
  step?: number; operation?: string; durationMs?: number; exitCode?: number; files?: number;
  changeIds?: string[]; editStep?: number;
  gap?: boolean; childId?: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const integer = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;

// Allowlist twice. Neither untrusted provider IDs nor arbitrary diagnostic text belong in exports.
function project(value: Event): Event {
  if (!value || !kinds.includes(value.kind) || !statuses.includes(value.status) ||
    !Number.isSafeInteger(value.at) || !Number.isSafeInteger(value.round)) throw new Error('回放事件格式无效。');
  return { kind: value.kind, status: value.status, at: value.at, round: value.round, gap: value.gap === true || undefined,
    childId: typeof value.childId === 'string' && uuid.test(value.childId) ? value.childId : undefined,
    input: integer(value.input), output: integer(value.output), total: integer(value.total),
    estimate: integer(value.estimate), retries: integer(value.retries), requestMs: integer(value.requestMs),
    micros: integer(value.micros), estimatedMicros: integer(value.estimatedMicros),
    editStep: integer(value.editStep), changeIds: Array.isArray(value.changeIds)
      ? value.changeIds.filter(id => typeof id === 'string' && uuid.test(id)).slice(0, 100) : undefined,
    step: integer(value.step), operation: operations.includes(value.operation ?? '') ? value.operation : undefined,
    durationMs: integer(value.durationMs), exitCode: integer(value.exitCode), files: integer(value.files) };
}

export class ProjectReplay {
  private active?: number;
  private lastEdit?: number;
  private operation?: string;
  private lost = false;
  constructor(private store: ReplayStore | undefined, private state: RunState) {
    if (!store || !state.steps?.length) return;
    try {
      for (const row of store.events(state.runId).reverse()) {
        const event = project(JSON.parse(row.payload));
        if (event.kind === 'change') {
          this.lastEdit = event.step;
          break;
        }
      }
    } catch { this.lost = true; }
  }

  emit(kind: Event['kind'], status: Status, fields: Partial<Event> = {}) {
    if (!this.store) return;
    try {
      if (!uuid.test(this.state.runId)) return;
      const event = project({ step: this.active, ...fields, gap: this.lost, at: Date.now(), round: this.state.round, kind, status });
      this.store.append(this.state.runId, JSON.stringify(event), kind === 'run' && ['started', 'resumed'].includes(status));
      this.lost = false;
    } catch {
      // Diagnostics must never cause a committed operation to be repeated.
      if (!this.lost) writeAppLog('warn', 'project-replay', '事件记录失败，回放可能不完整');
      this.lost = true;
    }
  }

  begin(operation: string) {
    if (this.active) return; // One batched read can have several native sub-reads.
    this.active = (this.state.steps?.length ?? 0) + 1;
    this.operation = operation;
    this.emit('tool', 'started', { operation });
  }

  approval = (status: 'waiting' | 'approved' | 'denied' | 'automatic') => this.emit('approval', status);

  change(files: number, changeIds: string[], reconciled = false) {
    if (!files) return;
    this.lastEdit = this.active ?? this.state.steps?.length;
    this.emit('change', reconciled ? 'reconciled' : 'completed', { files, changeIds, step: this.lastEdit });
  }

  complete(step: ToolReceipt) {
    this.emit('tool', step.status, { step: this.state.steps?.length, operation: this.operation, durationMs: step.durationMs });
    this.operation = undefined;
    this.active = undefined;
  }

  check = (receipt: VerificationReceipt) => {
    const original = this.state.steps?.findIndex(s => s.callId === receipt.callId) ?? -1;
    const operation = receipt.command === 'verify_changes' ? 'verify_changes'
      : /\b(test|lint|typecheck|build|check)\b/.exec(receipt.command)?.[1] ?? 'verify_command';
    this.emit(receipt.phase, receipt.status, { operation, durationMs: receipt.durationMs, editStep: this.lastEdit,
      exitCode: receipt.exitCode ?? undefined, step: original >= 0 ? original + 1
        : this.active ?? (operation === 'verify_changes' ? this.lastEdit : undefined) });
  };
}

export const replayCommand = /^\/replay(?:\s|$)/;
export async function saveReplay(file: string, json: string) {
  try { await writeFile(file, json, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('文件已存在，请重新导出并选择新文件名。');
    throw new Error('回放导出失败，请核对保存位置与磁盘空间后重试。');
  }
  return true;
}

const help = '输入 `/replay` 查看最近运行，`/replay list` 列出记录，`/replay 运行ID 步骤号` 定位调用，`/replay export [运行ID]` 导出 JSON。';
const failures = new Set(['failed', 'denied', 'invalid', 'timeout', 'cancelled', 'budget', 'skipped', 'stale', 'truncated']);

function decode(payload: string) {
  try { return project(JSON.parse(payload)); }
  catch { throw new Error('回放记录格式异常，已停止读取。'); }
}

export async function replayNotice(store: ReplayStore, message: string,
  save: (run: string, json: string) => Promise<boolean>) {
  const [, action, arg, extra] = message.trim().split(/\s+/);
  const runs = store.list().filter(item => uuid.test(item.run));
  if (!runs.length) return '当前项目对话没有回放记录。';
  if (extra) return help;
  if (action === 'list' && !arg) return runs.map(({ run, payload }) => {
    const event = decode(payload);
    return '- ' + run + ' · ' + new Date(event.at).toLocaleString() + ' · ' + event.kind + '/' + event.status;
  }).join('\n') + '\n\n' + help;
  const exporting = action === 'export';
  const run = (exporting ? arg : action) ?? runs[0].run;
  if (!runs.some(item => item.run === run)) return '当前对话没有该运行记录。' + help;
  const events = store.events(run).map(row => ({ seq: integer(row.seq), ...decode(row.payload) }));
  const incomplete = events[0]?.kind !== 'run' || events[0].status !== 'started' || events.some(e => e.gap);
  const issues = events.filter(event => failures.has(event.status));
  if (exporting) {
    const json = JSON.stringify({ version: 1, runId: run, incomplete, issueEvents: issues.map(e => e.seq), events }, null, 2);
    return await save(run, json) ? '已导出脱敏回放，共 ' + events.length + ' 条事件。' : '已取消导出。';
  }
  if (arg && !/^[1-9]\d*$/.test(arg)) return help;
  const selected = arg ? events.filter(e => e.step === Number(arg) || e.editStep === Number(arg)) : events;
  if (!selected.length) return '未找到该步骤。' + help;
  const describe = (e: typeof events[number]) => [
    '- #' + e.seq, new Date(e.at).toLocaleTimeString(), '轮次 ' + e.round, e.step && '步骤 ' + e.step, e.kind, e.operation, e.status,
    e.editStep && e.editStep !== e.step && '关联修改步骤 ' + e.editStep,
    e.exitCode !== undefined && '退出码 ' + e.exitCode, e.files && e.files + ' 个文件',
    e.durationMs !== undefined && e.durationMs + ' ms',
  ].filter(Boolean).join(' · ');
  return [arg ? '步骤标识 `' + run + ':' + arg + '`' : '运行 `' + run + '`', incomplete && '部分事件缺失，记录可能已截断。',
    events.at(-1)?.kind !== 'run' || ['started', 'resumed'].includes(events.at(-1)!.status)
      ? '没有结束事件，运行可能已中断。' : '结束状态 ' + events.at(-1)!.status,
    !arg && issues.length && '最近异常（含后续已修复的步骤）\n\n' + issues.slice(-6).map(describe).join('\n'),
    '事件时间线',
    selected.length > 60 && '以下仅展示最后 60 条，完整记录可导出。',
    selected.slice(-60).map(describe).join('\n'), help].filter(Boolean).join('\n\n');
}
