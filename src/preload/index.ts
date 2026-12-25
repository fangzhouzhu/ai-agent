import type { StorageAction, StorageInfo } from '../shared/storageSettings'
import type { MessagePatch } from '../shared/messagePatch'
import { contextBridge, ipcRenderer } from "electron";
import type { CodeChange, CodeDiff } from '../shared/codeChanges';
export type { CodeChange, CodeDiff } from '../shared/codeChanges';
export type { FilePreview, PreviewKind } from '../shared/preview';

export type ChatMessage = {
  role: "user" | "assistant" | "system";
  content: string;
  attachments?: ImageAttachment[];
};

export type ImageAttachment = {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  size: number;
  width?: number;
  height?: number;
  source: "paste" | "screenshot" | "generated" | "file";
  filePath?: string;
};

export type DocumentAttachment = {
  id: string;
  name: string;
  path: string;
  chunks: number;
  uploadedAt: number;
};

export type ConvMeta = {
  id: string;
  title: string;
  modelSelection?: import('../shared/conversationModel').ConversationModel;
  agentProfileId: string | null;
  projectId?: string | null;
  knowledgeBaseId?: string | null;
  createdAt: number;
  updatedAt: number;
};

export type ConversationSearchHit = {
  conversationId: string;
  messageId: string | null;
  title: string;
  projectId: string | null;
  role: 'user' | 'assistant' | null;
  snippet: string;
  updatedAt: number;
};

export type StoredMessage = {
  answerView?: import('../shared/answerView').AnswerView;
  id: string;
  createdAt?: number;
  role: "user" | "assistant";
  content: string;
  attachments?: ImageAttachment[];
  documentAttachments?: DocumentAttachment[];
  task?: Task;
  toolCalls?: { toolName: string; input: unknown }[];
  toolResults?: { toolName: string; result: string }[];
  fileChanges?: CodeChange[];
  modelInfo?: ModelRouteInfo;
  ragContextId?: string;
  durationMs?: number;
  firstTokenMs?: number;
  isError?: boolean;
  isStopped?: boolean;
  versions?: import('../shared/replyVersion').ReplyVersion[];
  checkpoint?: 'resume' | 'review';
  bookmarked?: boolean;
};

export type ModelRouteDiagnostics = {
  routeMs?: number;
  firstToolCallMs?: number;
  toolCount?: number;
  toolTotalMs?: number;
  lastToolFinishedMs?: number;
  finalAnswerStartMs?: number;
  firstTokenMs?: number;
  totalMs?: number;
};

export type ModelRouteInfo = {
  context?: import('../shared/replyVersion').ReplyContext;
  evidence?: import('../shared/evidence').EvidenceSnapshot;
  model: string;
  scene: string;
  skill?: string;
  skillReason?: string;
  routeMs?: number;
  diagnostics?: ModelRouteDiagnostics;
};

export type ChatTokenEvent = {
  conversationId: string;
  token: string;
  isFirstToken?: boolean;
  elapsedMs?: number;
};

export type ChatToolCallEvent = {
  conversationId: string;
  toolName: string;
  input: unknown;
};

export type ChatToolResultEvent = {
  conversationId: string;
  toolName: string;
  result: string;
  fileChanges?: CodeChange[];
};

export type ChatToolApprovalRequestEvent = {
  source?: { title: string; project?: string; root?: string; runId: string };
  requestId: string;
  conversationId: string;
  toolName: string;
  input: unknown;
  policy?: ToolPolicy;
  preview?: string;
};

export type WorkspaceGrant = { approvalMode?: import('../shared/approvalMode').ApprovalMode; id: string; root: string; allowWrite: boolean; allowDelete: boolean; execution?: 'isolated' | 'host'; builtin?: boolean };
export type Project = { id: string; name: string; root: string; createdAt: number };
export type ProjectEntry = { name: string; path: string; directory: boolean };
export type ProjectFile = { content: string; version: string };

export type ChatModelInfoEvent = {
  conversationId: string;
  modelInfo: ModelRouteInfo;
};

