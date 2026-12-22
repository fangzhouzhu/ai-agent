import { statSync } from 'node:fs';
import { assertWorkspaceAccess } from './workspaces';
import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import { parseAgentSkill, MAX_SKILL_FILE_BYTES } from '../agentSkillImport';
import { atomicWriteJsonSync, readActiveConfig } from './persistence';
import { textAt } from './changeSet';
import { getToolPermissions, isProjectOperationAllowed } from './toolPermissions';
import type { Confirm } from './gitService';
import { isRestorePending } from '../storage';

const manifest = z.object({
  name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), description: z.string(),
  version: z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/),
  tools: z.array(z.string().regex(/^mcp:[\w-]{1,32}:[\w-]{1,64}$/)).max(40),
  permissions: z.array(z.enum(['network','write','delete'])).max(3),
  systemPrompt: z.string().min(1), enabled: z.boolean(), generation: z.string().uuid(),
});
export type Plugin = z.infer<typeof manifest>;
const file = () => join(app.getPath('userData'), 'sage-project-plugins.json');
const list = () => z.array(manifest).parse(readActiveConfig(file(), []));
const version = (p: Plugin) => p.version.split('.').reduce((v, n) => v * 1000000n + BigInt(n), 0n);
export function activePlugin(name: string, generation?: string) {
  const item = list().find(p => p.name === name);
  if (!item?.enabled || (generation && generation !== item.generation)) throw new Error('插件已禁用、变更或卸载。');
  const perms = getToolPermissions();
  if (item.permissions.some(r => !(r === 'network' ? perms.allowNetwork : r === 'write' ? perms.allowWrite : perms.allowDelete)))
    throw new Error('当前智能体未授权插件权限。');
  return item;
}

export async function managePlugin(command: string, confirm: Confirm, signal: AbortSignal) {
  const [, action, input] = /^\/plugin (list|install|upgrade|enable|disable|uninstall)(?: (.+))?$/.exec(command) ?? [];
  if (!action) throw new Error('使用 /plugin list、install、upgrade、enable、disable、uninstall 或 run。');
  const original = list();
  if (action === 'list') return original.map(p => [p.name,p.version,p.enabled ? '启用' : '禁用',
    p.tools.join(', '),p.permissions.join(', ')].join(' · ')).join('\n') || '没有已安装的项目插件。';
  if (!input || !isProjectOperationAllowed('read') || isRestorePending()) throw new Error('请核对参数与项目权限。');
  let item: Plugin;
  if (action === 'install' || action === 'upgrade') {
    const path = assertWorkspaceAccess(input, 'read');
    if (statSync(path).nlink > 1) throw new Error('插件清单不能使用硬链接。');
    const source = textAt(path);
    if (!source || Buffer.byteLength(source) > MAX_SKILL_FILE_BYTES) throw new Error('插件需要不超过 64 KB 的 SKILL.md。');
    const skill = parseAgentSkill(source);
    const yaml = source.replace(/^\uFEFF/,'').replaceAll('\r\n','\n').split(/^---\s*$/m)[1];
    const doc = parseDocument(yaml);
    if (doc.errors.length) throw new Error('插件清单无效。');
    const prior = original.find(p => p.name === skill.name);
    const fields = doc.toJS({ maxAliasCount: 0 }) as Record<string,unknown>;
    item = manifest.parse({ ...skill, version: doc.get('version'), tools: fields.tools,
      permissions: fields.permissions, generation: randomUUID(), enabled: prior?.enabled ?? true });
    if (new Set(item.tools.map(t => t.split(':')[1])).size > 1 || new Set(item.tools).size !== item.tools.length)
      throw new Error('单个插件只能声明同一服务的不同工具。');
    if (item.tools.length && new Set(item.permissions).size !== 3) throw new Error('外部 MCP 工具必须声明 network、write、delete 全部风险。');
    if ((action === 'install' && prior) || (action === 'upgrade' && (!prior || version(item) <= version(prior))))
      throw new Error('安装需要新名称，升级需要更高版本。');
    const extra = item.permissions.filter(r => !prior?.permissions.includes(r));
    if (!await confirm({ toolName: 'plugin ' + action, args: { name: item.name, version: item.version },
      preview: [item.name + ' ' + item.version, '新增权限 ' + (extra.join(', ') || '无'), '全部权限 ' + item.permissions.join(', '),
        '工具 ' + item.tools.join(', '), item.description, item.systemPrompt].join('\n') })) return '已取消，原配置未变。';
  } else {
    const prior = original.find(p => p.name === input);
    if (!prior) throw new Error('插件不存在。');
    item = { ...prior, enabled: action === 'enable', generation: randomUUID() };
  }
  signal.throwIfAborted();
  if (isRestorePending() || JSON.stringify(list()) !== JSON.stringify(original)) throw new Error('插件配置已变化，请重试。');
  const next = original.filter(p => p.name !== item.name);
  if (action !== 'uninstall') next.push(item);
  atomicWriteJsonSync(file(), JSON.stringify(next));
  return item.name + ' ' + item.version + ' · ' + (action === 'uninstall' ? '已卸载' : item.enabled ? '已启用' : '已禁用');
}
