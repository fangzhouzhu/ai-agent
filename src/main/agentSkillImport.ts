import { parseDocument } from 'yaml';
import type { SkillConfig } from './storage';

export type AgentSkillDraft = Pick<SkillConfig, 'name' | 'description' | 'systemPrompt'>;
export const MAX_SKILL_FILE_BYTES = 64 * 1024;

export function parseAgentSkill(source: string): AgentSkillDraft {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) throw new Error('SKILL.md 必须以 YAML 元数据开头。');

  const end = /^---[ \t]*$/m.exec(text.slice(4));
  if (!end) throw new Error('SKILL.md 的 YAML 元数据缺少结束分隔线。');

  const metadata = parseDocument(text.slice(4, 4 + end.index));
  if (metadata.errors.length) throw new Error('SKILL.md 的 YAML 元数据格式无效。');
  const name = metadata.get('name');
  const description = metadata.get('description');
  const systemPrompt = text.slice(4 + end.index + end[0].length).trim();

  if (typeof name !== 'string' || name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new Error('技能名需使用小写字母、数字或短横线，最多 64 个字符。');
  }
  if (typeof description !== 'string' || !description.trim() || description.length > 1024) {
    throw new Error('技能说明不能为空，最多 1024 个字符。');
  }
  if (!systemPrompt) throw new Error('SKILL.md 缺少技能说明正文。');

  return { name, description: description.trim(), systemPrompt };
}