export type ChatAttachmentsEvent = {
  conversationId: string;
  attachments: ImageAttachment[];
  stage?: "user-message";
};

export type ChatDoneEvent = {
  checkpoint?: 'resume' | 'review';
  conversationId: string;
  status: "done" | "aborted";
};

export type ChatErrorEvent = {
  conversationId: string;
  error: string;
  retryWithoutTools: boolean;
};

export type RagFileMeta = {
  id: string;
  name: string;
  path: string;
  chunks: number;
  uploadedAt: number;
};

export type RagStatus = {
  status: "idle" | "processing" | "completed" | "error";
  message: string;
  current?: number;
  total?: number;
  fileName?: string;
};

export type KnowledgeBase = {
  id: string;
  name: string;
  description: string;
  embeddingModel: string;
  chunkSize: number;
  chunkOverlap: number;
  docCount: number;
  chunkCount: number;
  createdAt: number;
  updatedAt: number;
};

export type KbDocStatus =
  | "pending"
  | "parsing"
  | "chunking"
  | "embedding"
  | "ready"
  | "failed";

export type KbDocument = {
  id: string;
  knowledgeBaseId: string;
  fileName: string;
  originalPath: string;
  storedPath: string;
  hash: string;
  size: number;
  status: KbDocStatus;
  chunkCount: number;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
};

export type KbIndexingProgress = {
  docId: string;
  kbId: string;
  status: string;
  message: string;
  progress?: number;
};

export type TaskStatus =
  | "pending"
  | "running"
  | "paused"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled";

export type TaskStep = {
  id: string;
  type: "plan" | "tool_call" | "tool_result" | "thinking" | "output" | "error";
  label: string;
  content: string;
  timestamp: number;
};

export type Task = {
  modelSelection?: import('../shared/conversationModel').ConversationModel;
  draftModelSelection?: import('../shared/conversationModel').ConversationModel | null;
  answerView?: import('../shared/answerView').AnswerView;
  scheduleId?: string;
  persistenceError?: string;
  id: string;
  title: string;
  prompt: string;
  draftPrompt?: string;
  status: TaskStatus;
  steps: TaskStep[];
  attempts?: import('../shared/taskWorkflow').TaskAttempt[];
  result: string;
  outputFiles: string[];
  artifactRequirements?: { requireFile: boolean; formats: string[] };
  strategy?: import('../shared/taskStrategy').TaskStrategy;
  evidence?: import('../shared/taskStrategy').TaskEvidence[];
  evidenceIssues?: string[];
  inputRequest?: string;
  workflow?: import('../shared/taskWorkflow').TaskWorkflowView;
  verification?: {
    checkedAt: number;
    passed: boolean;
    checks: Array<{ path?: string; ok: boolean; message: string }>;
  };
  checkpoint?: {
    node: string;
    round: number;
    toolCallCount: number;
    updatedAt: number;
    canResume: boolean;
  };
  createdAt: number;
  updatedAt: number;
};

export type ModelProvider = "ollama" | "openai-compatible";
export type SkillPreferredScene = "auto" | "chat" | "agent" | "rag";
export type AgentMode = "general" | "domain" | "workflow";

export type SkillAttachment = {
  id: string;
  name: string;
  path: string;
  size: number;
  uploadedAt: number;
};

export type SkillConfig = {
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
};

export type AgentProfile = {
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
};

export type RouteModelSetting = {
  provider: ModelProvider;
  model: string;
};

export type OnlineProviderSettings = {
  name?: string;
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
};

export type OnlineProviderProfile = {
  modelLabels?: Record<string,string>;
  models?: string[];
  enabled?: boolean;
  disabledModels?: string[];
  /** Per-model overrides keyed by model name, e.g. { "glm-5.3-flash": { thinking: "low" } }. */
  modelConfigs?: Record<string, import('../shared/modelAvailability').ModelPerConfig>;
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  apiKey: string;
  chatModel?: string;
  agentModel?: string;
  ragModel?: string;
  createdAt: number;
  updatedAt: number;
};

