import type { CodeChange } from '../shared/codeChanges';
import type { EvidenceSnapshot } from '../shared/evidence';
import { FRONTEND_DESIGN_SKILL_ID } from '../shared/builtinSkills';
import { parseAgentSkill } from './agentSkillImport';
import { app } from "electron";
import { dirname, join, resolve, relative, isAbsolute } from "path";
import { randomUUID } from "node:crypto";
import { atomicWriteJson, readJsonWithBackup } from "./runtime/persistence";
import * as fs from "fs";
import { protectSettings, unlockSettings } from './runtime/credentials';

export function getDataDir(): string {
  const dir = join(app.getPath("userData"), "ai-agent");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getConvDir(): string {
  const dir = join(getDataDir(), "conversations");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getImagesDir(conversationId?: string): string {
  const base = join(getDataDir(), "images");
  if (conversationId) {
    const dir = join(base, conversationId);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  if (!fs.existsSync(base)) fs.mkdirSync(base, { recursive: true });
  return base;
}

import { writeFile, readFile } from "node:fs/promises";

export async function persistAttachmentToDisk(
  attachment: { id: string; name: string; mimeType: string; dataUrl: string; filePath?: string },
  conversationId: string,
): Promise<{ filePath: string; dataUrl?: string }> {
  if (attachment.filePath && fs.existsSync(attachment.filePath)) {
    return { filePath: attachment.filePath };
  }
  if (!attachment.dataUrl?.startsWith("data:image/")) {
    return { filePath: attachment.filePath ?? "", dataUrl: attachment.dataUrl };
  }
  const match = /^data:image\/(\w+);base64,(.+)$/.exec(attachment.dataUrl);
  if (!match) return { filePath: attachment.filePath ?? "", dataUrl: attachment.dataUrl };
  const ext = match[1];
  const buffer = Buffer.from(match[2], "base64");
  const dir = getImagesDir(conversationId);
  const safeName = attachment.id.replace(/[^a-zA-Z0-9_-]/g, "_") + "." + ext;
  const filePath = join(dir, safeName);
  await writeFile(filePath, buffer);
  return { filePath, dataUrl: attachment.dataUrl };
}

export async function resolveAttachmentDataUrl(
  attachment: { dataUrl?: string; filePath?: string },
): Promise<string> {
  if (attachment.dataUrl?.startsWith("data:image/")) return attachment.dataUrl;
  if (attachment.filePath && fs.existsSync(attachment.filePath)) {
    const buffer = await readFile(attachment.filePath);
    const ext = attachment.filePath.split(".").pop()?.toLowerCase() ?? "png";
    const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg"
      : ext === "gif" ? "image/gif"
      : ext === "webp" ? "image/webp"
      : "image/" + ext;
    return "data:" + mime + ";base64," + buffer.toString("base64");
  }
  return attachment.dataUrl ?? "";
}

const INDEX_FILE = () => join(getDataDir(), "index.json");
const ACTIVE_FILE = () => join(getDataDir(), "active.json");
const SETTINGS_FILE = () => join(getDataDir(), "settings.json");
const AGENTS_FILE = () => join(getDataDir(), "agents.json");
const WECHAT_BOT_MESSAGES_FILE = () => join(getDataDir(), "wechat-bot-messages.json");
const GENERAL_AGENT_ID = "general-assistant";
const pendingFileOps = new Map<string, Promise<void>>();
const pendingJsonCache = new Map<string, string>();
let settingsQueue: Promise<void> = Promise.resolve();
const pendingSettings = new Set<Promise<void>>();
const failedWrites = new Map<string, unknown>();
let credentialProtectionError: unknown = null;

export interface BackupFileEntry {
  relativePath: string;
  dataBase64: string;
}

export interface BackupSnapshot {
  version: 1;
  appName: "centibot";
  createdAt: number;
  files: BackupFileEntry[];
}

export interface ConvMeta {
  id: string;
  title: string;
  agentProfileId: string | null;
  projectId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface StoredMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  attachments?: Array<{
    id: string;
    name: string;
    mimeType: string;
    dataUrl: string;
    size: number;
    width?: number;
    height?: number;
    source: "paste" | "screenshot" | "generated";
    filePath?: string;
  }>;
  documentAttachments?: Array<{
    id: string;
    name: string;
    path: string;
    chunks: number;
    uploadedAt: number;
  }>;
  toolCalls?: { toolName: string; input: unknown }[];
  toolResults?: { toolName: string; result: string }[];
  fileChanges?: CodeChange[];
  modelInfo?: { model: string; scene: string; skill?: string; evidence?: EvidenceSnapshot };
  ragContextId?: string;
  durationMs?: number;
  isError?: boolean;
  isStopped?: boolean;
  bookmarked?: boolean;
}

export type ModelProvider = "ollama" | "openai-compatible";
export type SkillPreferredScene = "auto" | "chat" | "agent" | "rag";
export type AgentMode = "general" | "domain" | "workflow";

export interface SkillAttachment {
  id: string;
  name: string;
  path: string;
  size: number;
  uploadedAt: number;
}

export interface SkillConfig {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  systemPrompt: string;
  attachments?: SkillAttachment[];
  enabled: boolean;
  preferredScene: SkillPreferredScene;
  priority: number;
  createdAt: number;
  updatedAt: number;
}

export interface OnlineProviderSettings {
  name?: string;
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
}

export interface OnlineProviderProfile extends Required<OnlineProviderSettings> {
  enabled?: boolean;
  disabledModels?: string[];
  models?: string[];
  id: string;
  chatModel?: string;
  agentModel?: string;
  ragModel?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AgentProfile {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  avatar?: string;
  mode: AgentMode;
  knowledge: {
    defaultKbIds: string[];
    ragOnly: boolean;
    minScore: number;
    topK: number;
    fallbackToChat: boolean;
    citationRequired: boolean;
  };
  tools: {
    enabledToolNames: string[];
    allowNetwork: boolean;
    allowWrite: boolean;
    allowDelete: boolean;
    requireConfirmationForRisky: boolean;
  };
  models: {
    forceAgent: boolean;
  };
  memory: {
    enableConversationSummary: boolean;
    enableUserPreferenceMemory: boolean;
  };
  skills: string[];
  isDefault?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface WechatBotSettings {
  enabled?: boolean;
  qrcode?: string;
  qrContent?: string;
  token?: string;
  chatModel?: string;
  chatProvider?: ModelProvider;
  botId?: string;
  userId?: string;
  nickname?: string;
  status?: "idle" | "waiting_scan" | "bound" | "error" | "unbound";
  lastError?: string;
  boundAt?: number;
  updatedAt?: number;
}

export interface WechatBotPanelMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  status: "received" | "sent" | "error";
  source?: "wechat" | "panel" | "system";
  toolCalls?: { toolName: string; input: unknown }[];
  toolResults?: { toolName: string; result: string }[];
  modelInfo?: { model: string; scene: string; skill?: string };
  durationMs?: number;
  isStreaming?: boolean;
  createdAt: number;
}

export interface ModelSettings {
  chatModel?: string;
  agentModel?: string;
  ragModel?: string;
  chatProvider?: ModelProvider;
  agentProvider?: ModelProvider;
  ragProvider?: ModelProvider;
  online?: OnlineProviderSettings;
  onlineProfiles?: OnlineProviderProfile[];
  activeOnlineProfileId?: string | null;
  localEnabled?: boolean;
  localDisabledModels?: string[];
  skills?: SkillConfig[];
  wechatBot?: WechatBotSettings;
  kbSelectedIds?: string[];
  kbRagOnly?: boolean;
  kbMinScore?: number;
}

function createAgentDefaults() {
  return {
    avatar: undefined as string | undefined,
    mode: "domain" as AgentMode,
    knowledge: {
      defaultKbIds: [] as string[],
      ragOnly: false,
      minScore: 0.6,
      topK: 6,
      fallbackToChat: true,
      citationRequired: false,
    },
    tools: {
      enabledToolNames: [] as string[],
      allowNetwork: false,
      allowWrite: false,
      allowDelete: false,
      requireConfirmationForRisky: true,
    },
    models: {
      forceAgent: true,
    },
    memory: {
      enableConversationSummary: false,
      enableUserPreferenceMemory: false,
    },
    skills: [] as string[],
    isDefault: false,
  };
}

function createGeneralAgentProfile(existing?: Partial<AgentProfile>): AgentProfile {
  const now = Date.now();
  return {
    id: GENERAL_AGENT_ID,
    name: "通用",
    description: "默认通用智能体，用于日常对话、问答与轻量任务。",
    systemPrompt: "",
    ...createAgentDefaults(),
    mode: "general",
    tools: {
      enabledToolNames: [], allowNetwork: true, allowWrite: true, allowDelete: true,
      requireConfirmationForRisky: true,
    },
    models: {
      forceAgent: false,
    },
    isDefault: true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: existing?.updatedAt ?? now,
  };
}

let storageMaintenance = false;
let restorePending = false;
export function isRestorePending(): boolean { return restorePending; }

function readJSON<T>(filePath: string, fallback: T): T {
  const pending = pendingJsonCache.get(filePath);
  if (pending !== undefined) return JSON.parse(pending) as T;
  return readJsonWithBackup(filePath, fallback);
}

export async function flushStorageWrites(): Promise<void> {
  while (pendingFileOps.size || pendingSettings.size) await Promise.all([...pendingFileOps.values(), ...pendingSettings]);
  if (failedWrites.size) throw new Error('存在尚未保存的数据，请重试保存后再退出。');
  if (credentialProtectionError) throw new Error('连接凭据尚未安全保存，请重试保存设置。');
}

function enqueueFileOperation(filePath: string, operation: () => Promise<void>): Promise<void> {
  const previous = pendingFileOps.get(filePath) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(operation)
    .finally(() => {
      if (pendingFileOps.get(filePath) === next) {
        pendingFileOps.delete(filePath);
      }
    });

  pendingFileOps.set(filePath, next);
  return next;
}

function writeJSON(filePath: string, data: unknown, admittedBeforeMaintenance = false): Promise<void> {
  if (storageMaintenance && !admittedBeforeMaintenance) return Promise.reject(new Error('数据恢复期间不可写入，请稍后重试。'));
  const serialized = JSON.stringify(data, null, 2);
  pendingJsonCache.set(filePath, serialized);
  return enqueueFileOperation(filePath, async () => {
    try {
      await atomicWriteJson(filePath, serialized, filePath === SETTINGS_FILE() ? protectSettings : undefined);
      failedWrites.delete(filePath);
    } catch (error) {
      failedWrites.set(filePath, error);
      throw error;
    } finally {
      if (pendingJsonCache.get(filePath) === serialized) pendingJsonCache.delete(filePath);
    }
  });
}

function deleteFile(filePath: string): Promise<void> {
  if (storageMaintenance) return Promise.reject(new Error('数据恢复期间不可写入，请稍后重试。'));
  pendingJsonCache.delete(filePath);
  return enqueueFileOperation(filePath, async () => {
    await fs.promises.rm(filePath, { force: true });
    await fs.promises.rm(`${filePath}.bak`, { force: true });
    failedWrites.delete(filePath);
  });
}

function walkFilesRecursively(rootDir: string, currentDir: string): BackupFileEntry[] {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  const files: BackupFileEntry[] = [];

  for (const entry of entries) {
    const absolutePath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFilesRecursively(rootDir, absolutePath));
      continue;
    }

    if (!entry.isFile()) continue;

    // Previous settings revisions also contain credentials. Never export them.
    if (entry.name === 'settings.json.bak') continue;

    const relativePath = absolutePath
      .slice(rootDir.length)
      .replace(/^[\\/]+/, "")
      .replace(/\\/g, "/");
    let bytes = fs.readFileSync(absolutePath);
    if (entry.name === 'settings.json') {
      const settings = JSON.parse(bytes.toString('utf8'));
      const redact = (value: any): void => {
        if (!value || typeof value !== 'object') return;
        for (const key of Object.keys(value)) {
          if (/^(apiKey|token|qrcode|qrContent)$/i.test(key)) delete value[key];
          else redact(value[key]);
        }
      };
      redact(settings);
      // Binding state is invalid without its token after a restore.
      if (settings.wechatBot) settings.wechatBot = { enabled: false, status: 'unbound' };
      bytes = Buffer.from(JSON.stringify(settings, null, 2));
    }
    const dataBase64 = bytes.toString("base64");
    files.push({ relativePath, dataBase64 });
  }

  return files;
}

export async function createBackupSnapshot(): Promise<BackupSnapshot> {
  await flushStorageWrites();
  const dataDir = getDataDir();
  const files = walkFilesRecursively(dataDir, dataDir).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );

  return {
    version: 1,
    appName: "centibot",
    createdAt: Date.now(),
    files,
  };
}

function isBackupSnapshot(value: unknown): value is BackupSnapshot {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<BackupSnapshot>;
  return (
    record.version === 1 &&
    record.appName === "centibot" &&
    Array.isArray(record.files) &&
    record.files.every(
      (file) =>
        file &&
        typeof file.relativePath === "string" &&
        typeof file.dataBase64 === "string",
    )
  );
}

export async function restoreBackupSnapshot(snapshot: unknown): Promise<{ fileCount: number; previousDataPath: string }> {
  if (!isBackupSnapshot(snapshot)) throw new Error('备份文件格式无效或版本不受支持');
  if (storageMaintenance) throw new Error('已有数据恢复正在进行。');
  storageMaintenance = true;
  let staging = '';
  try {
    await flushStorageWrites();
    const dataDir = resolve(getDataDir());
    staging = fs.mkdtempSync(join(dirname(dataDir), 'ai-agent-restore-'));
    const previousDataPath = `${dataDir}.previous-${randomUUID()}`;
    const paths = new Set<string>();
    // Fully validate and materialize the backup before moving the current data.
    for (const file of snapshot.files) {
      const normalized = file.relativePath.replace(/\\/g, '/');
      const segments = normalized.split('/');
      if (isAbsolute(normalized) || segments.some(p => !p || p === '.' || p === '..' || /[:\x00-\x1f<>"|?*]/.test(p) || /[. ]$/.test(p))) {
        throw new Error(`备份包含无效路径：${file.relativePath}`);
      }
      const target = resolve(staging, ...segments);
      const inside = relative(staging, target);
      const key = process.platform === 'win32' ? inside.toLowerCase() : inside;
      if (!inside || inside.startsWith('..') || isAbsolute(inside) || paths.has(key)) throw new Error('备份包含越界或重复路径');
      paths.add(key);
      if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.dataBase64)) throw new Error('备份包含无效文件编码');
      const bytes = Buffer.from(file.dataBase64, 'base64');
      if (target.endsWith('.json')) JSON.parse(bytes.toString('utf8'));
      fs.mkdirSync(dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
    }
    // These absolute sibling paths are fixed above; no backup entry can select them.
    fs.renameSync(dataDir, previousDataPath);
    try {
      fs.renameSync(staging, dataDir);
    } catch (error) {
      fs.renameSync(previousDataPath, dataDir);
      throw error;
    }
    staging = '';
    pendingJsonCache.clear();
    restorePending = true;
    return { fileCount: snapshot.files.length, previousDataPath };
  } finally {
    // staging is only an absolute mkdtemp directory created by this operation.
    if (staging) fs.rmSync(staging, { recursive: true, force: true });
    storageMaintenance = restorePending;
  }
}

export function listConversations(): ConvMeta[] {
  return readJSON<Array<Partial<ConvMeta> & Pick<ConvMeta, "id" | "title" | "createdAt" | "updatedAt">>>(INDEX_FILE(), [])
    .map((meta) => ({
      id: meta.id,
      title: meta.title,
      projectId: typeof meta.projectId === 'string' ? meta.projectId : null,
      agentProfileId:
        meta.agentProfileId && meta.agentProfileId !== GENERAL_AGENT_ID
          ? meta.agentProfileId
          : null,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getConversationMeta(id: string): ConvMeta | null {
  return listConversations().find((meta) => meta.id === id) ?? null;
}

function saveIndex(metas: ConvMeta[]): Promise<void> {
  return writeJSON(INDEX_FILE(), metas);
}

export function loadConversation(id: string): StoredMessage[] {
  const file = join(getConvDir(), `${id}.json`);
  return readJSON<StoredMessage[]>(file, []);
}

// The desktop UI loads one conversation on demand. Share overlapping reads
// during rapid switches and prefer any in-flight save over the disk snapshot.
const conversationReads = new Map<string, Promise<StoredMessage[]>>();

export function loadConversationAsync(id: string): Promise<StoredMessage[]> {
  const file = join(getConvDir(), `${id}.json`);
  if (pendingJsonCache.has(file)) return Promise.resolve(readJSON<StoredMessage[]>(file, []));
  const existing = conversationReads.get(file);
  if (existing) return existing;
  const read = async () => {
    for (const candidate of [file, `${file}.bak`]) {
      try {
        const text = await fs.promises.readFile(candidate, 'utf8');
        return JSON.parse(pendingJsonCache.get(file) ?? text) as StoredMessage[];
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`读取 ${candidate} 失败，尝试恢复上一版本`);
      }
    }
    return [];
  };
  const result = read().finally(() => conversationReads.delete(file));
  conversationReads.set(file, result);
  return result;
}

const HISTORY_BATCH = 8;

export async function loadConversationPage(id: string, before?: string, target?: string) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('对话 ID 无效。');
  const file = join(getConvDir(), `${id}.json`);
  // Our JSON writer indents top-level messages by two spaces. Read the tail
  // directly on open. Other JSON layouts and recoveries use the normal reader.
  if (!before && !target && !pendingJsonCache.has(file)) {
    try {
      const handle = await fs.promises.open(file, 'r');
      try {
        const { size } = await handle.stat();
        const chunks: Buffer[] = [];
        for (let end = size; end > 0 && size - end < 1048576;) {
          const start = Math.max(0, end - 65536);
          const chunk = Buffer.alloc(end - start);
          const { bytesRead } = await handle.read(chunk, 0, chunk.length, start);
          if (bytesRead !== chunk.length) break;
          chunks.unshift(chunk);
          const tail = Buffer.concat(chunks).toString('utf8');
          let boundary = tail.length;
          let found = 0;
          while (found <= HISTORY_BATCH) {
            boundary = tail.lastIndexOf('\n  {', boundary - 1);
            if (boundary < 0) break;
            found++;
            if (boundary === 0) break;
          }
          if (pendingJsonCache.has(file)) break;
          if (found > HISTORY_BATCH && tail.trimEnd().endsWith(']')) {
            const next = tail.indexOf('\n  {', boundary + 1);
            return { messages: JSON.parse('[' + tail.slice(next)) as StoredMessage[], hasOlder: true };
          }
          if (!start) return { messages: JSON.parse(tail) as StoredMessage[], hasOlder: false };
          end = start;
        }
      } finally {
        await handle.close();
      }
    } catch { /* Fall back to the existing JSON reader and backup recovery. */ }
  }
  const messages = await loadConversationAsync(id);
  const end = before ? messages.findIndex(message => message.id === before) : messages.length;
  if (end < 0) throw new Error('历史记录已更新，请重新打开对话。');
  const targetIndex = target ? messages.findIndex(message => message.id === target) : -1;
  if (before && target && targetIndex < 0) throw new Error('找不到指定的历史消息。');
  const start = targetIndex >= 0
    ? Math.max(0, Math.floor(targetIndex / HISTORY_BATCH) * HISTORY_BATCH)
    : Math.max(0, end - HISTORY_BATCH);
  return { messages: messages.slice(Math.min(start, end), end), hasOlder: start > 0 };
}

export function saveConversation(meta: ConvMeta, messages: StoredMessage[], historyBefore?: string): Promise<void> {
  if (historyBefore) {
    const history = loadConversation(meta.id);
    const start = history.findIndex(message => message.id === historyBefore);
    if (start < 0) return Promise.reject(new Error('无法确认历史记录边界，对话未覆盖。'));
    messages = [...history.slice(0, start), ...messages];
  }
  const metas = readJSON<ConvMeta[]>(INDEX_FILE(), []);
  const idx = metas.findIndex((m) => m.id === meta.id);
  if (idx >= 0) {
    metas[idx] = meta;
  } else {
    metas.unshift(meta);
  }
  const saveIndexPromise = saveIndex(metas);

  const file = join(getConvDir(), `${meta.id}.json`);
  return Promise.all([saveIndexPromise, writeJSON(file, messages)]).then(() => undefined);
}

export function deleteConversation(id: string): Promise<void> {
  const metas = readJSON<ConvMeta[]>(INDEX_FILE(), []);
  const saveIndexPromise = saveIndex(metas.filter((m) => m.id !== id));
  const file = join(getConvDir(), `${id}.json`);
  return Promise.all([saveIndexPromise, deleteFile(file)]).then(() => undefined);
}

export function updateConversationMeta(meta: ConvMeta): Promise<void> {
  const metas = readJSON<ConvMeta[]>(INDEX_FILE(), []);
  const idx = metas.findIndex((m) => m.id === meta.id);
  if (idx >= 0) {
    metas[idx] = meta;
    return saveIndex(metas);
  }
  return Promise.resolve();
}

export function getActiveId(): string | null {
  return readJSON<{ id: string | null }>(ACTIVE_FILE(), { id: null }).id;
}

export function setActiveId(id: string | null): Promise<void> {
  return writeJSON(ACTIVE_FILE(), { id });
}

export function getModelSettings(): ModelSettings {
  return unlockSettings<ModelSettings>(readJSON(SETTINGS_FILE(), {}));
}

async function protectPreviousSettings(): Promise<void> {
  const backup = `${SETTINGS_FILE()}.bak`;
  let raw: string;
  try { raw = await fs.promises.readFile(backup, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  const protectedBackup = JSON.stringify(protectSettings(JSON.parse(raw)), null, 2);
  if (raw === protectedBackup) return;
  const temporary = `${backup}.${randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temporary, protectedBackup, 'utf8');
    await fs.promises.rename(temporary, backup);
  } finally { await fs.promises.rm(temporary, { force: true }); }
}

export async function migrateSettingsCredentials(): Promise<void> {
  if (!fs.existsSync(SETTINGS_FILE()) && !fs.existsSync(`${SETTINGS_FILE()}.bak`)) return;
  await saveModelSettings({});
}

export function saveModelSettings(settings: ModelSettings): Promise<void> {
  if (storageMaintenance) return Promise.reject(new Error('备份恢复后请重启应用再修改设置。'));
  const operation = settingsQueue.catch(() => undefined).then(async () => {
    const prev = getModelSettings();
    const protectedSettings = protectSettings({ ...prev, ...settings });
    await protectPreviousSettings();
    await writeJSON(SETTINGS_FILE(), protectedSettings, true);
    credentialProtectionError = null;
  }).catch(error => { credentialProtectionError = error; throw error; }).finally(() => pendingSettings.delete(operation));
  settingsQueue = operation;
  pendingSettings.add(operation);
  return operation;
}

let bundledFrontendDesign: SkillConfig | undefined;

export function getSkills(): SkillConfig[] {
  const settings = getModelSettings();
  const skills = Array.isArray(settings.skills) ? settings.skills : [];
  // Keep the user's existing import or their saved settings for the built-in.
  if (skills.some(skill => skill.id === FRONTEND_DESIGN_SKILL_ID || skill.name.trim().toLowerCase() === "frontend-design")) {
    return skills;
  }

  if (!bundledFrontendDesign) {
    const root = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "build");
    const source = fs.readFileSync(join(root, "skills", "frontend-design", "SKILL.md"), "utf8");
    bundledFrontendDesign = {
      ...parseAgentSkill(source),
      id: FRONTEND_DESIGN_SKILL_ID,
      enabled: true,
      keywords: ["前端设计", "界面设计", "UI 设计", "页面布局"],
      preferredScene: "auto",
      priority: 50,
      createdAt: 0,
      updatedAt: 0,
    };
  }
  return [...skills, bundledFrontendDesign];
}

export function getManagedSkills(): SkillConfig[] {
  const { skills } = getModelSettings();
  return (skills ?? []).filter(skill => skill.id !== FRONTEND_DESIGN_SKILL_ID);
}

export function saveSkills(skills: SkillConfig[]): Promise<void> {
  // Saving the visible list must preserve an existing system skill preference.
  const systemSkills = (getModelSettings().skills ?? []).filter(skill => skill.id === FRONTEND_DESIGN_SKILL_ID);
  return saveModelSettings({
    skills: [...skills.filter(skill => skill.id !== FRONTEND_DESIGN_SKILL_ID), ...systemSkills],
  });
}

export function getWechatBotSettings(): WechatBotSettings {
  const settings = getModelSettings();
  return settings.wechatBot ?? {};
}

export function saveWechatBotSettings(
  wechatBot: WechatBotSettings,
): Promise<void> {
  const now = Date.now();
  const prev = getWechatBotSettings();
  const token = wechatBot.token?.trim() ?? prev.token;
  return saveModelSettings({
    wechatBot: {
      ...prev,
      ...wechatBot,
      token,
      boundAt: token ? (prev.boundAt ?? now) : undefined,
      updatedAt: now,
    },
  });
}

export function loadWechatBotMessages(): WechatBotPanelMessage[] {
  return readJSON<WechatBotPanelMessage[]>(WECHAT_BOT_MESSAGES_FILE(), [])
    .filter((message) => Boolean(message?.id && message?.role && message?.text !== undefined))
    .slice(-80);
}

export function saveWechatBotMessages(
  messages: WechatBotPanelMessage[],
): Promise<void> {
  return writeJSON(WECHAT_BOT_MESSAGES_FILE(), messages.slice(-80));
}

export function getKbUiState(): {
  selectedIds: string[];
  ragOnly: boolean;
  minScore: number;
} {
  const s = getModelSettings();
  return {
    selectedIds: Array.isArray(s.kbSelectedIds) ? s.kbSelectedIds : [],
    ragOnly: s.kbRagOnly !== false,
    minScore: typeof s.kbMinScore === "number" ? s.kbMinScore : 0.6,
  };
}

export function saveKbUiState(
  selectedIds: string[],
  ragOnly: boolean,
  minScore: number,
): Promise<void> {
  return saveModelSettings({
    kbSelectedIds: selectedIds,
    kbRagOnly: ragOnly,
    kbMinScore: minScore,
  });
}

export function listAgentProfiles(): AgentProfile[] {
  const defaults = createAgentDefaults();
  const storedAgents = readJSON<AgentProfile[]>(AGENTS_FILE(), []);
  const generalAgent = createGeneralAgentProfile(
    storedAgents.find((agent) => agent.id === GENERAL_AGENT_ID),
  );
  const agents = storedAgents.filter(
    (agent) =>
      agent.id !== GENERAL_AGENT_ID &&
      agent.name?.trim() !== "通用助手",
  );
  const normalized = agents.map((agent) => ({
    ...defaults,
    ...agent,
    description: agent.description ?? "",
    systemPrompt: agent.systemPrompt ?? "",
    mode: agent.mode ?? defaults.mode,
    knowledge: {
      ...defaults.knowledge,
      ...agent.knowledge,
      defaultKbIds: Array.isArray(agent.knowledge?.defaultKbIds)
        ? Array.from(new Set(agent.knowledge.defaultKbIds.filter(Boolean)))
        : [],
    },
    tools: {
      ...defaults.tools,
      ...agent.tools,
      enabledToolNames: Array.isArray(agent.tools?.enabledToolNames)
        ? Array.from(new Set(agent.tools.enabledToolNames.filter(Boolean)))
        : [],
    },
    models: {
      ...defaults.models,
      ...agent.models,
    },
    memory: {
      ...defaults.memory,
      ...agent.memory,
    },
    skills: Array.isArray(agent.skills)
      ? Array.from(new Set(agent.skills.filter(Boolean)))
      : [],
    isDefault: false,
  }));
  normalized.sort((a, b) => b.updatedAt - a.updatedAt);
  const nextAgents = [generalAgent, ...normalized];
  writeJSON(AGENTS_FILE(), nextAgents);
  return nextAgents;
}

export function getAgentProfile(id: string): AgentProfile | null {
  return listAgentProfiles().find((agent) => agent.id === id) ?? null;
}

export async function saveAgentProfile(agent: AgentProfile): Promise<AgentProfile> {
  if (agent.id === GENERAL_AGENT_ID) {
    return createGeneralAgentProfile(getAgentProfile(GENERAL_AGENT_ID) ?? undefined);
  }

  const defaults = createAgentDefaults();
  const agents = listAgentProfiles();
  const customAgents = agents.filter((item) => item.id !== GENERAL_AGENT_ID);
  const now = Date.now();
  const existing = customAgents.find((item) => item.id === agent.id);
  const next: AgentProfile = {
    ...defaults,
    ...agent,
    createdAt: existing?.createdAt ?? agent.createdAt ?? now,
    updatedAt: now,
    isDefault: false,
    knowledge: {
      ...defaults.knowledge,
      ...agent.knowledge,
      defaultKbIds: Array.from(new Set((agent.knowledge.defaultKbIds ?? []).filter(Boolean))),
    },
    tools: {
      ...defaults.tools,
      ...agent.tools,
      enabledToolNames: Array.from(new Set((agent.tools.enabledToolNames ?? []).filter(Boolean))),
    },
    models: {
      ...defaults.models,
      ...agent.models,
    },
    memory: {
      ...defaults.memory,
      ...agent.memory,
    },
    skills: Array.from(new Set((agent.skills ?? []).filter(Boolean))),
  };

  const nextAgents = existing
    ? customAgents.map((item) => (item.id === next.id ? next : item))
    : [next, ...customAgents];
  await writeJSON(AGENTS_FILE(), nextAgents);
  return next;
}

export async function deleteAgentProfile(id: string): Promise<boolean> {
  if (id === GENERAL_AGENT_ID) return false;

  const agents = listAgentProfiles();
  const customAgents = agents.filter((agent) => agent.id !== GENERAL_AGENT_ID);
  const filtered = customAgents.filter((agent) => agent.id !== id);
  if (filtered.length === customAgents.length) return false;
  await writeJSON(AGENTS_FILE(), filtered);

  const metas = listConversations().map((meta) =>
    meta.agentProfileId === id
      ? { ...meta, agentProfileId: null, updatedAt: Date.now() }
      : meta,
  );
  await saveIndex(metas);
  return true;
}

export function getRagDir(): string {
  const dir = join(getDataDir(), "rag");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getRagFilesDir(): string {
  const dir = join(getRagDir(), "files");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getRagVectorsDir(): string {
  const dir = join(getRagDir(), "vectors");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}
