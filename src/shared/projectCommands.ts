export type ProjectCommandResult = {
  status: 'completed' | 'failed' | 'cancelled';
  output: string;
  error?: string;
  durationMs: number;
};
