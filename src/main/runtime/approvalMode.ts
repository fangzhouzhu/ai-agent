import { currentProjectRoot } from './projectContext';
import { isConversationWorkspace, listWorkspaces } from './workspaces';
import { dataRoot } from './dataLocation'
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { atomicWriteJsonSync } from './persistence';
import type { ApprovalMode, ApprovalScope, ApprovalSettings } from '../../shared/approvalMode';

const storePath = () => path.join(dataRoot(), 'approval-mode.json');
const scopeContext = new AsyncLocalStorage<ApprovalScope>();
const validMode = (mode: unknown): mode is ApprovalMode => mode === 'ask' || mode === 'auto' || mode === 'full';

export function getApprovalSettings(): ApprovalSettings {
  try {
    const saved = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    if (saved && validMode(saved.regular) && validMode(saved.task)) return { regular: saved.regular, task: saved.task };
    // Preserve the user's previous approval choice for both execution paths.
    if (saved && validMode(saved.mode)) return { regular: saved.mode, task: saved.mode };
    throw new Error('审批模式配置无效。');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { regular: 'auto', task: 'auto' };
    throw error;
  }
}

export function currentApprovalScope(): ApprovalScope {
  return scopeContext.getStore() ?? 'regular';
}

export function getApprovalMode(scope: ApprovalScope = currentApprovalScope()): ApprovalMode {
  return projectApprovalMode(scope) ?? getApprovalSettings()[scope];
}

export function projectApprovalMode(scope: ApprovalScope = currentApprovalScope()): ApprovalMode | undefined {
  const root = currentProjectRoot();
  if (!root || scope !== 'regular') return;
  // A chat has a private artifact directory, not a user-granted project.
  if (isConversationWorkspace(root)) return getApprovalSettings().regular;
  return listWorkspaces().find(grant => grant.root === root)?.approvalMode;
}

export function setApprovalMode(mode: ApprovalMode, scope: ApprovalScope = 'regular'): ApprovalMode {
  if (!validMode(mode) || !['regular', 'task'].includes(scope)) throw new Error('审批模式或使用场景无效。');
  atomicWriteJsonSync(storePath(), JSON.stringify({ ...getApprovalSettings(), [scope]: mode }));
  return mode;
}

export function withApprovalScope<T>(scope: ApprovalScope, work: () => Promise<T>): Promise<T> {
  return scopeContext.run(scope, work);
}

// Approval choices never bypass project boundaries or argument validation.
export function resolveApprovalRequirement(risks: readonly string[], otherwise: boolean): boolean {
  const mode = getApprovalMode();
  if (mode === 'full') return false;
  if (mode === 'ask' && risks.some(risk => ['write', 'delete', 'network', 'system'].includes(risk))) return true;
  return otherwise;
}
