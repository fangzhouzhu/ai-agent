import type { CompatibleToolCall } from '../openaiCompatible';

const parallel = new Set(['read_file', 'read_json', 'read_csv', 'path_stat', 'file_exists', 'list_directory',
  'search_files', 'search_file_content', 'calculator', 'unit_convert']);

// A write, approval-sensitive tool, or repeated read is a barrier. Drain in-flight calls before leaving.
export async function orderedTools<T>(calls: CompatibleToolCall[], signal: AbortSignal | undefined,
  invoke: (call: CompatibleToolCall, buffered: boolean) => Promise<T>, publish: (call: CompatibleToolCall, value: T, buffered: boolean) => void,
  stopped: () => boolean) {
  for (let i = 0; i < calls.length && !stopped();) {
    signal?.throwIfAborted();
    const group = [calls[i++]];
    if (parallel.has(group[0].function.name)) {
      while (i < calls.length && group.length < 4 && parallel.has(calls[i].function.name)) {
        if (group.some(call => call.function.arguments === calls[i].function.arguments)) break;
        group.push(calls[i++]);
      }
    }
    const results = await Promise.allSettled(group.map(async call => {
      signal?.throwIfAborted();
      return invoke(call, group.length > 1);
    }));
    signal?.throwIfAborted();
    results.forEach((result, index) => {
      if (result.status === 'rejected') throw result.reason;
      publish(group[index], result.value, group.length > 1);
    });
  }
}
