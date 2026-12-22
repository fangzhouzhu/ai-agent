export type ProjectCommandResult = {
  status: 'completed' | 'failed' | 'cancelled';
  output: string;
  error?: string;
  durationMs: number;
  elapsedMs?: number;
  exitCode?: number | null;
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
  target?: string;
  phase?: 'prepare' | 'inspect' | 'recover' | 'edit' | 'terminal' | 'verify';
  startedAt?: number;
};
