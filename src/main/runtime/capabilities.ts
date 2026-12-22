import { ollamaBase } from './modelGateway';
import { assertModelAvailable } from '../../shared/modelAvailability';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getModelSettings } from '../storage';
import { getProject } from './projects';
import { projectExecution } from './workspaces';
import { projectShell } from './projectCommandRunner';
import type { CapabilityKind, CapabilityResult } from '../../shared/capabilities';

export async function checkCapability(kind: CapabilityKind, projectId?: string): Promise<CapabilityResult> {
  if (!['chat', 'document', 'project'].includes(kind)) throw new Error('未知能力检查');
  let action: 'models' | 'tools' = 'models';
  try {
    if (kind === 'project') {
      action = 'tools';
      if (!projectId) throw new Error('请先打开项目并授权目录。');
      const mode = projectExecution(getProject(projectId).root);
      if (mode !== 'host') return { kind, status: 'available', message: mode === 'isolated'
        ? '项目目录已就绪。仅允许隔离的 Node 命令，执行时检查运行环境。' : '项目目录已就绪，未授权终端。' };
      const { executable, args } = projectShell('exit 0');
      await promisify(execFile)(executable, args, { timeout: 5000, windowsHide: true });
      return { kind, status: 'available', message: '项目目录与系统终端已就绪。' };
    }
    if (kind === 'document') return { kind, status: 'available', message: '支持本地文档解析和关键词检索。' };
    const settings = getModelSettings();
    if (kind === 'chat') assertModelAvailable(settings, settings.chatProvider ?? 'ollama', settings.chatModel ?? 'qwen2.5:3b');
    if (kind === 'chat' && settings.chatProvider === 'openai-compatible') {
      if (!settings.online?.baseUrl?.trim() || !settings.online?.apiKey?.trim() || !settings.chatModel?.trim()) throw new Error('请配置在线服务地址、API Key 和默认模型。');
      const url = new URL(settings.online.baseUrl);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('在线服务地址必须使用 HTTP 或 HTTPS。');
      return { kind, status: 'available', message: '在线连接信息已配置，实际连通性以对话结果为准。无需安装 Ollama。' };
    }
    const response = await fetch(ollamaBase + '/api/tags', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Ollama 返回 HTTP ${response.status}`);
    const data = await response.json() as { models?: { name: string }[] };
    const names = (data.models ?? []).map(model => model.name);
    const model = settings.chatModel || 'qwen2.5:3b';
    if (!names.some(name => name === model || name === `${model}:latest`)) throw new Error(`尚未安装聊天模型 ${model}，请在模型设置中选择已安装模型。`);
    return { kind, status: 'available', message: '本地聊天模型已安装，实际响应以对话结果为准。' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (kind === 'project') return { kind, status: 'unavailable', action, message: /ENOENT/.test(detail) ? '未找到系统终端，请检查系统配置。' : detail };
    return { kind, status: 'unavailable', action, message: /fetch failed|abort|timeout/i.test(detail) ? '无法连接本地 Ollama，请启动 Ollama 后重新检查。在线聊天不依赖此服务。' : detail };
  }
}
