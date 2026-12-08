/** Desktop tasks share a bounded pool; cancellation also removes queued work. */
export function createTaskScheduler(limit = 2) {
  let running = 0;
  const queue: Array<() => void> = [];
  return {
    acquire(signal: AbortSignal): Promise<() => void> {
      signal.throwIfAborted();
      return new Promise((resolve, reject) => {
        const abort = () => {
          const index = queue.indexOf(start);
          if (index >= 0) queue.splice(index, 1);
          reject(signal.reason);
        };
        const start = () => {
          signal.removeEventListener('abort', abort);
          if (signal.aborted) { reject(signal.reason); return; }
          running++;
          let released = false;
          resolve(() => {
            if (released) return;
            released = true; running--;
            while (running < limit && queue.length) queue.shift()!();
          });
        };
        signal.addEventListener('abort', abort, { once: true });
        if (running < limit) start(); else queue.push(start);
      });
    },
  };
}
