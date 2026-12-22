import * as path from 'node:path';
import { z } from 'zod';
import { prepareEdit, textAt } from './changeSet';
import { applyCodeEdits, diffText } from './codeChanges';
import { withFileOperationLock } from './fileOperations';
import { assertWorkspaceAccess } from './workspaces';
import { getToolPermissions, isProjectOperationAllowed } from './toolPermissions';
import { projectApprovalMode, resolveApprovalRequirement } from './approvalMode';
import { runWithSignal } from './async';
import { toolPolicies } from '../tools/policy';
import type { ToolApprovalRequest } from './ToolExecutor';
import type { ProjectCommandResult } from '../../shared/projectCommands';
import type { IntentHooks } from './projectCheckpoint';

export const patchSchema = z.array(z.object({
  filePath: z.string().min(1),
  action: z.enum(['create', 'replace', 'delete']),
  search: z.string().optional().describe('替换时为唯一旧片段，删除时为完整旧正文。'),
  content: z.string().optional().describe('创建时为全文，替换时为新片段。'),
}).strict()).min(1).max(100);

export async function runProjectPatch(input: unknown, options: {
  checkpoint?: IntentHooks;
  protectExisting: boolean; signal?: AbortSignal;
  confirm?: (request: ToolApprovalRequest) => Promise<boolean>;
  approval?: import('./projectReplay').ProjectReplay['approval'];
}): Promise<ProjectCommandResult> {
  const started = Date.now();
  const patch = patchSchema.parse(input);
  const needsDelete = patch.some(item => item.action !== 'replace');
  const approvalMode = projectApprovalMode();
  const authorize = () => {
    if (approvalMode !== projectApprovalMode()) throw new Error('项目审批模式已变更，请重试。');
    options.signal?.throwIfAborted();
    if (!isProjectOperationAllowed('write') || (needsDelete && !getToolPermissions().allowDelete))
      throw new Error('当前智能体权限禁止写入或回滚删除。');
  };
  authorize();
  if (Buffer.byteLength(JSON.stringify(patch)) > 4_000_000) throw new Error('变更集过大，请拆分。');
  let bytes = 0;
  const edits = patch.map(({ filePath, action, search, content }) => {
    if (path.isAbsolute(filePath) || !filePath.trim() || filePath.includes('\0')) throw new Error('请使用项目内相对路径。');
    const target = assertWorkspaceAccess(filePath, 'write');
    const before = textAt(target);
    let after: string | null;
    if (action === 'create') {
      if (before !== null || content === undefined || search !== undefined) throw new Error('新建需要未占用路径和完整正文：' + filePath);
      after = content;
    } else {
      if (options.protectExisting || before === null) throw new Error('不允许修改该文件：' + filePath);
      if (action === 'delete') {
        if (search !== before || content !== undefined) throw new Error('删除必须匹配完整旧正文：' + filePath);
        after = null;
      } else {
        if (!search || content === undefined || !before.includes(search) || before.indexOf(search) !== before.lastIndexOf(search))
          throw new Error('旧代码没有唯一匹配：' + filePath);
        after = before.replace(search, () => content);
      }
    }
    bytes += Buffer.byteLength(before ?? '') + Buffer.byteLength(after ?? '');
    if (bytes > 16_000_000) throw new Error('变更集快照超过 16 MB，请拆分。');
    return prepareEdit({ filePath: target, before, after });
  });
  const preview = edits.map(({ before, after }, i) => {
    const lines = diffText(before, after).filter(line => line.kind !== 'context');
    const body = lines.slice(0, 60).map(line => (line.kind === 'removed' ? '- ' : '+ ') + line.text.slice(0, 240)).join('\n');
    const cut = lines.length > 60 || lines.some(line => line.text.length > 240);
    return patch[i].action + ' ' + patch[i].filePath + '\n' + body + (cut ? '\n（差异已截断）' : '');
  }).join('\n\n');
  const policy = { ...toolPolicies.run_project_command, displayName: '项目变更集' };
  policy.risk = needsDelete ? ['write', 'delete'] : ['write'];
  options.checkpoint?.prepare(edits);
  const automaticEdit = approvalMode === 'auto' && !patch.some(item => item.action === 'delete');
  if (options.checkpoint?.forceApproval || resolveApprovalRequirement(policy.risk, !automaticEdit)) {
    options.approval?.('waiting');
    if (!options.confirm) throw new Error('变更集需要用户确认。');
    const approved = await runWithSignal(() => options.confirm!({
      toolName: 'run_project_command', policy, args: { command: 'apply_patch', files: patch.map(item => item.filePath) },
      preview: '将一起应用 ' + edits.length + ' 个文件的变更。失败时尝试恢复，冲突文件保留现场。\n' + preview,
    }), { signal: options.signal });
    options.approval?.(approved ? 'approved' : 'denied');
    if (!approved) return { status: 'cancelled', durationMs: Date.now() - started, output: '' };
  } else options.approval?.('automatic');
  await withFileOperationLock(async () => {
    authorize();
    options.checkpoint?.issue();
    applyCodeEdits(edits, options.signal);
  });
  return { status: 'completed', durationMs: Date.now() - started, exitCode: 0,
    output: '已应用变更集：' + patch.map(item => item.action + ' ' + item.filePath).join('、'),
    changedFiles: edits.map(item => item.filePath) };
}