export type WechatBotSettings = {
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
};

export type FullModelConfig = {
  retrieval?: import('../shared/retrieval').RetrievalSettings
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
};

export type OnlineApiTestResult = {
  modelLabels?: Record<string,string>;
  ok: boolean;
  message: string;
  models: string[];
  latencyMs?: number;
  balanceInfo?: string;
  testedAt?: number;
};

export type WechatBotStatus = {
  status: "idle" | "waiting_scan" | "bound" | "error" | "unbound";
  message: string;
  qrcode?: string;
  qrContent?: string;
  qrDataUrl?: string;
  token?: string;
  botId?: string;
  userId?: string;
  nickname?: string;
  updatedAt: number;
};

export type WechatBotMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  status: "received" | "sent" | "error";
  source?: "wechat" | "panel" | "system";
  toolCalls?: { toolName: string; input: unknown }[];
  toolResults?: { toolName: string; result: string }[];
  modelInfo?: ModelRouteInfo;
  durationMs?: number;
  isStreaming?: boolean;
  createdAt: number;
};

export type OpenClawGatewayState = {
  running: boolean;
  installing: boolean;
  runtimeReady: boolean;
  lastError?: string;
  logs: string[];
};

export type ToolRisk = "read" | "write" | "delete" | "network" | "system";

export type ToolPolicy = {
  name: string;
  displayName: string;
  risk: ToolRisk[];
  requiresConfirmation: boolean;
  description: string;
};

export type TraceSummary = {
  traceId: string;
  startedAt: number;
  updatedAt: number;
  eventCount: number;
  lastEventType: string;
};

export type DiagnosticLogInfo = {
  build?: { version: string; commit: string; builtAt: string; os: string }
  directory: string;
  currentFile: string;
};

export type BackupActionResult = {
  ok: boolean;
  message: string;
  filePath?: string;
  fileCount?: number;
  requiresRestart?: boolean;
};

export type InputEditAction = "copy" | "cut" | "paste";

