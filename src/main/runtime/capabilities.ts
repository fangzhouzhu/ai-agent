import { assertModelAvailable } from '../../shared/modelAvailability';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getModelSettings } from '../storage';
import { getProject } from './projects';
import type { CapabilityKind, CapabilityResult } from '../../shared/capabilities';

export async function checkCapability(kind: CapabilityKind, projectId?: string): Promise<CapabilityResult> {
  if (!['chat', 'document', 'project'].includes(kind)) throw new Error('未知能力检查');
  let action: 'models' | 'tools' = 'models';
  try {
    if (kind === 'project') {
      action = 'tools';
      if (!projectId) throw new Error('请先打开项目并授权目录。');
      getProject(projectId);
      const { stdout } = await promisify(execFile)('node', ['--version'], { timeout: 5000, windowsHide: true });
      const match = /^v(\d+)\.(\d+)/.exec(stdout.trim());
      if (!match || +match[1] < 22 || (+match[1] === 22 && +match[2] < 13)) throw new Error('项目脚本需要 Node.js 22.13+，请安装后重新检查。');
      return { kind, status: 'available', message: '项目读取授权与 Node.js 已就绪；文件修改仍受工具和目录权限约束。' };
    }
    const settings = getModelSettings();
    if (kind === 'chat') assertModelAvailable(settings, settings.chatProvider ?? 'ollama', settings.chatModel ?? 'qwen2.5:3b');
    if (kind === 'chat' && settings.chatProvider === 'openai-compatible') {
      if (!settings.online?.baseUrl?.trim() || !settings.online?.apiKey?.trim() || !settings.chatModel?.trim()) throw new Error('请配置在线服务地址、API Key 和默认模型。');
      const url = new URL(settings.online.baseUrl);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('在线服务地址必须使用 HTTP 或 HTTPS。');
      return { kind, status: 'available', message: '在线连接信息已配置，实际连通性以对话结果为准。无需安装 Ollama。' };
    }
    const response = await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Ollama 返回 HTTP ${response.status}`);
    const data = await response.json() as { models?: { name: string }[] };
    const names = (data.models ?? []).map(model => model.name);
    const model = kind === 'document' ? 'nomic-embed-text' : settings.chatModel || 'qwen2.5:3b';
    if (!names.some(name => name === model || name === `${model}:latest`)) throw new Error(kind === 'document' ? '文档分析需要本地嵌入模型。请运行 ollama pull nomic-embed-text 后重新检查。' : `尚未安装聊天模型 ${model}，请在模型设置中选择已安装模型。`);
    return { kind, status: 'available', message: kind === 'document' ? '本地文档嵌入模型已就绪。' : '本地聊天模型已安装，实际响应以对话结果为准。' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { kind, status: 'unavailable', action, message: /fetch failed|abort|timeout/i.test(detail) ? '无法连接本地 Ollama，请启动 Ollama 后重新检查。在线聊天不依赖此服务。' : kind === 'project' && /ENOENT/.test(detail) ? '未找到 Node.js，请安装 Node.js 22.13+，重新打开应用后再检查。' : detail };
  }
}
