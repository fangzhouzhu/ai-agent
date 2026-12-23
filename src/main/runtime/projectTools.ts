import { z } from 'zod';
import { defineTool } from '../tools/schemas';
import type { CompatibleToolCall } from '../openaiCompatible';

function entry<S extends z.AnyZodObject>(name: string, description: string, match: RegExp, schema: S,
  command: (input: z.infer<S>) => string) {
  return { name, match, definition: defineTool(name, description, schema),
    resolve(raw: string) {
      try { return command(schema.parse(JSON.parse(raw))); } catch { return undefined; }
    } };
}

const registry = [
  entry('project_browser', '用户批准后复查项目场景 JSON。page 填本机 http://127.0.0.1:端口/ 或相对 HTML，steps 包含 click、fill、expect，至少一个 expect。', /浏览器|交互测试|页面测试|playwright|前端验证/i,
    z.object({ file: z.string().regex(/^[^\r\n:]+\.json$/i) }).strict(), a => 'browser_check ' + a.file),
  entry('project_symbols', '查找定义或引用，行列从 1 开始。接口变更先用 references 定位跨文件调用方。优先已配置并获批的 LSP，JS/TS 可用内置索引。', /调用|引用|定义|重构|影响|接口|符号|函数|改名|重命名|references?|definition|refactor|rename|interface|callers?/i,
    z.object({ action: z.enum(['definition', 'references']), file: z.string().regex(/^[^:\r\n]+$/),
      line: z.number().int().positive(), column: z.number().int().positive() }).strict(),
    a => 'lookup_symbol ' + a.action + ' ' + a.file + ':' + a.line + ':' + a.column),
  entry('project_git', '只读查询项目 Git 状态、差异或新增代码静态审查。', /git|变更|改动|差异|审查|提交|review|diff/i,
    z.object({ action: z.enum(['status', 'diff', 'review']) }).strict(), a => 'project_git ' + a.action),
];

export function selectProjectTools(request: string, enabled: boolean) {
  const selected = enabled ? registry.filter(tool => tool.match.test(request)) : [];
  return {
    definitions: selected.map(tool => tool.definition),
    normalize(call: CompatibleToolCall): CompatibleToolCall {
      const tool = selected.find(item => item.name === call.function.name);
      const command = tool?.resolve(call.function.arguments);
      return command ? { ...call, function: { name: 'run_project_command', arguments: JSON.stringify({ command }) } } : call;
    },
  };
}
