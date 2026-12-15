export type ProjectCommandResult = {
  status: 'completed' | 'failed' | 'cancelled';
  output: string;
  error?: string;
  durationMs: number;
};

export type ProjectCommandInput = {
  operation?: string;
  command?: string;
  script?: string;
  note?: string;
  target?: string;
};
