import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import * as path from 'node:path';
import type { CompatibleToolCall } from '../openaiCompatible';
import type { ProjectCommandResult } from '../../shared/projectCommands';
import { newRun, validBatch, type RunState, type ToolReceipt } from './agentRuntime';
import { textAt, type Edit } from './changeSet';
import { getCodeChanges, reconcileChanges, verifyProjectChanges } from './codeChanges';
import type { ChatMessage } from '../agent';
import { currentProjectChanges, type ProjectRunStore } from './projectContext';
import { ProjectVerification } from './projectVerification';
import { ProjectReplay } from './projectReplay';
import { assertWorkspaceAccess, listWorkspaces } from './workspaces';
import { getToolPermissions } from './toolPermissions';

type Stage = 'model' | 'tools' | 'approval' | 'edit' | 'test' | 'shell';
type Intent = {
  id: string; command: string; effect?: string; edits?: Edit[];
  automatic?: 'baseline' | 'check';
};
type Checkpoint = {
  version: 1; root: string; identity: string; rights: string; request: string;
  cwd?: { path: string; identity: string; grants: string; locks: string[] };
  run: RunState; stage: Stage; queue: CompatibleToolCall[]; pending?: Intent;
  changedPaths?: string[];
  changes: string[]; created: string[]; files: [string, string][];
  history: Pick<ChatMessage, 'role' | 'content'>[];
  needsReview?: boolean;
  draft?: import('./projectFileTools').FileDraft;
  issuedOperation?: boolean;
  stoppedProcess?: boolean;
  verification: ReturnType<ProjectVerification['snapshot']>;
  recent: string[]; updated: number;
};
export type IntentHooks = {
  forceApproval: boolean;
  prepare(edits?: Edit[]): void;
  issue(): void;
};
const stages = { model: '模型请求', tools: '工具调度', approval: '等待审批', edit: '文件修改', test: '验证命令', shell: '宿主命令' };
const identity = (root: string) => {
  const stat = statSync(root, { bigint: true });
  return [stat.dev, stat.ino, stat.birthtimeNs].join(':');
};
const rights = (root: string) => {
  const grant = listWorkspaces().find(item => path.relative(root, item.root) === '');
  if (!grant) throw new Error('项目授权已撤销。');
  return JSON.stringify([grant.id, grant.allowWrite, grant.allowDelete, grant.execution, getToolPermissions()]);
};
const digest = (value: string | null) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const emptyCheckpoint = '当前会话没有待恢复的任务，可以直接发送新消息。';
const help = '在原项目对话输入 /checkpoint 查看，/resume 继续，/discard 放弃检查点（不会撤销文件）。';
export const recoveryCommand = /^\/(?:checkpoint|resume(?: retry)?|discard)$/;

function read(store: ProjectRunStore) {
  const raw = store.read();
  if (!raw) return;
  const value = JSON.parse(raw) as Checkpoint;
  if (value.version !== 1 || !value.run?.runId || !Object.hasOwn(stages, value.stage) ||
      !Array.isArray(value.queue) || !validBatch(value.queue)) throw new Error('检查点格式无效，请核对工作目录。');
  return value;
}

export function checkpointAction(store: ProjectRunStore) {
  try {
    const saved = read(store);
    if (!saved) return;
    return saved.stage === 'shell' || saved.stage === 'test' ? 'review' as const : 'resume' as const;
  } catch { return 'review' as const; }
}

