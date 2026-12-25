import { buildInfo } from '../runtime/supportReport'
import { app, dialog, ipcMain, shell } from "electron";
import { basename } from "node:path";
import { open } from "node:fs/promises";
import { MAX_SKILL_FILE_BYTES, parseAgentSkill } from "../agentSkillImport";
import { generateSkillDraft } from "../skillCreator";
import {
  getCurrentLogFilePath,
  getLogDirectory,
} from "../runtime/logger";
import { listTraces, getTrace } from "../runtime/trace";
import {
  getManagedSkills,
  saveSkills,
  getWechatBotSettings,
  saveWechatBotSettings,
  getKbUiState,
  saveKbUiState,
  type WechatBotSettings,
  type WechatBotPanelMessage,
  type SkillConfig,
} from "../storage";
import { getOpenClawGatewayState, restartOpenClawGateway } from "../openclawRuntime";
import { assertMainFrame, registerWorkspaceIpcHandlers } from './registerWorkspaceIpc';

type WorkbenchIpcDependencies = {
  restartApp: () => Promise<void>;
  checkWechatBotBinding: () => Promise<unknown>;
  refreshWechatBotQr: () => Promise<unknown>;
  unbindWechatBot: () => Promise<unknown>;
  wechatBotMessages: WechatBotPanelMessage[];
};

export function registerWorkbenchIpcHandlers(
  dependencies: WorkbenchIpcDependencies,
): void {
  registerWorkspaceIpcHandlers();
  ipcMain.handle("settings:get-wechat-bot", async () => {
    return getWechatBotSettings();
  });

  ipcMain.handle(
    "settings:save-wechat-bot",
    async (_event, settings: WechatBotSettings) => {
      const normalized: WechatBotSettings = {
        enabled: Boolean(settings.enabled),
        token: settings.token?.trim() ?? "",
        chatModel: settings.chatModel?.trim() ?? "",
        chatProvider: settings.chatProvider,
        qrcode: settings.qrcode?.trim() ?? "",
        qrContent: settings.qrContent?.trim() ?? "",
        botId: settings.botId?.trim() ?? "",
        userId: settings.userId?.trim() ?? "",
        nickname: settings.nickname?.trim() ?? "",
        status: settings.status ?? "idle",
      };
      await saveWechatBotSettings(normalized);
      return getWechatBotSettings();
    },
  );

  ipcMain.handle("settings:refresh-wechat-bot-qr", async () => {
    return dependencies.refreshWechatBotQr();
  });

  ipcMain.handle("settings:get-wechat-bot-status", async () => {
    return dependencies.checkWechatBotBinding();
  });

  ipcMain.handle("settings:get-openclaw-gateway-state", async () => {
    return getOpenClawGatewayState();
  });

  ipcMain.handle("settings:restart-openclaw-gateway", async () => {
    await restartOpenClawGateway();
    return getOpenClawGatewayState();
  });

  ipcMain.handle("settings:unbind-wechat-bot", async () => {
    return dependencies.unbindWechatBot();
  });

  ipcMain.handle("wechat-bot:list-messages", async () => {
    return dependencies.wechatBotMessages;
  });

  ipcMain.handle("skills:generate-draft", (event, request: unknown) => {
    assertMainFrame(event);
    return generateSkillDraft(request);
  });

  ipcMain.handle("skills:import-agent-skill", async event => {
    assertMainFrame(event);
    const selection = await dialog.showOpenDialog({
      title: "导入 SKILL.md",
      properties: ["openFile"],
      filters: [{ name: "Agent Skills", extensions: ["md"] }],
    });
    if (selection.canceled || !selection.filePaths[0]) return null;
    const file = selection.filePaths[0];
    if (basename(file).toLowerCase() !== "skill.md") throw new Error("请选择技能目录中的 SKILL.md。");

    const handle = await open(file, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_SKILL_FILE_BYTES) throw new Error("SKILL.md 必须是 64 KiB 以内的文件。");
      return parseAgentSkill(await handle.readFile("utf8"));
    } finally {
      await handle.close();
    }
  });

  ipcMain.handle("skills:list", async () => {
    return getManagedSkills();
  });

  ipcMain.handle("skills:save", async (_event, skills: SkillConfig[]) => {
    await saveSkills(skills);
    return getManagedSkills();
  });

  ipcMain.handle("diagnostics:list-traces", () => listTraces());

  ipcMain.handle("diagnostics:get-trace", (_event, traceId: string) =>
    getTrace(traceId),
  );

  ipcMain.handle("diagnostics:get-log-info", () => ({
    build: buildInfo(app.getVersion()),
    directory: getLogDirectory(),
    currentFile: getCurrentLogFilePath(),
  }));

  ipcMain.handle("diagnostics:open-log-directory", async () => {
    const result = await shell.openPath(getLogDirectory());
    return { ok: result.length === 0, message: result };
  });

  ipcMain.handle("diagnostics:relaunch-app", () => dependencies.restartApp());

  ipcMain.handle("kb:get-ui-state", async () => {
    return getKbUiState();
  });

  ipcMain.handle(
    "kb:save-ui-state",
    async (_event, selectedIds: string[], ragOnly: boolean, minScore: number) => {
      await saveKbUiState(selectedIds, ragOnly, minScore);
    },
  );
}
