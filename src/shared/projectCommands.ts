export type VerificationReceipt = {
  runId: string;
  callId?: string;
  invocation?: string;
  command: string;
  cwd: string;
  phase: 'baseline' | 'check';
  source: string;
  version: string;
  status: 'passed' | 'failed' | 'existing' | 'skipped' | 'timeout' | 'stale';
  exitCode: number | null;
  durationMs: number;
  finishedAt?: number;
  revision?: number;
  passedBeforeEdit?: boolean;
  diagnostic: string;
};

export type ProjectCommandResult = {
  verification?: VerificationReceipt;
  status: 'completed' | 'failed' | 'cancelled';
  output: string;
  error?: string;
  durationMs: number;
  elapsedMs?: number;
  exitCode?: number | null;
  processExited?: boolean;
  fallback?: 'powershell';
  filePath?: string;
  changedFiles?: string[];
  readRange?: { start: number; end: number };
  totalLines?: number;
  taskStatus?: 'completed' | 'partial';
  outputTruncated?: boolean;
};

export type ProjectCommandInput = {
  operation?: string;
  command?: string;
  script?: string;
  note?: string;
  notice?: string;
  target?: string;
  phase?: 'prepare' | 'inspect' | 'recover' | 'edit' | 'terminal' | 'verify';
  startedAt?: number;
};