export function checkpointNotice(store: ProjectRunStore, message: string) {
  if (message === '/discard') {
    let prior: Checkpoint | undefined;
    try { prior = read(store); if (!prior) return emptyCheckpoint; } catch { /* A damaged checkpoint must still be discardable. */ }
    store.clear();
    if (prior) new ProjectReplay(store.replay, prior.run).emit('run', 'discarded');
    return '已放弃当前对话的编码检查点，未修改项目文件。';
  }
  const saved = read(store);
  if (!saved) return recoveryCommand.test(message) ? emptyCheckpoint : undefined;
  const completed = saved.run.steps?.filter(step => step.status === 'completed').length ?? 0;
  const paths = saved.changedPaths?.length ? '（' + saved.changedPaths.join('、') + (saved.changes.length > saved.changedPaths.length ? '等' : '') + '）' : '';
  const summary = '已完成 ' + completed + ' 项操作，已记录 ' + (saved.run.steps?.length ?? 0) + ' 条工具回执，' + saved.changes.length +
    ' 个文件变更' + paths + '。' + (saved.queue.length ? '待核实或继续的操作 ' + saved.queue.length + ' 项。' : '待继续处理任务。');
  if (saved.stage === 'shell') {
    const status = saved.stoppedProcess ? '宿主命令进程已退出，外部副作用仍需核对。' : '宿主命令结果未知，不能自动重放。';
    return status + summary + '请核对文件和外部状态，输入 /discard 放弃检查点后重新规划，不会自动撤销变更。\n\n' +
      (saved.pending?.command ?? '').slice(0, 500);
  }
  if (saved.stage === 'test' && message !== '/resume retry')
    return summary + '验证命令可能已执行，请先核对变更。确认需要重跑时输入 /resume retry，或放弃检查点。不会自动撤销变更。';
  if (message === '/resume' || message === '/resume retry') return;
  const progress = saved.draft ? '，已暂存 ' + saved.draft.filePath + ' ' + saved.draft.parts.length + '/' + saved.draft.total + ' 段，尚未写入' : '';
  const detail = saved.pending ? '，待核实操作 ' + saved.pending.command.slice(0, 200) : '';
  return '当前对话有未结束的编码任务。阶段为' + stages[saved.stage] + detail + progress +
    '。' + summary + '\n' + saved.request.slice(0, 300) + '\n' + help;
}

export class ProjectCheckpoint {
  readonly run: RunState;
  readonly verification: ProjectVerification;
  readonly created: Set<string>;
  readonly request: string;
  readonly restored: boolean;
  private readonly saved: Checkpoint;
  private readonly files: Map<string, string>;
  private failure?: Error;
  private retryId?: string;
  private result?: ProjectCommandResult;

  constructor(private store: ProjectRunStore, root: string, message: string, history: ChatMessage[]) {
    const prior = read(store);
    this.restored = !!prior;
    if (prior && !/^\/resume(?: retry)?$/.test(message)) throw new Error(help);
    if (!prior && recoveryCommand.test(message)) throw new Error(emptyCheckpoint);
    assertWorkspaceAccess(root);
    if (prior && (prior.root !== root || prior.identity !== identity(root))) throw new Error('项目路径或目录身份变化，已停止恢复。' + help);
    if (prior && prior.rights !== rights(root)) throw new Error('项目或智能体权限已变化，请核对授权后再恢复。' + help);
    this.run = prior?.run ?? newRun();
    this.request = prior?.request ?? message;
    this.verification = new ProjectVerification(root, this.request.replace(/^\/cwd[ \t]+[^\n]+\n/, ''), this.run.runId);
    this.created = new Set(prior?.created);
    this.files = new Map(prior?.files);
    this.saved = prior ?? {
      version: 1, root, identity: identity(root), rights: rights(root), request: message, run: this.run, stage: 'model',
      queue: [], changes: [], created: [], files: [], verification: this.verification.snapshot(), recent: [], updated: Date.now(),
      history: history.filter(item => item.role !== 'system').slice(-12).map(({ role, content }) => ({ role, content: content.slice(-4000) })),
    };
    if (prior) this.verification.restore(prior.verification);
  }

  get draft() { return this.saved.draft; }
  stage(draft: NonNullable<Checkpoint['draft']>) {
    this.saved.draft = draft;
    this.save('model');
  }
  get queue() { return this.saved.queue; }
  get history() { return this.saved.history; }
  get context() { return this.saved.recent.join('\n').slice(-16000); }
  get automatic() { return this.saved.pending?.automatic; }

  trackDirectory(cwd: string, directories: string[], locks: string[]) {
    const old = this.saved.cwd;
    const grants = JSON.stringify(listWorkspaces().filter(grant => directories.includes(grant.root))
      .map(grant => [grant.id, grant.allowWrite, grant.allowDelete, grant.execution]));
    if (old && (old.path !== cwd || old.identity !== identity(cwd)))
      throw new Error('工作目录身份变化，已停止恢复。' + help);
    if (old && (old.grants !== grants || old.locks.join() !== locks.join()))
      throw new Error('工作目录授权或包管理器变化，已停止恢复。' + help);
    this.saved.cwd = { path: cwd, identity: identity(cwd), grants, locks };
    for (const directory of directories) {
      for (const name of ['AGENTS.md', 'package.json']) {
        const file = path.join(directory, name);
        if (!this.files.has(file)) this.files.set(file, digest(textAt(file)));
      }
    }
  }

