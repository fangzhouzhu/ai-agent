import { registerPresentationIpc } from './presentationIpc';
import { searchInWorker } from '../runtime/maintenanceClient'
import type { MessagePatch } from '../../shared/messagePatch'
import { assertModelAvailable, enabledProfileModels } from '../../shared/modelAvailability';
import type { ModelMetadataRequest } from '../../shared/modelMetadata';
import { loadOnlineModelMetadata, readOllamaMetadata } from '../modelMetadata';
import { ipcMain, shell, dialog, app, clipboard, nativeImage } from "electron";
import { searchConversations } from '../conversationSearch';
import { checkCapability } from '../runtime/capabilities';
import type { CapabilityKind } from '../../shared/capabilities';
import {
  fetchOllamaModels,
  fetchOllamaModelDetails,
  applyModelSettings,
  getModelSettingsSnapshot,
  getChatModel,
  getAgentModel,
  getRagModel,
} from "../agent";
import { testOpenAICompatibleApi } from "../openaiCompatible";
import {
  getConversationMeta,
  listConversations,
  loadConversationAsync,
  loadConversationPage,
  saveConversation,
  deleteConversation,
  updateConversationMeta,
  getActiveId,
  setActiveId,
  saveModelSettings,
  type ConvMeta,
  type StoredMessage,
  type ModelSettings,
  listAgentProfiles,
  saveAgentProfile,
  deleteAgentProfile,
  type AgentProfile,
  type OnlineProviderSettings,
} from "../storage";
import {
  createAndRunTask,
  listTasks,
  getTask,
  cancelTask,
  pauseTask,
  resumeTask,
  deleteTask,
  editTask,
  rerunTask,
  submitTaskInput,
  retryTaskSave,
} from "../taskRunner";

let modelSaveQueue: Promise<unknown> = Promise.resolve();

function persistModelConfig(patch: ModelSettings): Promise<ModelSettings> {
  const operation = modelSaveQueue.catch(() => undefined).then(async () => {
    const current = getModelSettingsSnapshot();
    const next = { ...current, ...patch, online: { ...current.online, ...patch.online } };
    if (next.localEnabled !== undefined && typeof next.localEnabled !== 'boolean') throw new Error('本地模型启用状态无效。');
    if (next.onlineProfiles !== undefined && (!Array.isArray(next.onlineProfiles) || next.onlineProfiles.some(p => !p || typeof p.id !== 'string' || (p.enabled !== undefined && typeof p.enabled !== 'boolean') || (p.disabledModels !== undefined && (!Array.isArray(p.disabledModels) || p.disabledModels.some(m => typeof m !== 'string')))))) throw new Error('API 配置启用状态无效。');
    if (next.localDisabledModels !== undefined && (!Array.isArray(next.localDisabledModels) || next.localDisabledModels.some(m => typeof m !== 'string'))) throw new Error('本地模型状态无效。');
    for (const route of ['chat', 'agent', 'rag'] as const) {
      const model = next[`${route}Model`];
      if (model) assertModelAvailable(next, next[`${route}Provider`] ?? 'ollama', model);
    }
    await saveModelSettings(next);
    applyModelSettings(next);
    return getModelSettingsSnapshot();
  });
  modelSaveQueue = operation;
  return operation;
}

