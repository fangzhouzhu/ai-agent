export const TASK_PHASES = [
  { id: 'planning', label: '理解与规划' },
  { id: 'working', label: '执行与取证' },
  { id: 'synthesizing', label: '整理结论' },
  { id: 'checking', label: '核对证据' },
  { id: 'delivering', label: '生成成果' },
  { id: 'verifying', label: '验收成果' },
  { id: 'done', label: '已完成' },
] as const;
export type TaskPhase = typeof TASK_PHASES[number]['id'];
export type TaskWorkflowView = {
  version: 2; phase: TaskPhase; round: number; calls: number; searches: number;
  recoverable: boolean; updatedAt: number;
  failure?: { phase: TaskPhase; code: string; message: string; recoverable: boolean };
};

/** Queue entry to exit, including waits. Boundaries refer to the persisted step order. */
export type TaskAttempt = {
  modelSelection?: import('./conversationModel').ConversationModel;
  firstStep: number;
  startedAt: number;
  endedAt?: number;
  resumed: boolean;
};
