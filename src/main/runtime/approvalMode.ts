import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { atomicWriteJsonSync } from './persistence';
import type { ApprovalMode } from '../../shared/approvalMode';

const storePath = () => path.join(app.getPath('userData'), 'ai-agent', 'approval-mode.json');
export function getApprovalMode(): ApprovalMode {
  try {
    const mode: unknown = JSON.parse(fs.readFileSync(storePath(), 'utf8')).mode;
    if (mode === 'ask' || mode === 'auto' || mode === 'full') return mode;
    throw new Error('批准模式配置无效。');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'auto';
    throw error;
  }
}
export function setApprovalMode(mode: ApprovalMode): ApprovalMode {
  if (!['ask', 'auto', 'full'].includes(mode)) throw new Error('批准模式无效。');
  atomicWriteJsonSync(storePath(), JSON.stringify({ mode }));
  return mode;
}

// This controls approval only. Workspace and tool access checks still apply.
export function resolveApprovalRequirement(risks: readonly string[], otherwise: boolean): boolean {
  const mode = getApprovalMode();
  if (mode === 'full') return false;
  if (mode === 'ask' && risks.some(risk => ['write', 'delete', 'network', 'system'].includes(risk))) return true;
  return otherwise;
}
