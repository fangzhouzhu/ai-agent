import { getDirectTimeQuery } from '../queryRouting';
import { executeTool, type ToolExecutionOptions } from './ToolExecutor';
import { toAppError } from './errors';

export async function runDirectTimeQuery(
  message: string,
  options: ToolExecutionOptions,
  onToolCall: (name: string, args: unknown) => void,
  onToolResult: (name: string, result: string) => void,
): Promise<string | null> {
  const query = getDirectTimeQuery(message);
  if (!query) return null;

  const run = async (name: string, args: unknown, failureLabel: string) => {
    options.signal?.throwIfAborted();
    onToolCall(name, args);
    let result: string;
    try {
      ({ result } = await executeTool(name, args, options));
    } catch (error) {
      options.signal?.throwIfAborted();
      if (!query.expression) throw error;
      result = `${failureLabel}：${toAppError(error, 'tool').message}`;
    }
    options.signal?.throwIfAborted();
    onToolResult(name, result);
    return result;
  };
  const time = await run('get_current_time', { timezone: query.timezone, locale: 'zh-CN' }, '获取时间失败');
  if (!query.expression) return time;

  const calculation = await run('calculator', { expression: query.expression }, '计算失败');
  return `${time}\n\n${calculation}`;
}
