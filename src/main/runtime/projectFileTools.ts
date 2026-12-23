import * as path from 'node:path';
import { z } from 'zod';
import type { CompatibleToolCall } from '../openaiCompatible';
import { defineTool } from '../tools/schemas';
import { patchSchema } from './projectPatch';

const filePath = z.string().min(1).max(1024);
const text = z.string().min(1);
const positive = z.number().int().positive();
const part = z.object({
  filePath, index: positive.max(24), total: positive.max(24),
  content: text.max(32768), repeat: positive.max(10000).optional(),
  expectedLength: positive.optional().describe('首段可指定合并后 Unicode 码点数'),
}).strict();

const operations = [
  { name: 'apply_patch', description: '关联修改优先，每个文件仅一项，整批预览与验证。', schema: z.object({ edits: patchSchema }).strict() },
  { name: 'replace_text', description: '精确替换唯一旧片段 search，stdin 为新文本。', schema: z.object({ filePath, search: text, stdin: z.string() }).strict() },
  { name: 'create_file', description: '独占新建文件，stdin 是完整正文。', schema: z.object({ filePath, stdin: text }).strict() },
  { name: 'read_text', description: '按相对路径读取，可同轮请求多个文件，行号从 1 开始。', schema: z.object({ filePath, startLine: positive.optional(), lineCount: positive.optional() }).strict() },
];

export const fileTools = [
  ...operations.map(op => defineTool(op.name, op.description, op.schema)),
  defineTool('stage_file', '分段新建长文件。每轮单独提交一段，index 从 1 开始，total 固定。content 原样拼接，repeat 只重复本段。收齐才统一申请写入。', part),
];

export function nativeFileCall(call: CompatibleToolCall): CompatibleToolCall {
  const op = operations.find(item => item.name === call.function.name);
  if (!op) return call;
  try {
    const args = op.schema.parse(JSON.parse(call.function.arguments));
    return { ...call, function: { name: 'run_project_command', arguments: JSON.stringify({ command: op.name, ...args }) } };
  } catch { return call; }
}

export type FileDraft = { filePath: string; total: number; parts: string[]; expectedLength?: number };

export function appendPart(previous: FileDraft | undefined, raw: string): FileDraft {
  const data = part.parse(JSON.parse(raw));
  if (!data.filePath.trim() || path.isAbsolute(data.filePath) || /[:\0\r\n]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(data.filePath))
    throw new Error('分段文件必须使用项目内相对路径。');
  const { filePath, total, expectedLength } = data;
  const draft = previous ?? { filePath, total, expectedLength, parts: [] };
  if (draft.filePath !== filePath || draft.total !== total || data.index !== draft.parts.length + 1 ||
      data.index > total || (expectedLength !== undefined && draft.expectedLength !== expectedLength))
    throw new Error('目标、总段数及总长度不能变化，请按顺序提交第 ' + (draft.parts.length + 1) + ' 段。');
  const count = data.repeat ?? 1;
  const existing = draft.parts.join('');
  if (Buffer.byteLength(existing) + Buffer.byteLength(data.content) * count > 512 * 1024)
    throw new Error('分段草稿超过 512 KiB 上限。');
  const content = data.content.repeat(count);
  if (/[\uD800-\uDFFF]|\0/u.test(content)) throw new Error('分段包含无效字符。');
  if (draft.expectedLength) {
    const length = Array.from(existing + content).length;
    if (length > draft.expectedLength || data.index === total && length !== draft.expectedLength)
      throw new Error('合并长度与预期不符，请修正本段。');
  }
  return { ...draft, parts: [...draft.parts, content] };
}

export function draftProgress(draft: FileDraft) {
  return draft.filePath + ' 已暂存 ' + draft.parts.length + '/' + draft.total + ' 段，尚未写入。下一段编号 ' + (draft.parts.length + 1);
}
