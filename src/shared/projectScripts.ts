export type ProjectScriptResult = {
  status: 'completed' | 'failed' | 'cancelled';
  output: string;
  error?: string;
  durationMs: number;
  fileActions?: number;
};