export function registerAppIpcHandlers(): void {
  registerPresentationIpc();
  ipcMain.handle('settings:chatgpt-sign-in', async (_event, ref?: string) => {
    if(ref !== undefined && (typeof ref !== 'string' || !/^siwc:[0-9a-f-]{36}$/.test(ref))) throw new Error('无效的 ChatGPT 连接。');
    return (await import('../runtime/chatgptPlanAuth')).signInChatGPT(ref);
  });
  ipcMain.handle('settings:chatgpt-sign-out', async (_event, ref: string) => {
    if(typeof ref !== 'string' || !/^siwc:[0-9a-f-]{36}$/.test(ref)) throw new Error('无效的 ChatGPT 连接。');
    return (await import('../runtime/chatgptPlanAuth')).signOutChatGPT(ref);
  });
  ipcMain.handle('capabilities:check', (_event, kind: CapabilityKind, projectId?: string) => checkCapability(kind, projectId));
  const searchVersions = new WeakMap<Electron.WebContents, number>();
  ipcMain.handle('storage:search', (event, query: string) => {
    const version = (searchVersions.get(event.sender) ?? 0) + 1;
    searchVersions.set(event.sender, version);
    return searchConversations(query, () => event.sender.isDestroyed() || searchVersions.get(event.sender) !== version, searchInWorker);
  });
  ipcMain.handle("models:list", async () => {
    return fetchOllamaModels();
  });

  ipcMain.handle('models:details', async (_event, request: ModelMetadataRequest) => {
    const model = request?.model;
    const profileId = request?.profileId;
    if (typeof model !== 'string' || !model.trim() || model.length > 512 ||
        (profileId !== undefined && (typeof profileId !== 'string' || !profileId))) return undefined;
    const config = getModelSettingsSnapshot();
    if (profileId === undefined) {
      if (config.localEnabled === false || config.localDisabledModels?.includes(model)) return undefined;
      return readOllamaMetadata(await fetchOllamaModelDetails(model));
    }

    const profile = config.onlineProfiles?.find(item => item.id === profileId);
    if (!profile || !enabledProfileModels(profile).includes(model)) return undefined;
    return loadOnlineModelMetadata(profile, model);
  });

  ipcMain.handle("settings:get-model-config", async () => {
    return getModelSettingsSnapshot();
  });

  ipcMain.handle(
    "settings:save-model-config",
    async (_event, settings: ModelSettings) => {
      return persistModelConfig(settings);
    },
  );

  ipcMain.handle(
    "settings:test-online",
    async (
      _event,
      payload: { online: OnlineProviderSettings; model?: string },
    ) => {
      return testOpenAICompatibleApi({
        settings: payload.online,
        model: payload.model,
      });
    },
  );

  ipcMain.handle("agents:list", () => {
    return listAgentProfiles();
  });

  ipcMain.handle("agents:save", (_event, agent: AgentProfile) => {
    const tools = agent?.tools;
    if (!tools || !Array.isArray(tools.enabledToolNames) ||
      tools.enabledToolNames.some(name => typeof name !== 'string') ||
      [tools.allowNetwork, tools.allowWrite, tools.allowDelete, tools.requireConfirmationForRisky].some(value => typeof value !== 'boolean')) {
      throw new Error('智能体工具权限格式无效，请重新打开编辑器。');
    }
    return saveAgentProfile(agent);
  });

  ipcMain.handle("agents:delete", (_event, id: string) => {
    return deleteAgentProfile(id);
  });

  ipcMain.handle("models:set", async (_event, modelName: string) => {
    const saved = await persistModelConfig({ chatModel: modelName });
    return saved.chatModel;
  });

  ipcMain.handle("models:set-chat", async (_event, modelName: string) => {
    const saved = await persistModelConfig({ chatModel: modelName });
    return saved.chatModel;
  });

  ipcMain.handle("models:get", async () => {
    return getChatModel();
  });

  ipcMain.handle("models:get-chat", async () => {
    return getChatModel();
  });

  ipcMain.handle("models:set-agent", async (_event, modelName: string) => {
    const saved = await persistModelConfig({ agentModel: modelName });
    return saved.agentModel;
  });

  ipcMain.handle("models:get-agent", async () => {
    return getAgentModel();
  });

  ipcMain.handle("models:set-rag", async (_event, modelName: string) => {
    const saved = await persistModelConfig({ ragModel: modelName });
    return saved.ragModel;
  });

  ipcMain.handle("models:get-rag", async () => {
    return getRagModel();
  });

  ipcMain.handle("storage:list", () => {
    return listConversations();
  });

  ipcMain.handle("storage:page", (_event, id: string, before?: string, target?: string) => loadConversationPage(id, before, target));

  ipcMain.handle("storage:load", (_event, id: string) => {
    return loadConversationAsync(id);
  });

  ipcMain.handle(
    "storage:save",
    async (_event, meta: ConvMeta, messages: StoredMessage[], historyBefore?: string, patch?: MessagePatch) => {
      await saveConversation(meta, messages, historyBefore, patch);
    },
  );

  ipcMain.handle("storage:update-meta", async (_event, meta: ConvMeta) => {
    await updateConversationMeta(meta);
  });

  ipcMain.handle("storage:delete", async (_event, id: string) => {
    await deleteConversation(id);
  });

  ipcMain.handle("storage:get-active", () => {
    return getActiveId();
  });

  ipcMain.handle("storage:set-active", async (_event, id: string | null) => {
    await setActiveId(id);
  });

  ipcMain.handle("task:create", (_event, prompt: string, agentProfileId?: string | null, source?: "chat", conversationId?: string, modelSelection?: import("../../shared/conversationModel").ConversationModel) => {
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 100_000) throw new Error('任务描述不能为空且不能超过 100000 字符。');
    if (agentProfileId != null && typeof agentProfileId !== 'string') throw new Error('智能体 ID 无效。');
    return createAndRunTask(prompt, agentProfileId, undefined, source === 'chat' ? 'regular' : 'task',
      source === 'chat' ? (conversationId ? getConversationMeta(conversationId)?.modelSelection : undefined) : modelSelection);
  });

  ipcMain.handle("task:list", () => {
    return listTasks();
  });

  ipcMain.handle('task:retry-save', () => retryTaskSave());

  ipcMain.handle("task:get", (_event, id: string) => {
    return getTask(id) ?? null;
  });

  ipcMain.handle("task:cancel", (_event, id: string) => {
    return cancelTask(id);
  });

  ipcMain.handle("task:pause", (_event, id: string) => {
    return pauseTask(id);
  });

  ipcMain.handle("task:resume", (_event, id: string) => {
    return resumeTask(id);
  });

  ipcMain.handle("task:submit-input", (_event, id: string, input: string) => submitTaskInput(id, input));

  ipcMain.handle("task:edit", (_event, id: string, prompt: string, run: boolean, selection?: import("../../shared/conversationModel").ConversationModel | null) => editTask(id, prompt, run, selection));

  ipcMain.handle("task:rerun", (_event, id: string) => {
    return rerunTask(id);
  });

  ipcMain.handle("task:delete", (_event, id: string) => {
    return deleteTask(id);
  });

  ipcMain.handle("shell:openPath", async (_event, filePath: string) => {
    const error = await shell.openPath(filePath);
    return error || null;
  });

  ipcMain.handle("shell:revealInFolder", async (_event, filePath: string) => {
    try {
      shell.showItemInFolder(filePath);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });

  ipcMain.handle("shell:saveImage", async (_event, payload: { dataUrl: string; suggestedName?: string }) => {
    const { dataUrl, suggestedName = "image.png" } = payload ?? {};
    if (!dataUrl || !dataUrl.startsWith("data:image/")) {
      return { ok: false, reason: "无效的图片数据" };
    }
    const match = /^data:image\/(\w+);base64,(.+)$/.exec(dataUrl);
    if (!match) return { ok: false, reason: "无法解析图片数据" };
    const ext = match[1];
    const buffer = Buffer.from(match[2], "base64");
    const defaultName = suggestedName.replace(/\.[^.]+$/, "") + "." + ext;
    const result = await dialog.showSaveDialog({
      title: "保存图片",
      defaultPath: app.getPath("downloads") + "/" + defaultName,
      filters: [{ name: "图片", extensions: [ext] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    await import("node:fs/promises").then(({ writeFile }) =>
      writeFile(result.filePath!, buffer),
    );
    return { ok: true, filePath: result.filePath };
  });

  ipcMain.handle("clipboard:writeImage", (_event, dataUrl: string) => {
    try {
      if (!dataUrl || !dataUrl.startsWith("data:image/")) {
        return { ok: false, reason: "无效的图片数据" };
      }
      const image = nativeImage.createFromDataURL(dataUrl);
      if (image.isEmpty()) return { ok: false, reason: "图片解析失败" };
      clipboard.writeImage(image);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle(
    "ui:perform-input-edit-action",
    (event, action: "copy" | "cut" | "paste") => {
      const webContents = event.sender;
      if (action === "copy") {
        webContents.copy();
        return;
      }
      if (action === "cut") {
        webContents.cut();
        return;
      }
      webContents.paste();
    },
  );
}
