type ShutdownActions = {
  stopWork: () => Promise<void>;
  saveRenderer: () => Promise<void>;
  flush: () => Promise<void>;
  relaunch: () => void;
  quit: () => void;
  failed: (error: unknown) => void;
};
let stopping = false;
const activeWork = new Set<Promise<unknown>>();
export function isShutdownPending(): boolean { return stopping; }
export function trackShutdownWork<T>(work: () => Promise<T>): Promise<T> {
  if (stopping) return Promise.reject(new Error('应用正在保存并退出，请稍后重试。'));
  const pending = work();
  activeWork.add(pending);
  void pending.then(() => activeWork.delete(pending), () => activeWork.delete(pending));
  return pending;
}
export async function drainShutdownWork(): Promise<void> {
  while (activeWork.size) await Promise.allSettled([...activeWork]);
}

export class ShutdownCoordinator {
  private pending: Promise<void> | null = null;
  private restart = false;
  canExit = false;
  constructor(private actions: ShutdownActions) {}
  get busy(): boolean { return this.pending !== null; }
  request(restart = false): Promise<void> {
    stopping = true;
    this.restart ||= restart;
    if (this.pending) return this.pending;
    this.pending = (async () => {
      try {
        await this.actions.stopWork();
        await this.actions.saveRenderer();
        await this.actions.flush();
        if (this.restart) this.actions.relaunch();
        this.canExit = true;
        this.actions.quit();
      } catch (error) {
        this.canExit = false;
        stopping = false;
        this.restart = false;
        this.actions.failed(error);
        throw error;
      } finally { this.pending = null; }
    })();
    return this.pending;
  }
}

export async function withShutdownTimeout(work: Promise<void>, timeoutMs = 15_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('停止执行或保存数据超时，应用已保留，请稍后重试。')), timeoutMs);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}
