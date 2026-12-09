export type ApprovalMode = 'ask' | 'auto' | 'full';
export type ApprovalScope = 'regular' | 'task';
export type ApprovalSettings = Record<ApprovalScope, ApprovalMode>;