  private save(stage: Stage) {
    if (this.failure) throw this.failure;
    const data = this.saved;
    data.stage = stage;
    data.updated = Date.now();
    data.verification = this.verification.snapshot();
    const changed = [...currentProjectChanges()!.values()];
    data.changes = changed.map(item => item.id);
    data.changedPaths = changed.slice(0, 5).map(item => item.relativePath);
    data.created = [...this.created];
    data.files = [...this.files];
    try { this.store.save(JSON.stringify(data)); }
    catch (error) {
      this.failure = new Error('编码检查点保存失败，停止执行。' + String(error));
      throw this.failure;
    }
  }

  async recover(retry: boolean) {
    if (!this.restored) return;
    const { stage, pending, changes } = this.saved;
    const edits = pending?.edits ?? [];
    const issued = stage === 'edit';
    if (issued && !edits.length) throw new Error('缺少写入意图，无法安全恢复。' + help);
    const conflicts: string[] = [];
    for (const [file, hash] of this.files) {
      if (issued && edits.some(edit => edit.filePath === file)) continue;
      if (digest(textAt(file)) !== hash) conflicts.push(file);
    }
    if (conflicts.length) throw new Error('文件冲突：' + conflicts.join('、') + '。保留了外部修改，请核对并恢复原版本后 /resume，或 /discard 后重新规划。');
    if (stage === 'shell') throw new Error('宿主命令结果未知，不能自动重放。请核对外部状态，使用 /checkpoint 查看命令，/discard 后重新规划。');
    if (stage === 'test' && !retry) throw new Error('测试可能已执行，请核对副作用。确认需要重跑时输入 /resume retry，或 /discard 放弃。');
    const map = currentProjectChanges()!;
    for (const item of getCodeChanges(changes)) {
      if (!item.reverted || edits.some(edit => edit.filePath === item.filePath)) map.set(item.filePath, item);
    }
    if (this.saved.needsReview) this.verification.changed();
    if (pending) this.retryId = pending.id;
    let reconciled: string[] = [];
    if (issued && pending && edits.length) {
      const current = edits.map(edit => textAt(edit.filePath));
      if (edits.every((edit, i) => current[i] === edit.after)) {
        // The filesystem committed first. Rebuild only missing diff records; never repeat the operation.
        reconcileChanges(edits);
        for (const edit of edits) {
          if (edit.before === null) this.created.add(edit.filePath);
          this.files.set(edit.filePath, digest(edit.after));
          if (map.get(edit.filePath)?.reverted) map.delete(edit.filePath);
        }
        const steps = this.run.steps ??= [];
        const receipt: ToolReceipt = { runId: this.run.runId, stepId: this.run.runId + ':' + (steps.length + 1),
          callId: pending.id, round: this.run.round, name: 'run_project_command', status: 'completed',
          effect: pending.effect, durationMs: 0 };
        steps.push(receipt);
        this.verification.changed();
        this.complete(receipt);
        reconciled = edits.map(edit => edit.filePath);
      } else if (!edits.every((edit, i) => current[i] === edit.before)) {
        throw new Error('写入结果不一致，已暂停。请核对文件冲突：' + edits.map(item => item.filePath).join('、') +
          '。恢复全部原文或目标版本后 /resume，或 /discard 放弃。');
      } else if (!retry) throw new Error('未找到预期写入结果。核对文件后输入 /resume retry 重新审批，或 /discard 放弃。');
    }
    try { await verifyProjectChanges(); }
    catch (error) { throw new Error('变更快照冲突，请核对文件后 /resume，或 /discard 放弃。' + String(error)); }
    await this.verification.revalidate();
    return reconciled;
  }

  stopped() {
    if (this.failure || !this.store.read()) return;
    const data = this.saved;
    if (!data.draft && !this.restored && !data.issuedOperation && !currentProjectChanges()?.size &&
        (data.stage === 'model' || data.stage === 'tools' || data.stage === 'approval')) {
      this.store.clear();
      return;
    }
    if (data.stage === 'shell' && this.result?.processExited) {
      data.stoppedProcess = true;
      this.save('shell');
    }
  }

