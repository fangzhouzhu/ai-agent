import { AsyncLocalStorage } from 'node:async_hooks';
import type { CodeChange } from '../../shared/codeChanges';

// Each concurrent chat carries its own project; never change process.cwd().
export type ProjectRunStore = { chat?: string; read(): string | undefined; save(payload: string): void; clear(): void;
  notes?(): string[]; remember?(payload: string): void;
  replay: import('./projectReplay').ReplayStore; policy(): string | undefined; configure(value: string): void };
const context = new AsyncLocalStorage<{ root?: string; cwd?: string; notes: string; reference?: string; changes: Map<string, CodeChange>; store?: ProjectRunStore }>();
export const currentProjectDirectory = () => context.getStore()?.cwd ?? currentProjectRoot();
export function withProjectDirectory<T>(cwd: string, work: () => Promise<T>): Promise<T> {
  const parent = context.getStore();
  if (!parent?.root) throw new Error('未选择代码项目。');
  return context.run({ ...parent, cwd }, work);
}
export const currentProjectStore = () => context.getStore()?.store;
export const currentProjectRoot = (): string | undefined => context.getStore()?.root;
export const currentProjectChanges = () => context.getStore()?.changes;
export function setProjectReference(reference: string) {
  const store = context.getStore();
  if (store?.root) store.reference = [store.reference, reference].filter(Boolean).join('\n\n');
}
export const projectReference = () => context.getStore()?.reference;
export const contextNotes = () => context.getStore()?.notes ?? '';
export function withProjectRoot<T>(root: string | undefined, work: () => Promise<T>, notes = '', store?: ProjectRunStore): Promise<T> {
  return context.run({ root, notes, changes: new Map(), store }, work);
}
