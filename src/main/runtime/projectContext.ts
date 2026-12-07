import { AsyncLocalStorage } from 'node:async_hooks';

// Each concurrent chat carries its own project; never change process.cwd().
const context = new AsyncLocalStorage<string | undefined>();
export const currentProjectRoot = (): string | undefined => context.getStore();
export function withProjectRoot<T>(root: string | undefined, work: () => Promise<T>): Promise<T> {
  return context.run(root, work);
}
