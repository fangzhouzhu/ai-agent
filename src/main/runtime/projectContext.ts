import { AsyncLocalStorage } from 'node:async_hooks';
import type { CodeChange } from '../../shared/codeChanges';

// Each concurrent chat carries its own project; never change process.cwd().
const context = new AsyncLocalStorage<{ root?: string; changes: Map<string, CodeChange> }>();
export const currentProjectRoot = (): string | undefined => context.getStore()?.root;
export const currentProjectChanges = () => context.getStore()?.changes;
export function withProjectRoot<T>(root: string | undefined, work: () => Promise<T>): Promise<T> {
  return context.run({ root, changes: new Map() }, work);
}
