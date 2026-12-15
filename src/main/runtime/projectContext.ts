import { AsyncLocalStorage } from 'node:async_hooks';
import type { CodeChange } from '../../shared/codeChanges';

// Each concurrent chat carries its own project; never change process.cwd().
const context = new AsyncLocalStorage<{ root?: string; notes: string; changes: Map<string, CodeChange> }>();
export const currentProjectRoot = (): string | undefined => context.getStore()?.root;
export const currentProjectChanges = () => context.getStore()?.changes;
export const contextNotes = () => context.getStore()?.notes ?? '';
export function withProjectRoot<T>(root: string | undefined, work: () => Promise<T>, notes = ''): Promise<T> {
  return context.run({ root, notes, changes: new Map() }, work);
}
