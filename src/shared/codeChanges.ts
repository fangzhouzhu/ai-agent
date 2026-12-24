export type CodeChange = { id: string; filePath: string; relativePath: string; added: number; removed: number; reverted: boolean; operation?: "created" | "edited" | "deleted" };
export type DiffLine = { kind: 'context' | 'added' | 'removed'; text: string; oldLine?: number; newLine?: number };
export type CodeDiff = { change: CodeChange; lines: DiffLine[] };