const api = {
  automation: {
    onChange: (callback: () => void) => {
      const listener = () => callback()
      ipcRenderer.on('automation:changed', listener)
      return () => { ipcRenderer.removeListener('automation:changed', listener) }
    },
    list: (): Promise<import('../shared/automation').Schedule[]> => ipcRenderer.invoke('automation:list'),
    change: (change: import('../shared/automation').ScheduleChange): Promise<import('../shared/automation').Schedule[]> => ipcRenderer.invoke('automation:change', change),
    preview: (item: import('../shared/automation').Output): Promise<import('../shared/automation').OutputPreview> => ipcRenderer.invoke('automation:preview', item),
    outputs: (): Promise<import('../shared/automation').Output[]> => ipcRenderer.invoke('automation:outputs'),
  },
  extensions: {
    chatEnabled: (): Promise<boolean> => ipcRenderer.invoke('extensions:chat-enabled'),
    setChatEnabled: (enabled: boolean): Promise<boolean> => ipcRenderer.invoke('extensions:set-chat-enabled', enabled),
    list: (): Promise<import('../shared/extensions').McpConnection[]> => ipcRenderer.invoke('extensions:list'),
    change: (change: import('../shared/extensions').ExtensionChange): Promise<import('../shared/extensions').McpConnection[]> => ipcRenderer.invoke('extensions:change', change),
  },
  memory: {
    get: (projectId?: string): Promise<import('../shared/memory').MemorySettings> => ipcRenderer.invoke('memory:get', projectId),
    save: (projectId: string | undefined, settings: import('../shared/memory').MemorySettings): Promise<import('../shared/memory').MemorySettings> => ipcRenderer.invoke('memory:save', projectId, settings),
  },
  setWindowTheme: (theme: import('../shared/appearance').ColorMode, palette: import('../shared/appearance').AppearancePalette): void =>
    ipcRenderer.send("window:set-theme", theme, palette),
  onPrepareQuit: (save: () => Promise<void>) => {
    const handler = async (_event: unknown, request: { id: string }) => {
      try { await save(); ipcRenderer.send('app:prepared-quit', { id: request.id }); }
      catch { ipcRenderer.send('app:prepared-quit', { id: request.id, error: '窗口数据保存失败，请重试保存。' }); }
    };
    ipcRenderer.on('app:prepare-quit', handler);
    return () => { ipcRenderer.removeListener('app:prepare-quit', handler); };
  },
  changes: {
    status: (ids: string[]): Promise<CodeChange[]> => ipcRenderer.invoke('changes:status', ids),
    preview: (id: string): Promise<import('../shared/preview').FilePreview> => ipcRenderer.invoke('changes:preview', id),
    diff: (id: string): Promise<CodeDiff> => ipcRenderer.invoke('changes:diff', id),
    undo: (ids: string[]): Promise<CodeChange[] | null> => ipcRenderer.invoke('changes:undo', ids),
  },
  files: {
    preview: (filePath: string): Promise<import('../shared/preview').FilePreview> => ipcRenderer.invoke('files:preview', filePath),
  },
  checkCapability: (kind: import('../shared/capabilities').CapabilityKind, projectId?: string): Promise<import('../shared/capabilities').CapabilityResult> => ipcRenderer.invoke('capabilities:check', kind, projectId),
  projects: {
    checkpoint: (id: string): Promise<ChatDoneEvent['checkpoint']> => ipcRenderer.invoke('projects:checkpoint', id),
    edit: (id: string, name: string, token?: string): Promise<Project> => ipcRenderer.invoke('projects:edit', id, name, token),
    pickSource: (): Promise<{ token: string; path: string; mode: 'ask' | 'auto' } | null> => ipcRenderer.invoke('projects:pick-source'),
    create: (token: string, name: string): Promise<Project> => ipcRenderer.invoke('projects:create', token, name),
    list: (): Promise<Project[]> => ipcRenderer.invoke('projects:list'),
    pick: (): Promise<Project | null> => ipcRenderer.invoke('projects:pick'),
    update: (id: string, name: string | null): Promise<Project[]> => ipcRenderer.invoke('projects:update', id, name),
    directory: (id: string, relative = ''): Promise<ProjectEntry[]> => ipcRenderer.invoke('projects:directory', id, relative),
    preview: (id: string, relative: string): Promise<import('../shared/preview').FilePreview> => ipcRenderer.invoke('projects:preview', id, relative),
    read: (id: string, relative: string): Promise<ProjectFile> => ipcRenderer.invoke('projects:read', id, relative),
    save: (id: string, relative: string, content: string, version: string | null): Promise<ProjectFile> => ipcRenderer.invoke('projects:save', id, relative, content, version),
  },
  approvalMode: {
    get: (): Promise<import('../shared/approvalMode').ApprovalMode> => ipcRenderer.invoke('approval-mode:get'),
    getSettings: (): Promise<import('../shared/approvalMode').ApprovalSettings> => ipcRenderer.invoke('approval-mode:settings'),
    set: (mode: import('../shared/approvalMode').ApprovalMode, scope: import('../shared/approvalMode').ApprovalScope = 'regular'): Promise<import('../shared/approvalMode').ApprovalMode> => ipcRenderer.invoke('approval-mode:set', mode, scope),
  },
  workspaces: {
    list: (): Promise<WorkspaceGrant[]> => ipcRenderer.invoke('workspaces:list'),
    pick: (): Promise<WorkspaceGrant[]> => ipcRenderer.invoke('workspaces:pick'),
    update: (id: string, rights: import('../shared/approvalMode').ApprovalMode | null): Promise<WorkspaceGrant[]> => ipcRenderer.invoke('workspaces:update', id, rights),
  },
  sendMessage: (
    history: ChatMessage[],
    message: string,
    conversationId: string | null,
    useAgent: boolean,
    fileIds: string[] = [],
    attachments: ImageAttachment[] = [],
    knowledgeOptions?: {
      kbIds?: string[];
      ragOnly?: boolean;
      minScore?: number;
      topK?: number;
      fallbackToChat?: boolean;
      citationRequired?: boolean;
    },
    retryContext?: string,
    skillId?: string,
  ) =>
    ipcRenderer.invoke("chat:send", {
      history,
      message,
      conversationId,
      useAgent,
      fileIds,
      attachments,
      ...knowledgeOptions,
      retryContext,
      skillId,
    }),

  onToken: (callback: (data: ChatTokenEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: ChatTokenEvent) =>
      callback(data);
    ipcRenderer.on("chat:token", handler);
    return () => {
      ipcRenderer.removeListener("chat:token", handler);
    };
  },

  onToolCall: (callback: (data: ChatToolCallEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: ChatToolCallEvent) =>
      callback(data);
    ipcRenderer.on("chat:tool-call", handler);
    return () => {
      ipcRenderer.removeListener("chat:tool-call", handler);
    };
  },

  onToolResult: (callback: (data: ChatToolResultEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: ChatToolResultEvent) =>
      callback(data);
    ipcRenderer.on("chat:tool-result", handler);
    return () => {
      ipcRenderer.removeListener("chat:tool-result", handler);
    };
  },

  replayApprovals: (conversationId?: string): Promise<boolean> =>
    ipcRenderer.invoke('chat:replay-approvals', conversationId),

  onToolApprovalRequest: (
    callback: (data: ChatToolApprovalRequestEvent) => void,
  ) => {
    const handler = (
      _: Electron.IpcRendererEvent,
      data: ChatToolApprovalRequestEvent,
    ) => callback(data);
    ipcRenderer.on("chat:tool-approval-request", handler);
    return () => {
      ipcRenderer.removeListener("chat:tool-approval-request", handler);
    };
  },

  onToolApprovalCancelled: (callback: (requestId: string) => void) => {
    const handler = (_: Electron.IpcRendererEvent, requestId: string) => callback(requestId);
    ipcRenderer.on('chat:tool-approval-cancelled', handler);
    return () => ipcRenderer.removeListener('chat:tool-approval-cancelled', handler);
  },

  respondToolApproval: (
    requestId: string,
    approved: boolean,
    conversationId: string,
    runId: string,
  ): Promise<boolean> =>
    ipcRenderer.invoke("chat:tool-approval-response", { requestId, approved, conversationId, runId }),

  onModelInfo: (callback: (data: ChatModelInfoEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: ChatModelInfoEvent) =>
      callback(data);
    ipcRenderer.on("chat:model-info", handler);
    return () => {
      ipcRenderer.removeListener("chat:model-info", handler);
    };
  },

  onAttachments: (callback: (data: ChatAttachmentsEvent) => void) => {
    const handler = (
      _: Electron.IpcRendererEvent,
      data: ChatAttachmentsEvent,
    ) => callback(data);
    ipcRenderer.on("chat:attachments", handler);
    return () => {
      ipcRenderer.removeListener("chat:attachments", handler);
    };
  },

  onDone: (callback: (data: ChatDoneEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: ChatDoneEvent) =>
      callback(data);
    ipcRenderer.on("chat:done", handler);
    return () => {
      ipcRenderer.removeListener("chat:done", handler);
    };
  },

  onError: (callback: (data: ChatErrorEvent) => void) => {
    const handler = (_: Electron.IpcRendererEvent, data: ChatErrorEvent) =>
      callback(data);
    ipcRenderer.on("chat:error", handler);
    return () => {
      ipcRenderer.removeListener("chat:error", handler);
    };
  },

  listModels: () => ipcRenderer.invoke("models:list"),
  getModelDetails: (request: import('../shared/modelMetadata').ModelMetadataRequest): Promise<import('../shared/modelMetadata').ModelMetadata | undefined> =>
    ipcRenderer.invoke('models:details', request),
  setModel: (modelName: string) => ipcRenderer.invoke("models:set", modelName),
  getModel: () => ipcRenderer.invoke("models:get"),
  setChatModel: (modelName: string) =>
    ipcRenderer.invoke("models:set-chat", modelName),
  getChatModel: () => ipcRenderer.invoke("models:get-chat"),
  setAgentModel: (modelName: string) =>
    ipcRenderer.invoke("models:set-agent", modelName),
  getAgentModel: () => ipcRenderer.invoke("models:get-agent"),
  setRagModel: (modelName: string) =>
    ipcRenderer.invoke("models:set-rag", modelName),
  getRagModel: () => ipcRenderer.invoke("models:get-rag"),
  getModelConfig: (): Promise<FullModelConfig> =>
    ipcRenderer.invoke("settings:get-model-config"),
  saveModelConfig: (config: FullModelConfig): Promise<FullModelConfig> =>
    ipcRenderer.invoke("settings:save-model-config", config),
  chatgptSignIn: (ref?:string):Promise<{ref:string;email:string}> => ipcRenderer.invoke('settings:chatgpt-sign-in',ref),
  chatgptSignOut: (ref:string):Promise<{revoked:boolean}> => ipcRenderer.invoke('settings:chatgpt-sign-out',ref),
  testOnlineApi: (
    online: OnlineProviderSettings,
    model?: string,
  ): Promise<OnlineApiTestResult> =>
    ipcRenderer.invoke("settings:test-online", { online, model }),

  getWechatBotSettings: (): Promise<WechatBotSettings> =>
    ipcRenderer.invoke("settings:get-wechat-bot"),
  saveWechatBotSettings: (
    settings: WechatBotSettings,
  ): Promise<WechatBotSettings> =>
    ipcRenderer.invoke("settings:save-wechat-bot", settings),
  refreshWechatBotQr: (): Promise<WechatBotStatus> =>
    ipcRenderer.invoke("settings:refresh-wechat-bot-qr"),
  getWechatBotStatus: (): Promise<WechatBotStatus> =>
    ipcRenderer.invoke("settings:get-wechat-bot-status"),
  getOpenClawGatewayState: (): Promise<OpenClawGatewayState> =>
    ipcRenderer.invoke("settings:get-openclaw-gateway-state"),
  restartOpenClawGateway: (): Promise<OpenClawGatewayState> =>
    ipcRenderer.invoke("settings:restart-openclaw-gateway"),
  unbindWechatBot: (): Promise<WechatBotStatus> =>
    ipcRenderer.invoke("settings:unbind-wechat-bot"),
  sendWechatBotMessage: (
    history: ChatMessage[],
    message: string,
  ): Promise<string> =>
    ipcRenderer.invoke("wechat-bot:send-message", { history, message }),
  listWechatBotMessages: (): Promise<WechatBotMessage[]> =>
    ipcRenderer.invoke("wechat-bot:list-messages"),
  onWechatBotUpdate: (
    callback: (data: {
      status: WechatBotStatus;
      messages: WechatBotMessage[];
    }) => void,
  ) => {
    const handler = (
      _: Electron.IpcRendererEvent,
      data: { status: WechatBotStatus; messages: WechatBotMessage[] },
    ) => callback(data);
    ipcRenderer.on("wechat-bot:update", handler);
    return () => {
      ipcRenderer.removeListener("wechat-bot:update", handler);
    };
  },

  generateSkillDraft: (request: string): Promise<import('../shared/skillCreator').GeneratedSkillDraft> =>
    ipcRenderer.invoke('skills:generate-draft', request),
  importAgentSkill: (): Promise<Pick<SkillConfig, "name" | "description" | "systemPrompt"> | null> =>
    ipcRenderer.invoke("skills:import-agent-skill"),
  listSkills: (): Promise<SkillConfig[]> => ipcRenderer.invoke("skills:list"),
  saveSkills: (skills: SkillConfig[]): Promise<SkillConfig[]> =>
    ipcRenderer.invoke("skills:save", skills),
  pickSkillFiles: (): Promise<SkillAttachment[]> =>
    ipcRenderer.invoke("skills:pick-files"),

  diagnostics: {
    exportReport: (id: string | null): Promise<boolean> => ipcRenderer.invoke('diagnostics:export-report', id),
    listTraces: (): Promise<TraceSummary[]> =>
      ipcRenderer.invoke("diagnostics:list-traces"),
    getTrace: (traceId: string): Promise<unknown[]> =>
      ipcRenderer.invoke("diagnostics:get-trace", traceId),
    getLogInfo: (): Promise<DiagnosticLogInfo> =>
      ipcRenderer.invoke("diagnostics:get-log-info"),
    openLogDirectory: (): Promise<{ ok: boolean; message: string }> =>
      ipcRenderer.invoke("diagnostics:open-log-directory"),
    exportBackup: (): Promise<BackupActionResult> =>
      ipcRenderer.invoke("diagnostics:export-backup"),
    importBackup: (): Promise<BackupActionResult> =>
      ipcRenderer.invoke("diagnostics:import-backup"),
    relaunchApp: (): Promise<void> =>
      ipcRenderer.invoke("diagnostics:relaunch-app"),
  },

  getKbUiState: (): Promise<{
    selectedIds: string[];
    ragOnly: boolean;
    minScore: number;
  }> => ipcRenderer.invoke("kb:get-ui-state"),
  saveKbUiState: (
    selectedIds: string[],
    ragOnly: boolean,
    minScore: number,
  ): Promise<void> =>
    ipcRenderer.invoke("kb:save-ui-state", selectedIds, ragOnly, minScore),

  abortChat: (conversationId: string | null) =>
    ipcRenderer.send("chat:abort", conversationId),

  rag: {
    pickFiles: (): Promise<Array<RagFileMeta | ImageAttachment>> =>
      ipcRenderer.invoke("rag:pick-files"),
    list: (): Promise<RagFileMeta[]> => ipcRenderer.invoke("rag:list"),
    remove: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("rag:remove", id),
    onStatus: (callback: (data: RagStatus) => void) => {
      const handler = (_: Electron.IpcRendererEvent, data: RagStatus) =>
        callback(data);
      ipcRenderer.on("rag:status", handler);
      return () => {
        ipcRenderer.removeListener("rag:status", handler);
      };
    },
  },

  kb: {
    list: (): Promise<KnowledgeBase[]> => ipcRenderer.invoke("kb:list"),
    create: (data: {
      name: string;
      description?: string;
      chunkSize?: number;
      chunkOverlap?: number;
    }): Promise<KnowledgeBase> => ipcRenderer.invoke("kb:create", data),
    update: (
      id: string,
      data: { name?: string; description?: string },
    ): Promise<KnowledgeBase | null> =>
      ipcRenderer.invoke("kb:update", id, data),
    delete: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("kb:delete", id),
    listDocs: (kbId: string): Promise<KbDocument[]> =>
      ipcRenderer.invoke("kb:list-docs", kbId),
    addFiles: (kbId: string): Promise<KbDocument[]> =>
      ipcRenderer.invoke("kb:add-files", kbId),
    removeDoc: (docId: string): Promise<void> =>
      ipcRenderer.invoke("kb:remove-doc", docId),
    rebuildDoc: (docId: string): Promise<void> =>
      ipcRenderer.invoke("kb:rebuild-doc", docId),
    onIndexingProgress: (callback: (data: KbIndexingProgress) => void) => {
      const handler = (
        _: Electron.IpcRendererEvent,
        data: KbIndexingProgress,
      ) => callback(data);
      ipcRenderer.on("kb:indexing-progress", handler);
      return () => {
        ipcRenderer.removeListener("kb:indexing-progress", handler);
      };
    },
  },

  agents: {
    list: (): Promise<AgentProfile[]> => ipcRenderer.invoke("agents:list"),
    save: (agent: AgentProfile): Promise<AgentProfile> =>
      ipcRenderer.invoke("agents:save", agent),
    delete: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("agents:delete", id),
  },

  storage: {
    settings: (action: StorageAction): Promise<StorageInfo> => ipcRenderer.invoke("storage:settings", action),
    search: (query: string): Promise<{ results: ConversationSearchHit[]; hasMore: boolean }> => ipcRenderer.invoke('storage:search', query),
    list: (): Promise<ConvMeta[]> => ipcRenderer.invoke("storage:list"),
    load: (id: string): Promise<StoredMessage[]> =>
      ipcRenderer.invoke("storage:load", id),
    page: (id: string, before?: string, target?: string): Promise<{ messages: StoredMessage[]; hasOlder: boolean }> =>
      ipcRenderer.invoke("storage:page", id, before, target),
    save: (meta: ConvMeta, messages: StoredMessage[], historyBefore?: string, patch?: MessagePatch): Promise<void> =>
      ipcRenderer.invoke("storage:save", meta, messages, historyBefore, patch),
    updateMeta: (meta: ConvMeta): Promise<void> =>
      ipcRenderer.invoke("storage:update-meta", meta),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke("storage:delete", id),
    getActive: (): Promise<string | null> =>
      ipcRenderer.invoke("storage:get-active"),
    setActive: (id: string | null): Promise<void> =>
      ipcRenderer.invoke("storage:set-active", id),
  },

  task: {
    submitInput: (id: string, input: string): Promise<boolean> => ipcRenderer.invoke("task:submit-input", id, input),
    retrySave: (): Promise<void> => ipcRenderer.invoke('task:retry-save'),
    create: (prompt: string, agentProfileId?: string | null, source?: 'chat', conversationId?: string, selection?: import('../shared/conversationModel').ConversationModel): Promise<string> =>
      ipcRenderer.invoke("task:create", prompt, agentProfileId, source, conversationId, selection),
    list: (): Promise<Task[]> => ipcRenderer.invoke("task:list"),
    get: (id: string): Promise<Task | null> =>
      ipcRenderer.invoke("task:get", id),
    cancel: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("task:cancel", id),
    pause: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("task:pause", id),
    resume: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("task:resume", id),
    edit: (id: string, prompt: string, run: boolean, selection?: import('../shared/conversationModel').ConversationModel | null): Promise<boolean> =>
      ipcRenderer.invoke("task:edit", id, prompt, run, selection),
    rerun: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("task:rerun", id),
    delete: (id: string): Promise<boolean> =>
      ipcRenderer.invoke("task:delete", id),
    onUpdate: (callback: (task: Task) => void) => {
      const handler = (_: Electron.IpcRendererEvent, task: Task) =>
        callback(task);
      ipcRenderer.on("task:update", handler);
      return () => {
        ipcRenderer.removeListener("task:update", handler);
      };
    },
  },

  openPath: (filePath: string): Promise<string | null> =>
    ipcRenderer.invoke("shell:openPath", filePath),
  pictureSettings: (): Promise<import('../shared/presentation').PictureSettings & { saved: boolean }> => ipcRenderer.invoke('deck:config'),
  savePictures: (value: import('../shared/presentation').PictureSettings,test:boolean): Promise<void> => ipcRenderer.invoke('deck:save',value,test),
  previewDeck: (path:string,index:number): Promise<import('../shared/presentation').Preview> => ipcRenderer.invoke('deck:preview',path,index),
  reviseSlide: (path:string,index:number,request:string,photo:boolean): Promise<string> => ipcRenderer.invoke('deck:revise',path,index,request,photo),
  revealInFolder: (filePath: string): Promise<string | null> =>
    ipcRenderer.invoke("shell:revealInFolder", filePath),
  saveImage: (
    payload: { dataUrl: string; suggestedName?: string },
  ): Promise<{ ok: boolean; canceled?: boolean; reason?: string; filePath?: string }> =>
    ipcRenderer.invoke("shell:saveImage", payload),
  copyImage: (dataUrl: string): Promise<{ ok: boolean; reason?: string }> =>
    ipcRenderer.invoke("clipboard:writeImage", dataUrl),
  performInputEditAction: (action: InputEditAction): Promise<void> =>
    ipcRenderer.invoke("ui:perform-input-edit-action", action),
};

contextBridge.exposeInMainWorld("electronAPI", api);

export type ElectronAPI = typeof api;