  reviewed() { this.saved.needsReview = false; }
  model() { this.save('model'); }
  batch(calls: CompatibleToolCall[], assembled = false) {
    if (assembled) delete this.saved.draft;
    this.saved.queue = [...calls];
    this.save('tools');
  }
  begin(call: CompatibleToolCall, effect?: string, automatic?: Intent['automatic']) {
    this.result = undefined;
    const command = JSON.parse(call.function.arguments).command;
    this.saved.pending = { id: call.id, command: String(command), effect, automatic };
    this.save('tools');
  }

  hooks(test: boolean): IntentHooks | undefined {
    const pending = this.saved.pending;
    if (!pending) return;
    return {
      forceApproval: this.retryId === pending.id || (!!this.retryId && !!pending.automatic),
      prepare: edits => {
        pending.edits = edits?.map(({ filePath, before, after }) => ({ filePath, before, after }));
        for (const edit of edits ?? []) this.files.set(edit.filePath, digest(edit.before));
        this.save('approval');
      },
      issue: () => {
        this.saved.issuedOperation = true;
        this.save(pending.edits?.length ? 'edit' : test ? 'test' : 'shell');
      },
    };
  }

  observed(result: ProjectCommandResult, readFile?: string) {
    this.result = result;
    if (readFile) {
      try { this.files.set(readFile, digest(textAt(readFile))); } catch { /* Oversized reads cannot be snapshotted. */ }
    }
  }

  complete(receipt: ToolReceipt) {
    const { pending, queue } = this.saved;
    if (pending && pending.id === receipt.callId) {
      if (this.result?.filePath || this.result?.changedFiles?.length) this.saved.needsReview = true;
      for (const item of currentProjectChanges()!.values()) {
        if (this.result?.filePath === item.filePath || this.result?.changedFiles?.includes(item.filePath) || !this.files.has(item.filePath))
          this.files.set(item.filePath, digest(textAt(item.filePath)));
      }
      for (const edit of pending.edits ?? []) {
        if (receipt.status === 'completed') this.files.set(edit.filePath, digest(edit.after));
      }
      this.saved.recent.push(JSON.stringify([pending.command, receipt.status, this.result?.exitCode,
        this.result?.error, this.result?.output.slice(0, 1500)]));
      this.saved.recent = this.saved.recent.slice(-24);
      this.saved.pending = undefined;
      this.retryId = undefined;
      this.result = undefined;
    }
    if (queue[0]?.id === receipt.callId) queue.shift();
    this.save('tools');
  }

  knowledge() {
    const hints = new Map<string,string>();
    for (const raw of this.store.notes?.() ?? []) {
      try {
        const saved = JSON.parse(raw);
        if (saved.root !== this.saved.root || saved.identity !== this.saved.identity || saved.rights !== this.saved.rights) continue;
        for (const [name, hash] of saved.files) {
          if (hints.size >= 8) break;
          if (hints.has(name) || typeof name !== 'string' || name.length > 220 || path.isAbsolute(name)) continue;
          const file = assertWorkspaceAccess(path.join(this.saved.root, name));
          if (statSync(file).nlink !== 1) continue;
          const body = textAt(file);
          if (!body || digest(body) !== hash) continue;
          const names = [...body.matchAll(/^(?:export\s+)?(?:async\s+)?(?:class|interface|function|def|fn|func|type|struct)\s+(\w{1,64})/gm)]
            .slice(0,6).map(m => m[1]);
          hints.set(name, names.join(', '));
        }
      } catch { /* Missing, stale or revoked entries never supply context. */ }
    }
    return hints.size ? '近期项目文件和声明（仅索引数据，按需重读）\n' + JSON.stringify([...hints]) : '';
  }

  finish() {
    if (this.failure) throw this.failure;
    const files = [...this.files].filter(([file]) => /\.(?:[cm]?[jt]sx?|py|go|rs|java|cpp|cs|vue|svelte)$/i.test(file))
      .slice(-12).map(([file, hash]) => [path.relative(this.saved.root, file), hash]);
    if (files.length) this.store.remember?.(JSON.stringify({ root: this.saved.root, identity: this.saved.identity, rights: this.saved.rights, files }));
    this.store.clear();
  }
}
