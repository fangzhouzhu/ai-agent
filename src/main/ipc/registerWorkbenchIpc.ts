import { buildInfo } from '../runtime/supportReport'
import { backupRunning } from './storageSettings'
import { app, dialog, ipcMain, shell } from "electron";
import { basename, join } from "node:path";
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
  createBackupSnapshot,
  restoreBackupSnapshot,
  type WechatBotSettings,
  type WechatBotPanelMessage,
  type SkillConfig,
} from "../storage";
import { getOpenClawGatewayState, restartOpenClawGateway } from "../openclawRuntime";
import { flushTaskWrites, hasActiveTasks } from '../taskRunner';
import { assertMainFrame, registerWorkspaceIpcHandlers } from './registerWorkspaceIpc';

type WorkbenchIpcDependencies = {
  restartApp: () => Promise<void>;
  isChatBusy: () => boolean;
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

  ipcMain.handle("diagnostics:export-backup", async () => {
    await flushTaskWrites();
    const snapshot = await createBackupSnapshot();
    const timestamp = new Date()
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "Z");
    const result = await dialog.showSaveDialog({
      title: "导出 Sage 备份",
      defaultPath: join(
        app.getPath("documents"),
        `sage-backup-${timestamp}.json`,
      ),
      filters: [{ name: "Sage Backup", extensions: ["json"] }],
    });

    if (result.canceled || !result.filePath) {
      return { ok: false, message: "已取消导出" };
    }

    await app.whenReady();
    await import("node:fs/promises").then(({ writeFile }) =>
      writeFile(result.filePath!, JSON.stringify(snapshot, null, 2), "utf-8"),
    );

    return {
      ok: true,
      message: "备份导出成功",
      filePath: result.filePath,
      fileCount: snapshot.files.length,
    };
  });

  ipcMain.handle("diagnostics:import-backup", async () => {
    const result = await dialog.showOpenDialog({
      title: "导入 Sage 备份",
      properties: ["openFile"],
      filters: [{ name: "Sage Backup", extensions: ["json"] }],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, message: "已取消导入" };
    }

    const selectedPath = result.filePaths[0];
    const raw = await import("node:fs/promises").then(({ readFile }) =>
      readFile(selectedPath, "utf-8"),
    );
    const parsed = JSON.parse(raw) as unknown;
    if (backupRunning()) return { ok: false, message: '正在备份，请稍后再导入。' };
    if (hasActiveTasks() || dependencies.isChatBusy()) {
      return { ok: false, message: '请先停止正在执行的聊天和后台任务，再导入备份。' };
    }
    await flushTaskWrites();
    const restored = await restoreBackupSnapshot(parsed);

    return {
      ok: true,
      message: "备份导入成功，重启应用后生效",
      filePath: selectedPath,
      fileCount: restored.fileCount,
      previousDataPath: restored.previousDataPath,
      requiresRestart: true,
    };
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
