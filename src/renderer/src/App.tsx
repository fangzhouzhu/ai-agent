import StorageSettings from './components/StorageSettings'
import { shouldStartBackgroundTask } from './backgroundTaskRouting'
import { FormInput, FormNumberInput, FormTextarea } from './components/FormField'
import { createModelSettingsAutoSave, type ModelSaveState } from './modelSettingsAutoSave'
import ApprovalSettings from './components/ApprovalSettings'
import AppearanceSettings from './components/AppearanceSettings'
import { enabledProfileModels, type ThinkingLevel } from '../../shared/modelAvailability'
﻿import React, { useState, useEffect, useCallback, useRef } from 'react'
import Sidebar from './components/Sidebar'
import ConversationSearch from './components/ConversationSearch'
import AppIcon from './components/AppIcon'
import Workbench, { Action } from './components/Workbench'
import desk from './components/Workbench.module.css'
import ProjectWorkbench from './components/ProjectWorkbench'
import CreateProjectDialog from './components/CreateProjectDialog'
import type { Project } from '../../preload'
import { useMemo } from 'react'
import ChatArea from './components/ChatArea'
import { ChatComposer, createComposerDraft } from './components/InputBar'
import KnowledgeBasePanel from './components/KnowledgeBase'
import OutputCenter from './components/OutputCenter'
import type { MainView } from './components/Sidebar'
import ExtensionCenter from './components/ExtensionCenter'
import TaskPanel from './components/TaskPanel'
import WechatBotPanel from './components/WechatBotPanel'
import CustomSelect from './components/CustomSelect'
import RetrievalSettings from './components/RetrievalSettings'
import ModelSettings from './components/ModelSettings'
import { loadSettingsResources, type SettingsResource } from './settingsLoader'
import { messageDelta, trackConversationSave } from './conversationPersistence'
import { reconcileModelSelection, selectProfileModel } from './modelSettings'
import type { ModelProvider, RouteModelConfig, SavedOnlineProfile, OnlineProviderConfig, ModelRouteConfig } from './modelSettings'
import { useAppDialog } from './components/AppDialogProvider'
import type { ImageAttachment, RagFileMeta, Task, CodeChange } from '../../preload/index'

import {
  type Conversation,
  type ConvMeta,
  type Message,
  createConversation,
  createMessage,
  failedReplyUpdate,
  generateTitle,
  interruptedReplyContext,
  modelHistory,
  toStoredMessage,
} from './types/conversation'
import { v4 as uuidv4 } from 'uuid'
import styles from './App.module.css'

type SettingsTab = 'appearance' | 'models' | 'wechat' | 'skills' | 'tools' | 'storage' | 'diagnostics'
const SETTINGS_GROUP_IDS: Record<SettingsTab, string[]> = { appearance: [], models: ['models', 'config'], wechat: ['wechat'], skills: ['skills'], tools: [], storage: [], diagnostics: ['traces', 'logs'] }
const DEFAULT_SETTINGS_TAB: SettingsTab = 'appearance'

const TitleBar: React.FC<{ collapsed: boolean; onToggle?: () => void }> = ({ collapsed, onToggle }) => (
  <>
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      height: '40px',
      background: 'var(--title-bar-background, #f7f7f8)',
      display: 'flex',
      alignItems: 'center',
      zIndex: 9999,
      userSelect: 'none',
      WebkitAppRegion: 'drag',
    } as React.CSSProperties & { WebkitAppRegion: 'drag' }} />
    {onToggle && <button type="button" className={styles.windowSidebarToggle} onClick={onToggle} aria-label={collapsed ? '展开侧栏' : '收起侧栏'} title={collapsed ? '展开侧栏' : '收起侧栏'} aria-expanded={!collapsed} aria-controls="app-sidebar">
      <AppIcon name="sidebar" size={19} />
    </button>}
  </>
)

const TASK_MODEL_INFO = {
  model: 'Task Runner',
  scene: '后台任务',
} as const

function recordToolCall(message: Message, toolName: string, input: unknown): Message {
  const calls = message.toolCalls ?? []
  if (toolName !== 'project_model_progress') return { ...message, toolCalls: [...calls, { toolName, input }] }
  const last = calls.at(-1)
  if (last?.toolName !== 'project_model_round' ||
    (last.input as { startedAt?: number })?.startedAt !== (input as { startedAt?: number })?.startedAt) return message
  return { ...message, toolCalls: [...calls.slice(0, -1), { ...last, input }] }
}

function buildTaskTitle(prompt: string): string {
  return prompt.slice(0, 60) + (prompt.length > 60 ? '…' : '')
}

function createPendingTaskSnapshot(taskId: string, prompt: string): Task {
  const now = Date.now()
  return {
    id: taskId,
    title: buildTaskTitle(prompt),
    prompt,
    status: 'pending',
    steps: [],
    result: '',
    outputFiles: [],
    checkpoint: {
      node: 'created',
      round: 0,
      toolCallCount: 0,
      updatedAt: now,
      canResume: true,
    },
    createdAt: now,
    updatedAt: now,
  }
}

function getTaskErrorSummary(task: Task): string {
  const latestError = [...task.steps].reverse().find((step) => step.type === 'error')
  return latestError?.content?.trim() || '任务执行失败，请查看步骤详情。'
}

function getTaskMessageContent(task: Task): string {
  const result = task.result.trim()
  if (result) return result

  if (task.status === 'completed') {
    return task.outputFiles.length > 0
      ? '任务已完成，生成的文件可在下方任务卡片中直接打开。'
      : '任务已完成。'
  }

  if (task.status === 'failed') return `任务失败：${getTaskErrorSummary(task)}`
  if (task.status === 'cancelled') return '任务已取消，历史步骤已保留。'
  if (task.status === 'paused') return '任务已暂停，可在当前消息中继续执行。'
  if (task.status === 'blocked') return '任务因中断被阻塞，可继续执行或重新运行。'
  if (task.status === 'waiting_for_approval' || task.status === 'waiting_for_input') {
    return '任务正在等待处理。'
  }

  return '后台任务已创建，进度会持续同步到当前对话。'
}

type KnowledgeBase = {
  id: string
  name: string
  description: string
  embeddingModel: string
  chunkSize: number
  chunkOverlap: number
  docCount: number
  chunkCount: number
  createdAt: number
  updatedAt: number
}

type WechatModelOption = {
  value: string
  label: string
  model: string
  provider: ModelProvider
}

type WechatBotConfig = {
  enabled: boolean
  qrcode: string
  qrContent: string
  token: string
  chatModel?: string
  chatProvider?: ModelProvider
  botId?: string
  userId?: string
  nickname?: string
  status?: WechatBotBindStatus
  lastError?: string
  boundAt?: number
  updatedAt?: number
}

type SkillPreferredScene = 'auto' | 'chat' | 'agent' | 'rag'

type SkillConfig = {
  id: string
  name: string
  description: string
  keywords: string[]
  systemPrompt: string
  attachments?: {
    id: string
    name: string
    path: string
    size: number
    uploadedAt: number
  }[]
  enabled: boolean
  preferredScene: SkillPreferredScene
  priority: number
  createdAt: number
  updatedAt: number
}

type AgentMode = 'general' | 'domain' | 'workflow'

type AgentProfile = {
  id: string
  name: string
  description: string
  systemPrompt: string
  avatar?: string
  mode: AgentMode
  knowledge: {
    defaultKbIds: string[]
    ragOnly: boolean
    minScore: number
    topK: number
    fallbackToChat: boolean
    citationRequired: boolean
  }
  tools: {
    enabledToolNames: string[]
    allowNetwork: boolean
    allowWrite: boolean
    allowDelete: boolean
    requireConfirmationForRisky: boolean
  }
  models: {
    forceAgent: boolean
  }
  memory: {
    enableConversationSummary: boolean
    enableUserPreferenceMemory: boolean
  }
  skills: string[]
  isDefault?: boolean
  createdAt: number
  updatedAt: number
}

type WechatBotBindStatus = 'idle' | 'waiting_scan' | 'bound' | 'error' | 'unbound'

type BotBindState = {
  status: WechatBotBindStatus
  message: string
  qrcode?: string
  qrContent?: string
  qrDataUrl?: string
  token?: string
  botId?: string
  userId?: string
  nickname?: string
  updatedAt?: number
}

type TraceSummary = {
  traceId: string
  startedAt: number
  updatedAt: number
  eventCount: number
  lastEventType: string
}

type DiagnosticLogInfo = {
  directory: string
  currentFile: string
}

type TraceEvent =
  | { type: 'model_start'; traceId: string; model: string; messages: number; at: number }
  | { type: 'model_end'; traceId: string; model: string; durationMs: number; at: number }
  | { type: 'route_decision'; traceId: string; route: string; routeMs: number; forcedAgent: boolean; at: number }
  | { type: 'first_token'; traceId: string; model: string; latencyMs: number; at: number }
  | { type: 'tool_start'; traceId: string; tool: string; args: unknown; at: number }
  | { type: 'tool_end'; traceId: string; tool: string; durationMs: number; resultPreview: string; at: number }
  | { type: 'error'; traceId: string; error: { message?: string; code?: string; details?: unknown }; at: number }

type TraceInsight = {
  status: 'success' | 'error' | 'running' | 'idle'
  statusText: string
  startedAt: number | null
  finishedAt: number | null
  totalDurationMs: number | null
  models: string[]
  tools: string[]
  toolCount: number
  messageCount: number | null
  lastError: string | null
}

function formatTraceEventTitle(event: TraceEvent): string {
  if (event.type === 'model_start') return `模型开始：${event.model}`
  if (event.type === 'model_end') return `模型结束：${event.model}`
  if (event.type === 'route_decision') return `路由决策：${event.route}`
  if (event.type === 'first_token') return `首字到达：${event.model}`
  if (event.type === 'tool_start') return `工具开始：${event.tool}`
  if (event.type === 'tool_end') return `工具结束：${event.tool}`
  return `异常：${event.error?.code || event.error?.message || '未知错误'}`
}

function formatTraceEventDetail(event: TraceEvent): string {
  if (event.type === 'model_start') return `消息数：${event.messages}`
  if (event.type === 'model_end') return `耗时：${event.durationMs} ms`
  if (event.type === 'route_decision') return `路由耗时：${event.routeMs} ms\n强制 Agent：${event.forcedAgent ? '是' : '否'}`
  if (event.type === 'first_token') return `首字耗时：${event.latencyMs} ms`
  if (event.type === 'tool_start') {
    return `参数：${typeof event.args === 'string' ? event.args : JSON.stringify(event.args, null, 2) || '-'}`
  }
  if (event.type === 'tool_end') return `耗时：${event.durationMs} ms\n结果预览：${event.resultPreview || '-'}`
  return `错误信息：${event.error?.message || '未知错误'}${
    event.error?.details ? `\n详细信息：${JSON.stringify(event.error.details, null, 2)}` : ''
  }`
}

function buildTraceInsight(events: TraceEvent[]): TraceInsight {
  if (events.length === 0) {
    return {
      status: 'idle',
      statusText: '暂无数据',
      startedAt: null,
      finishedAt: null,
      totalDurationMs: null,
      models: [],
      tools: [],
      toolCount: 0,
      messageCount: null,
      lastError: null,
    }
  }

  const firstAt = events[0]?.at ?? null
  const lastAt = events[events.length - 1]?.at ?? null
  const models = Array.from(
    new Set(
      events
        .filter((event): event is Extract<TraceEvent, { model: string }> => 'model' in event)
        .map((event) => event.model)
        .filter(Boolean)
    )
  )
  const tools = Array.from(
    new Set(
      events
        .filter((event): event is Extract<TraceEvent, { tool: string }> => 'tool' in event)
        .map((event) => event.tool)
        .filter(Boolean)
    )
  )
  const modelStart = events.find((event): event is Extract<TraceEvent, { type: 'model_start' }> => event.type === 'model_start')
  const lastErrorEvent = [...events]
    .reverse()
    .find((event): event is Extract<TraceEvent, { type: 'error' }> => event.type === 'error')
  const lastEvent = events[events.length - 1]

  let status: TraceInsight['status'] = 'running'
  let statusText = '执行中'
  if (lastErrorEvent) {
    status = 'error'
    statusText = '执行失败'
  } else if (lastEvent?.type === 'model_end' || lastEvent?.type === 'tool_end') {
    status = 'success'
    statusText = '执行完成'
  }

  return {
    status,
    statusText,
    startedAt: firstAt,
    finishedAt: lastAt,
    totalDurationMs: firstAt !== null && lastAt !== null ? Math.max(lastAt - firstAt, 0) : null,
    models,
    tools,
    toolCount: tools.length,
    messageCount: modelStart?.messages ?? null,
    lastError: lastErrorEvent?.error?.message || lastErrorEvent?.error?.code || null,
  }
}

const defaultModelConfig: ModelRouteConfig = {
  chat: { provider: 'ollama', model: 'qwen2.5:3b' },
  agent: { provider: 'ollama', model: 'qwen2.5:3b' },
  rag: { provider: 'ollama', model: 'qwen2.5:3b' },
  online: {
    name: '默认在线配置',
    provider: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
  },
  onlineProfiles: [],
  activeOnlineProfileId: null,
}

const defaultWechatBotConfig: WechatBotConfig = {
  enabled: false,
  qrcode: '',
  qrContent: '',
  token: '',
  chatModel: undefined,
  chatProvider: undefined,
  status: 'idle',
}

function sanitizeAssistantContent(text: string): string {
  return text
    .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi, ' ')
    .replace(/<arg_key>[\s\S]*?(?:<\/arg_key>|$)/gi, ' ')
    .replace(/<arg_value>[\s\S]*?(?:<\/arg_value>|$)/gi, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trimStart()
}

function normalizeModelConfig(config?: {
  chatModel?: string
  agentModel?: string
  ragModel?: string
  chatProvider?: ModelProvider
  agentProvider?: ModelProvider
  ragProvider?: ModelProvider
  online?: Partial<OnlineProviderConfig>
  retrieval?: ModelRouteConfig['retrieval']
  onlineProfiles?: SavedOnlineProfile[]
  activeOnlineProfileId?: string | null
  localEnabled?: boolean
  localDisabledModels?: string[]
} | null): ModelRouteConfig {
  let profiles = config?.onlineProfiles ?? []
  let activeId = config?.activeOnlineProfileId ?? null
  if (config?.chatProvider === 'openai-compatible' && config.online?.apiKey && !activeId) {
    const existing = profiles.find(p => p.baseUrl === config.online?.baseUrl && p.apiKey === config.online?.apiKey)
    activeId = existing?.id ?? `legacy-online-${profiles.length}`
    if (!existing) profiles = [...profiles, {
      id: activeId, name: config.online.name || config.online.provider || '在线 API', provider: config.online.provider || 'Custom',
      baseUrl: config.online.baseUrl || '', apiKey: config.online.apiKey, chatModel: config.chatModel,
      models: [...new Set([config.chatModel, config.agentModel, config.ragModel].filter((m): m is string => Boolean(m)))], createdAt: 0, updatedAt: 0,
    }]
  }
  return {
    chat: {
      provider: config?.chatProvider ?? defaultModelConfig.chat.provider,
      model: config?.chatModel ?? defaultModelConfig.chat.model,
    },
    agent: {
      provider: config?.agentProvider ?? defaultModelConfig.agent.provider,
      model: config?.agentModel ?? defaultModelConfig.agent.model,
    },
    rag: {
      provider: config?.ragProvider ?? defaultModelConfig.rag.provider,
      model: config?.ragModel ?? defaultModelConfig.rag.model,
    },
    online: {
      name: config?.online?.name ?? defaultModelConfig.online.name,
      provider: config?.online?.provider ?? defaultModelConfig.online.provider,
      baseUrl: config?.online?.baseUrl ?? defaultModelConfig.online.baseUrl,
      apiKey: config?.online?.apiKey ?? defaultModelConfig.online.apiKey,
    },
    retrieval: config?.retrieval,
    onlineProfiles: profiles,
    activeOnlineProfileId: activeId,
    localEnabled: config?.localEnabled ?? true,
    localDisabledModels: config?.localDisabledModels ?? [],
  }
}

function normalizeWechatBotConfig(config?: Partial<WechatBotConfig> | null): WechatBotConfig {
  return {
    enabled: Boolean(config?.enabled),
    qrcode: config?.qrcode ?? '',
    qrContent: config?.qrContent ?? '',
    token: config?.token ?? '',
    chatModel: config?.chatModel,
    chatProvider: config?.chatProvider,
    botId: config?.botId,
    userId: config?.userId,
    nickname: config?.nickname,
    status: config?.status ?? 'idle',
    lastError: config?.lastError,
    boundAt: config?.boundAt,
    updatedAt: config?.updatedAt,
  }
}

function toSettingsPayload(config: ModelRouteConfig) {
  return {
    chatModel: config.chat.model,
    agentModel: config.agent.model,
    ragModel: config.rag.model,
    chatProvider: config.chat.provider,
    agentProvider: config.agent.provider,
    ragProvider: config.rag.provider,
    online: { ...config.online },
    retrieval: config.retrieval,
    onlineProfiles: config.onlineProfiles,
    activeOnlineProfileId: config.activeOnlineProfileId,
    localEnabled: config.localEnabled,
    localDisabledModels: config.localDisabledModels,
  }
}


function createEmptySkill(): SkillConfig {
  const now = Date.now()
  return {
    id: uuidv4(),
    name: '新技能',
    description: '',
    keywords: [],
    systemPrompt: '',
    enabled: true,
    preferredScene: 'auto',
    priority: 50,
    createdAt: now,
    updatedAt: now,
  }
}

function parseSkillKeywords(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[\n,，]/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  )
}

function formatSkillKeywords(keywords: string[]): string {
  return keywords.join(', ')
}

function normalizeDraftSkills(skills: SkillConfig[]): SkillConfig[] {
  return skills
    .map((skill) => ({
      ...skill,
      name: skill.name.trim(),
      description: skill.description.trim(),
      systemPrompt: skill.systemPrompt.trim(),
      keywords: Array.from(new Set(skill.keywords.map((item) => item.trim()).filter(Boolean))),
      preferredScene: 'auto' as SkillPreferredScene,
      priority: Math.max(0, Math.min(100, Number(skill.priority) || 0)),
      updatedAt: Date.now(),
    }))
    .sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt)
}

async function readEarlierMessages(conversation: Conversation) {
  const messages = await window.electronAPI.storage.load(conversation.id)
  const boundary = messages.findIndex(m => m.id === conversation.historyBefore)
  return boundary < 0 ? [] : messages.slice(0, boundary)
}

const App: React.FC = () => {
  const { confirm } = useAppDialog()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const currentConversations = useRef(conversations)
  currentConversations.current = conversations
  const [activeId, setActiveId] = useState<string | null>(null)
  const [loadingConversationIds, setLoadingConversationIds] = useState<string[]>([])
  const loadingConversationIdsRef = useRef<Set<string>>(new Set())
  const [unreadConversationIds, setUnreadConversationIds] = useState<string[]>([])
  const unreadConversationIdsRef = useRef<Set<string>>(new Set())
  const [ragFiles, setRagFiles] = useState<RagFileMeta[]>([])
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([])
  const [pendingKnowledgeBaseId, setPendingKnowledgeBaseId] = useState<string | null>(null)
  const [isRagProcessing, setIsRagProcessing] = useState(false)
  const [ragStatusText, setRagStatusText] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [modelConfig, setModelConfig] = useState<ModelRouteConfig>(defaultModelConfig)
  const [draftModelConfig, setDraftModelConfig] = useState<ModelRouteConfig>(defaultModelConfig)
  const [agents, setAgents] = useState<AgentProfile[]>([])
  const [wechatBotConfig, setWechatBotConfig] = useState<WechatBotConfig>(defaultWechatBotConfig)
  const [draftWechatBotConfig, setDraftWechatBotConfig] = useState<WechatBotConfig>(defaultWechatBotConfig)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(DEFAULT_SETTINGS_TAB)
  const [settingsSearch, setSettingsSearch] = useState('')
  const [draftSkills, setDraftSkills] = useState<SkillConfig[]>([])
  const [skillEditorDraft, setSkillEditorDraft] = useState<SkillConfig | null>(null)
  const [skillEditorMode, setSkillEditorMode] = useState<'new' | 'edit' | null>(null)
  const [skillEditorSessionId, setSkillEditorSessionId] = useState(() => uuidv4())
  const [traceSummaries, setTraceSummaries] = useState<TraceSummary[]>([])
  const [activeTraceId, setActiveTraceId] = useState<string | null>(null)
  const [activeTraceEvents, setActiveTraceEvents] = useState<TraceEvent[]>([])
  const [isTraceDetailLoading, setIsTraceDetailLoading] = useState(false)
  const [diagnosticLogInfo, setDiagnosticLogInfo] = useState<DiagnosticLogInfo>({
    directory: '',
    currentFile: '',
  })
  const [isBackupBusy, setIsBackupBusy] = useState(false)
  const pendingConversationSaves = useRef(new Map<string, Conversation>())
  const [conversationSaveErrors, setConversationSaveErrors] = useState<Record<string, string>>({})
  const [activeSkillId, setActiveSkillId] = useState<string | null>(null)
  const [modelSaveError, setModelSaveError] = useState('')
  const wechatSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wechatSaveVersion = useRef(0)
  const [modelAutoState, setModelAutoState] = useState<ModelSaveState>({ status: 'idle' })
  const modelAutoSave = useMemo(() => createModelSettingsAutoSave({
    persist: async config => normalizeModelConfig(await window.electronAPI.saveModelConfig(toSettingsPayload(config))),
    onDraft: setDraftModelConfig, onSaved: setModelConfig, onState: setModelAutoState,
  }), [])
  const handleModelConfigChange = useCallback((config: ModelRouteConfig) => {
    void modelAutoSave.save(reconcileModelSelection(config, models))
  }, [modelAutoSave, models])

  const [settingsLoadErrors, setSettingsLoadErrors] = useState<Record<string, string>>({})
  const [settingsLoading, setSettingsLoading] = useState<Record<string, boolean>>({})
  const settingsLoadVersions = useRef<Record<string, number>>({})
  const settingsErrorsRef = useRef(settingsLoadErrors)
  settingsErrorsRef.current = settingsLoadErrors
  const currentSettingsErrors = Object.entries(settingsLoadErrors).filter(([id]) => SETTINGS_GROUP_IDS[settingsTab]?.includes(id))
  const currentSettingsLoading = SETTINGS_GROUP_IDS[settingsTab]?.some(id => settingsLoading[id]) ?? false
  const loadedSettingsTabs = useRef(new Set<string>())
  const [botBindState, setBotBindState] = useState<BotBindState>({
    status: 'idle',
    message: '',
  })
  const [ragContextId, setRagContextId] = useState(() => uuidv4())
  const [currentView, setCurrentView] = useState<MainView>('chat')
  const viewBeforeSettings = useRef<MainView>('chat')
  const workspace = useRef<HTMLDivElement>(null)
  const focusedView = useRef<MainView>(currentView)
  const [showSearch, setShowSearch] = useState(false)
  const [searchJump, setSearchJump] = useState<{ messageId: string; requestId: number } | null>(null)
  useEffect(() => {
    if (focusedView.current === currentView) return
    focusedView.current = currentView
    workspace.current?.focus({ preventScroll: true })
  }, [currentView])

  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('sage-sidebar-collapsed') === 'true' }
    catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem('sage-sidebar-collapsed', String(collapsed)) }
    catch { /* Keep the toggle usable when preference storage is unavailable. */ }
  }, [collapsed])

  const [projects, setProjects] = useState<Project[]>([])
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [showCreateProject, setShowCreateProject] = useState(false)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const [composerDraft] = useState(createComposerDraft)
  const reuseAttachments = useCallback((attachments: ImageAttachment[]) => {
    const copies = attachments.map(a => ({ ...a, id: uuidv4() }))
    composerDraft.update(draft => ({ ...draft, imageAttachments: [...draft.imageAttachments, ...copies] }))
  }, [composerDraft])
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null)
  const [projectError, setProjectError] = useState('')
  useEffect(() => { window.electronAPI.projects.list().then(setProjects).catch(e => setProjectError(String(e))) }, [])
  const [activeKbId, setActiveKbId] = useState<string | null>(null)
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [runningTaskCount, setRunningTaskCount] = useState(0)
  const ragFilesRef = useRef<RagFileMeta[]>([])
  const streamingMsgIdRef = useRef<Record<string, string | null>>({})
  const tokenQueueRef = useRef<Record<string, string>>({})
  const typingTimerRef = useRef<Record<string, ReturnType<typeof setInterval> | null>>({})
  const skillFormRef = useRef<HTMLFormElement | null>(null)
  const activeTraceInsight = useMemo(() => buildTraceInsight(activeTraceEvents), [activeTraceEvents])

  const refreshModelConfig = useCallback(async (group = 'all', failedOnly = false) => {
    const resources: SettingsResource[] = [
      { id: 'models', group: 'models', label: '本地模型', load: () => window.electronAPI.listModels(), apply: setModels },
      { id: 'config', group: 'models', label: '模型配置', load: () => window.electronAPI.getModelConfig(), apply: (saved) => {
        const next = normalizeModelConfig(saved)
        setModelConfig(next); setDraftModelConfig(modelAutoSave.pending() ?? next)
      } },
      { id: 'skills', group: 'skills', label: '技能', load: () => window.electronAPI.listSkills(), apply: (saved: SkillConfig[]) => {
        const next = [...saved].sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt)
        setDraftSkills(next)
        setSkillEditorDraft(next[0] ? { ...next[0], keywords: [...next[0].keywords] } : null)
        setSkillEditorMode(next[0] ? 'edit' : null)
        setSkillEditorSessionId(uuidv4()); setActiveSkillId(next[0]?.id ?? null)
      } },
      { id: 'wechat', group: 'wechat', label: '微信配置', load: () => window.electronAPI.getWechatBotSettings(), apply: (saved) => {
        const next = normalizeWechatBotConfig(saved)
        setWechatBotConfig(next); setDraftWechatBotConfig(next)
        setBotBindState({ ...next, status: next.status ?? 'idle', message: next.nickname ? `已绑定微信 ClawBot：${next.nickname}` : '' })
      } },
      { id: 'traces', group: 'diagnostics', label: '运行记录', load: () => window.electronAPI.diagnostics.listTraces(), apply: (traces: TraceSummary[]) => {
        setTraceSummaries(traces)
        setActiveTraceId(current => traces.some(trace => trace.traceId === current) ? current : traces[0]?.traceId ?? null)
      } },
      { id: 'logs', group: 'diagnostics', label: '日志信息', load: () => window.electronAPI.diagnostics.getLogInfo(), apply: setDiagnosticLogInfo },
      { id: 'agents', group: 'core', label: '智能体', load: () => window.electronAPI.agents.list(), apply: (saved: AgentProfile[]) => {
        setAgents(saved)
      } },
      { id: 'knowledge', group: 'knowledge', label: '知识库', load: () => window.electronAPI.kb.list(), apply: setKnowledgeBases },
    ]
    const selected = resources.filter(r => (group === 'all' || r.group === group) && (!failedOnly || settingsErrorsRef.current[r.id]))
    const versions: Record<string, number> = {}
    await loadSettingsResources(selected, {
      start: r => {
        versions[r.id] = settingsLoadVersions.current[r.id] = (settingsLoadVersions.current[r.id] ?? 0) + 1
        setSettingsLoading(prev => ({ ...prev, [r.id]: true }))
        setSettingsLoadErrors(prev => { const next = { ...prev }; delete next[r.id]; return next })
      },
      isCurrent: r => versions[r.id] === settingsLoadVersions.current[r.id],
      finish: (r, error) => {
        setSettingsLoading(prev => ({ ...prev, [r.id]: false }))
        setSettingsLoadErrors(prev => { const next = { ...prev }; if (error) next[r.id] = error; else delete next[r.id]; return next })
      },
    })
  }, [])

  const previousKnowledgeView = useRef(currentView)
  useEffect(() => {
    if (previousKnowledgeView.current === 'kb' && currentView !== 'kb') void refreshModelConfig('knowledge')
    previousKnowledgeView.current = currentView
  }, [currentView, refreshModelConfig])

  useEffect(() => {
    if (currentView !== 'settings' || loadedSettingsTabs.current.has(settingsTab)) return
    loadedSettingsTabs.current.add(settingsTab)
    void refreshModelConfig(settingsTab)
  }, [currentView, settingsTab, refreshModelConfig])

  const handleOpenLogDirectory = useCallback(async () => {
    const result = await window.electronAPI.diagnostics.openLogDirectory()
    if (!result.ok) {
      window.alert(result.message || '打开日志目录失败')
    }
  }, [])

  const handleExportBackup = useCallback(async () => {
    if (isBackupBusy) return
    const exportBackup = (window.electronAPI.diagnostics as {
      exportBackup?: () => Promise<{
        ok: boolean
        message: string
        filePath?: string
        fileCount?: number
      }>
    }).exportBackup
    if (typeof exportBackup !== 'function') {
      window.alert('当前窗口尚未加载最新备份能力，请重启应用后再试。')
      return
    }

    setIsBackupBusy(true)
    try {
      const result = await exportBackup()
      if (!result.ok) {
        if (result.message !== '已取消导出') {
          window.alert(result.message || '导出备份失败')
        }
        return
      }

      window.alert(`备份导出成功\n文件数：${result.fileCount ?? 0}\n路径：${result.filePath ?? '未返回路径'}`)
    } catch (error) {
      window.alert(`导出备份失败：${error instanceof Error ? error.message : '未知错误'}`)
    } finally {
      setIsBackupBusy(false)
    }
  }, [isBackupBusy])

  const handleImportBackup = useCallback(async () => {
    if (isBackupBusy) return
    const importBackup = (window.electronAPI.diagnostics as {
      importBackup?: () => Promise<{
        ok: boolean
        message: string
        filePath?: string
        fileCount?: number
        requiresRestart?: boolean
      }>
      relaunchApp?: () => Promise<void>
    }).importBackup
    const relaunchApp = (window.electronAPI.diagnostics as {
      relaunchApp?: () => Promise<void>
    }).relaunchApp

    if (typeof importBackup !== 'function') {
      window.alert('当前窗口尚未加载最新备份能力，请重启应用后再试。')
      return
    }

    const confirmed = await confirm({
      title: '导入备份',
      message: '导入会覆盖当前本地数据，建议完成后立即重启应用。',
      description: '请确认当前数据已经备份，避免误覆盖。',
      confirmText: '继续导入',
      cancelText: '取消',
      tone: 'danger',
    })
    if (!confirmed) return

    setIsBackupBusy(true)
    try {
      const result = await importBackup()
      if (!result.ok) {
        if (result.message !== '已取消导入') {
          window.alert(result.message || '导入备份失败')
        }
        return
      }

      const restartNow = await confirm({
        title: '导入完成',
        message: `已恢复 ${result.fileCount ?? 0} 个文件。是否立即重启应用以加载备份数据？`,
        description: result.filePath,
        confirmText: '立即重启',
        cancelText: '稍后',
        tone: 'default',
      })

      if (restartNow && typeof relaunchApp === 'function') {
        await relaunchApp()
      }
    } catch (error) {
      window.alert(`导入备份失败：${error instanceof Error ? error.message : '未知错误'}`)
    } finally {
      setIsBackupBusy(false)
    }
  }, [confirm, isBackupBusy])

  const handleSelectTrace = useCallback(async (traceId: string) => {
    setActiveTraceId(traceId)
    setIsTraceDetailLoading(true)
    try {
      const events = await window.electronAPI.diagnostics.getTrace(traceId)
      setActiveTraceEvents(Array.isArray(events) ? (events as TraceEvent[]) : [])
    } catch (error) {
      console.error('加载 Trace 详情失败', error)
      setActiveTraceEvents([])
    } finally {
      setIsTraceDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (settingsTab !== 'diagnostics') return
    if (!activeTraceId) {
      setActiveTraceEvents([])
      return
    }
    void handleSelectTrace(activeTraceId)
  }, [activeTraceId, handleSelectTrace, settingsTab])
  // 初始化：从文件加载索引
  useEffect(() => {
    const init = async () => {
      if (!window.electronAPI?.storage) {
        console.error('electronAPI.storage 未就绪，请重启应用')
        return
      }
      void refreshModelConfig()
      const [metas, activeIdStored, tasks] = await Promise.all([
        window.electronAPI.storage.list(),
        window.electronAPI.storage.getActive(),
        window.electronAPI.task.list(),
      ])

      const convs: Conversation[] = metas.map((m) => ({
        ...m,
        messages: [],
        loaded: false,
      }))
      setConversations(convs)

      if (activeIdStored && metas.find((m) => m.id === activeIdStored)) {
        setActiveId(activeIdStored)
      } else if (metas.length > 0) {
        setActiveId(metas[0].id)
      }

      setRunningTaskCount(tasks.filter(task => ['running','pending','waiting_for_approval'].includes(task.status)).length)
    }
    void init().catch(error => console.error('加载会话历史失败', error))
  }, [refreshModelConfig])

  useEffect(() => {
    const controllers = new Map<string, AbortController>()
    const removeCancelled = window.electronAPI.onToolApprovalCancelled(requestId => controllers.get(requestId)?.abort())
    const remove = window.electronAPI.onToolApprovalRequest(async ({ requestId, toolName, input, policy, preview }) => {
      const controller = new AbortController()
      controllers.set(requestId, controller)
      const filePath =
        input && typeof input === 'object' && 'filePath' in input
          ? String((input as { filePath?: unknown }).filePath ?? '')
          : ''

      const approved = toolName === 'delete_file'
        ? await confirm({
            signal: controller.signal,
            title: '确认删除文件',
            message: '即将把文件移入系统回收站，是否继续？',
            description: preview || filePath,
            confirmText: '删除',
            cancelText: '取消',
            tone: 'danger',
          })
        : await confirm({
            signal: controller.signal,
            title: `确认执行${policy?.displayName ?? toolName}`,
            message: toolName === 'run_project_command' ? '即将在当前项目目录执行终端命令，请检查命令内容。' : '该操作需要你的确认后才能继续执行。',
            description: preview || JSON.stringify(input, null, 2) || policy?.description,
            confirmText: toolName === 'run_project_command' ? '运行命令' : '确定',
            cancelText: '取消',
            tone: 'default',
          })

      controllers.delete(requestId)
      await window.electronAPI.respondToolApproval(requestId, approved)
    })

    return () => { remove(); removeCancelled(); controllers.forEach(controller => controller.abort()) }
  }, [confirm])

  const savedSnapshots = useRef(new Map<string, Conversation>())
  const persistConversation = useCallback((conv: Conversation) => {
    const meta: ConvMeta = {
      id: conv.id,
      title: conv.title,
      agentProfileId: conv.agentProfileId,
      knowledgeBaseId: conv.knowledgeBaseId,
      projectId: conv.projectId,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
    }
    const previous = pendingConversationSaves.current.has(conv.id) ? undefined : savedSnapshots.current.get(conv.id)
    const { changes, patch } = messageDelta(conv.messages,
      previous?.historyBefore === conv.historyBefore ? previous?.messages : undefined)
    // A checkpoint is a stopped answer on disk. Only the live renderer keeps streaming.
    const messages = changes.map(m => toStoredMessage(m.isStreaming ? { ...m, isStopped: true } : m))
    const save = window.electronAPI.storage.save(meta, messages, conv.historyBefore, patch)
    // Attach a rejection handler even for completion callbacks that cannot await.
    // Keep returning the original promise so awaited callers still see failure.
    return trackConversationSave(pendingConversationSaves.current, conv, save, () => {
      savedSnapshots.current.set(conv.id, conv)
      setConversationSaveErrors(prev => { const next = { ...prev }; delete next[conv.id]; return next })
    }, (_id, error) => {
      setConversationSaveErrors(prev => ({ ...prev, [conv.id]: error instanceof Error ? error.message : '磁盘写入失败' }))
    })
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      for (const conv of currentConversations.current) {
        if (!streamingMsgIdRef.current[conv.id] || pendingConversationSaves.current.has(conv.id) ||
            savedSnapshots.current.get(conv.id)?.messages === conv.messages) continue
        if (conv.messages.some(m => m.isStreaming && m.content)) void persistConversation(conv)
      }
    }, 3000)
    return () => window.clearInterval(timer)
  }, [persistConversation])

  useEffect(() => {
    const remove = window.electronAPI.task.onUpdate((task) => {
      window.electronAPI.task.list().then((list) => {
        setRunningTaskCount(list.filter(t => ['running','pending','waiting_for_approval'].includes(t.status)).length)
      })

      setConversations((prev) => {
        const changedConversations: Conversation[] = []
        const updated = prev.map((conv) => {
          let touched = false
          const nextMessages = conv.messages.map((message) => {
            if (message.task?.id !== task.id) return message
            touched = true
            return {
              ...message,
              task,
              content: getTaskMessageContent(task),
              modelInfo: message.modelInfo ?? TASK_MODEL_INFO,
            }
          })

          if (!touched) return conv

          const nextConversation = {
            ...conv,
            messages: nextMessages,
            updatedAt: Date.now(),
          }
          changedConversations.push(nextConversation)
          return nextConversation
        })

        changedConversations.forEach(conversation => void persistConversation(conversation))
        return updated
      })
    })
    return remove
  }, [persistConversation])

  useEffect(() => {
    const removeRagStatus = window.electronAPI.rag.onStatus((data) => {
      setRagStatusText(data.message || '')

      if (data.status === 'processing') {
        setIsRagProcessing(true)
      } else if (data.status === 'error' || data.status === 'idle') {
        setIsRagProcessing(false)
      }
    })

    return () => {
      removeRagStatus()
    }
  }, [])

  const historyRequests = useRef(new Set<string>())
  const loadOlderMessages = useCallback(async (id: string, target?: string) => {
    const conversation = currentConversations.current.find(c => c.id === id)
    const before = conversation?.historyBefore
    if (!before || historyRequests.current.has(id)) return
    historyRequests.current.add(id)
    try {
      const page = await window.electronAPI.storage.page(id, before, target)
      setConversations(previous => previous.map(c => c.id === id && c.historyBefore === before
        ? { ...c, messages: [...page.messages as Message[], ...c.messages], historyBefore: page.hasOlder ? page.messages[0]?.id ?? before : undefined }
        : c))
    } finally {
      historyRequests.current.delete(id)
    }
  }, [])

  // 切换到某个对话时懒加载消息
  useEffect(() => {
    if (!activeId) return
    const conv = conversations.find((c) => c.id === activeId)
    if (!conv || conv.loaded) return

    window.electronAPI.storage.page(activeId, undefined, searchJump?.messageId).then(({ messages, hasOlder }) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeId && !c.loaded
            ? { ...c, messages: messages as Message[], loaded: true, historyBefore: hasOlder ? messages[0]?.id : undefined }
            : c
        )
      )
    })
  }, [activeId]) // eslint-disable-line react-hooks/exhaustive-deps

  // 持久化活跃 ID
  useEffect(() => {
    if (activeId) window.electronAPI.storage.setActive(activeId)
  }, [activeId])

  const activeConversation = conversations.find((c) => c.id === activeId) ?? null
  const activeProjectId = activeConversation?.projectId ?? (!activeId ? pendingProjectId : null)
  const activeProject = projects.find(project => project.id === activeProjectId) ?? null
  const activeConversationAgent = agents.find((agent) => agent.id === activeConversation?.agentProfileId) ?? null
  const activeIsLoading = activeId ? loadingConversationIds.includes(activeId) : false

  const isConversationLoading = useCallback(
    (conversationId: string | null | undefined) =>
      Boolean(conversationId && loadingConversationIdsRef.current.has(conversationId)),
    []
  )

  const markConversationLoading = useCallback((conversationId: string) => {
    loadingConversationIdsRef.current.add(conversationId)
    setLoadingConversationIds((prev) =>
      prev.includes(conversationId) ? prev : [...prev, conversationId]
    )
  }, [])

  const clearConversationLoading = useCallback((conversationId: string) => {
    loadingConversationIdsRef.current.delete(conversationId)
    setLoadingConversationIds((prev) => prev.filter((id) => id !== conversationId))
    // 生成完成：若用户当前没在看这个会话，则标记为未读（侧边栏显示圆点）
    if (conversationId !== activeId && !unreadConversationIdsRef.current.has(conversationId)) {
      unreadConversationIdsRef.current.add(conversationId)
      setUnreadConversationIds((prev) => [...prev, conversationId])
    }
  }, [activeId])

  useEffect(() => window.electronAPI.onPrepareQuit(async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
    for (const conversation of currentConversations.current.filter(item => item.loaded)) {
      await persistConversation({ ...conversation, messages: conversation.messages.map(message => message.isStreaming ? { ...message, isStreaming: false, isStopped: true } : message) })
    }
  }), [persistConversation])

  const resetAttachments = useCallback(() => {
    setRagFiles([])
    ragFilesRef.current = []
    setRagContextId(uuidv4())
  }, [])

  // 新建对话
  const handleNew = useCallback(() => {
    requestAnimationFrame(() => composerRef.current?.focus())
    setPendingProjectId(null)
    setPendingKnowledgeBaseId(null)
    setActiveId(null)
    setCurrentView('chat')
    resetAttachments()
    window.electronAPI.storage.setActive(null)
  }, [resetAttachments])

  // 切换对话
  const handleSelect = useCallback((id: string) => {
    setSearchJump(null)
    // 进入会话即视为已读，清除未读圆点
    if (unreadConversationIdsRef.current.has(id)) {
      unreadConversationIdsRef.current.delete(id)
      setUnreadConversationIds((prev) => prev.filter((v) => v !== id))
    }
    if (activeId !== id) resetAttachments()
    setActiveId(id)
    setCurrentView('chat')
  }, [activeId, resetAttachments])

  // 删除对话
  const handleDelete = useCallback(
    async (id: string) => {
      try { await window.electronAPI.storage.delete(id) }
      catch (error) {
        window.alert(`删除对话失败，记录已保留：${error instanceof Error ? error.message : '请重试'}`)
        return
      }
      savedSnapshots.current.delete(id)
      pendingConversationSaves.current.delete(id)
      setConversationSaveErrors(prev => { const next = { ...prev }; delete next[id]; return next })
      unreadConversationIdsRef.current.delete(id)
      setUnreadConversationIds((prev) => prev.filter((v) => v !== id))
      setConversations((prev) => prev.filter((c) => c.id !== id))
      if (activeId === id) {
        const remaining = conversations.filter((c) => c.id !== id)
        const nextId = remaining.length > 0 ? remaining[0].id : null
        resetAttachments()
        setActiveId(nextId)
        if (nextId === null) window.electronAPI.storage.setActive(null)
      }
    },
    [activeId, conversations, resetAttachments]
  )

  const handleRenameConversation = useCallback(async (id: string, title: string) => {
    const nextTitle = title.trim()
    if (!nextTitle) return

    const currentConversation = conversations.find((conv) => conv.id === id)
    if (!currentConversation) return

    const updatedConversation: Conversation = {
      ...currentConversation,
      title: nextTitle,
      updatedAt: Date.now(),
    }

    setConversations((prev) =>
      prev.map((conv) => {
        return conv.id === id ? updatedConversation : conv
      })
    )

    await window.electronAPI.storage.updateMeta({
      id: updatedConversation.id,
      title: updatedConversation.title,
      agentProfileId: updatedConversation.agentProfileId,
      knowledgeBaseId: updatedConversation.knowledgeBaseId,
      projectId: updatedConversation.projectId,
      createdAt: updatedConversation.createdAt,
      updatedAt: updatedConversation.updatedAt,
    })
  }, [conversations])

  const updateWechatBotConfig = useCallback((patch: Partial<WechatBotConfig>) => {
    const next = { ...draftWechatBotConfig, ...patch }
    setDraftWechatBotConfig(next)
    setBotBindState((prev) => ({
      ...prev,
      message: '',
    }))
    setModelSaveError('')
    if (settingsLoading.wechat || currentView !== 'settings') return
    if (wechatSaveTimer.current) clearTimeout(wechatSaveTimer.current)
    const version = ++wechatSaveVersion.current
    wechatSaveTimer.current = setTimeout(async () => {
      try {
        const saved = normalizeWechatBotConfig(await window.electronAPI.saveWechatBotSettings(next))
        if (version === wechatSaveVersion.current) {
          setWechatBotConfig(saved)
          setDraftWechatBotConfig(saved)
        }
      } catch (error) {
        if (version === wechatSaveVersion.current) setModelSaveError(error instanceof Error ? error.message : '保存失败，请重试。')
      }
    }, 250)
  }, [draftWechatBotConfig, settingsLoading.wechat, currentView])

  const handleAddSkill = useCallback(() => {
    const nextSkill = createEmptySkill()
    setSkillEditorDraft(nextSkill)
    setSkillEditorMode('new')
    setSkillEditorSessionId(uuidv4())
    setActiveSkillId(nextSkill.id)
  }, [])

  const handleSelectSkill = useCallback((skill: SkillConfig) => {
    setActiveSkillId(skill.id)
    setSkillEditorDraft({ ...skill, keywords: [...skill.keywords] })
    setSkillEditorMode('edit')
    setSkillEditorSessionId(uuidv4())
  }, [])

  const handleToggleSkill = useCallback(async (skill: SkillConfig) => {
    const updated = { ...skill, enabled: !skill.enabled, updatedAt: Date.now() }
    const nextSkills = draftSkills.map(item => item.id === skill.id ? updated : item)
    setSkillEditorDraft(updated)
    try {
      const saved = await window.electronAPI.saveSkills(normalizeDraftSkills(nextSkills))
      setDraftSkills(saved)
      setSkillEditorDraft({ ...updated, keywords: [...updated.keywords] })
      setModelSaveError('')
    } catch (error) {
      setModelSaveError(error instanceof Error ? error.message : '技能保存失败，请重试。')
    }
  }, [draftSkills])

  const handleDeleteSkill = useCallback(async (skillId: string) => {
    if (skillEditorMode === 'new' && skillEditorDraft?.id === skillId) {
      setSkillEditorDraft(null)
      setSkillEditorMode(null)
      setSkillEditorSessionId(uuidv4())
      setActiveSkillId(draftSkills[0]?.id ?? null)
      return
    }

    const nextSkills = draftSkills.filter((skill) => skill.id !== skillId)
    const savedSkills = await window.electronAPI.saveSkills(normalizeDraftSkills(nextSkills))
    setDraftSkills(savedSkills)
    const nextActive = savedSkills[0] ?? null
    setActiveSkillId(nextActive?.id ?? null)
    setSkillEditorDraft(nextActive ? { ...nextActive, keywords: [...nextActive.keywords] } : null)
    setSkillEditorMode(nextActive ? 'edit' : null)
    setSkillEditorSessionId(uuidv4())
  }, [draftSkills, skillEditorDraft, skillEditorMode])

  const handleOpenSettings = useCallback((initialTab: SettingsTab = DEFAULT_SETTINGS_TAB) => {
    if (currentView !== 'settings') viewBeforeSettings.current = currentView
    loadedSettingsTabs.current.clear()
    setModelSaveError('')
    setSettingsSearch('')
    setSettingsTab(initialTab)
    setCurrentView('settings')
  }, [currentView])

  const handleCloseSettings = useCallback(async () => {
    await modelAutoSave.flush()
    if (modelAutoSave.pending()) { setSettingsTab('models'); return false }
    setCurrentView(viewBeforeSettings.current)
    return true
  }, [modelAutoSave])

  const readSkillEditorDraft = useCallback((): SkillConfig | null => {
    if (!skillEditorDraft) return null
    const form = skillFormRef.current
    if (!form) return skillEditorDraft
    const formData = new FormData(form)
    return {
      ...skillEditorDraft,
      name: String(formData.get('name') ?? skillEditorDraft.name),
      description: String(formData.get('description') ?? skillEditorDraft.description),
      systemPrompt: String(formData.get('systemPrompt') ?? skillEditorDraft.systemPrompt),
      keywords: parseSkillKeywords(String(formData.get('keywords') ?? '')),
      priority: Number(formData.get('priority') ?? skillEditorDraft.priority) || 0,
      preferredScene: 'auto',
      updatedAt: Date.now(),
    }
  }, [skillEditorDraft])

  const handleSaveSkills = useCallback(async () => {
    const currentDraft = readSkillEditorDraft()
    if (!currentDraft) return

    if (!currentDraft.name.trim() || !currentDraft.systemPrompt.trim()) return

    const duplicateName = draftSkills.find(
      (skill) =>
        skill.id !== currentDraft.id &&
        skill.name.trim() === currentDraft.name.trim(),
    )
    if (duplicateName) {
      setModelSaveError('技能名称不能重复。')
      return
    }
    setModelSaveError('')

    const skillsToSave =
      skillEditorMode === 'new'
        ? [currentDraft, ...draftSkills]
        : draftSkills.map((skill) =>
            skill.id === currentDraft.id ? currentDraft : skill,
          )
    const savedSkills = await window.electronAPI.saveSkills(normalizeDraftSkills(skillsToSave))
    setDraftSkills(savedSkills)
    const savedActive =
      savedSkills.find((skill) => skill.id === currentDraft.id) ?? savedSkills[0] ?? null
    setActiveSkillId(savedActive?.id ?? null)
    if (skillEditorMode === 'new') {
      setSkillEditorDraft(savedActive ? { ...savedActive, keywords: [...savedActive.keywords] } : null)
      setSkillEditorMode(savedActive ? 'edit' : null)
      setSkillEditorSessionId(uuidv4())
    }
  }, [draftSkills, readSkillEditorDraft, skillEditorMode])

  const handleInlineRouteUpdate = useCallback(
    async (_key: 'chat' | 'agent' | 'rag', patch: Partial<RouteModelConfig>) => {
      const nextConfig: ModelRouteConfig = {
        ...modelConfig,
        activeOnlineProfileId: patch.provider === 'ollama' ? null : modelConfig.activeOnlineProfileId,
        chat: {
          ...modelConfig.chat,
          ...patch,
        },
        agent: {
          ...modelConfig.agent,
          ...patch,
        },
        rag: {
          ...modelConfig.rag,
          ...patch,
        },
      }

      try {
        const saved = normalizeModelConfig(await window.electronAPI.saveModelConfig(toSettingsPayload(nextConfig)))
        setModelConfig(saved)
        setDraftModelConfig(saved)
      } catch (error) {
        window.alert(`模型切换失败：${error instanceof Error ? error.message : '请重试'}`)
      }
    },
    [modelConfig]
  )

  const handleInlineApplyOnlineProfile = useCallback(
    async (profileId: string, requestedModel?: string) => {
      const profile = modelConfig.onlineProfiles.find((item) => item.id === profileId)
      if (!profile) return

      const available = enabledProfileModels(profile)
      if (!available.length) return
      const nextConfig = selectProfileModel(modelConfig, profile, requestedModel && available.includes(requestedModel) ? requestedModel : available[0])

      try {
        const saved = normalizeModelConfig(await window.electronAPI.saveModelConfig(toSettingsPayload(nextConfig)))
        setModelConfig(saved)
        setDraftModelConfig(saved)
      } catch (error) {
        window.alert(`模型切换失败：${error instanceof Error ? error.message : '请重试'}`)
      }
    },
    [modelConfig]
  )

  const handleInlineUpdateModelThinking = useCallback(
    async (profileId: string, model: string, level: ThinkingLevel) => {
      const profile = modelConfig.onlineProfiles.find((item) => item.id === profileId)
      if (!profile) return
      const modelConfigs = { ...(profile.modelConfigs ?? {}) }
      if (level === 'auto') delete modelConfigs[model]
      else modelConfigs[model] = { ...modelConfigs[model], thinking: level }
      const nextConfig: ModelRouteConfig = {
        ...modelConfig,
        onlineProfiles: modelConfig.onlineProfiles.map(item => item.id === profileId ? { ...item, modelConfigs, updatedAt: Date.now() } : item),
      }
      try {
        const saved = normalizeModelConfig(await window.electronAPI.saveModelConfig(toSettingsPayload(nextConfig)))
        setModelConfig(saved)
        setDraftModelConfig(saved)
      } catch (error) {
        window.alert(`保存思考级别失败：${error instanceof Error ? error.message : '请重试'}`)
      }
    },
    [modelConfig]
  )

  const handleRefreshWechatBotQr = useCallback(async () => {
    try {
      const result = await window.electronAPI.refreshWechatBotQr()
      setBotBindState({
        status: result.status,
        message: result.message,
        qrcode: result.qrcode,
        qrContent: result.qrContent,
        qrDataUrl: result.qrDataUrl,
        token: result.token,
        botId: result.botId,
        userId: result.userId,
        nickname: result.nickname,
        updatedAt: result.updatedAt,
      })
    } catch (error) {
      setBotBindState({
        status: 'error',
        message: error instanceof Error ? error.message : 'ClawBot 二维码刷新失败',
        updatedAt: Date.now(),
      })
    }
  }, [])

  const handleUnbindWechatBot = useCallback(async () => {
    const result = await window.electronAPI.unbindWechatBot()
    setDraftWechatBotConfig((prev) => ({
      ...prev,
      enabled: false,
      token: '',
      botId: undefined,
      userId: undefined,
      nickname: undefined,
      status: result.status,
      boundAt: undefined,
    }))
    setWechatBotConfig((prev) => ({
      ...prev,
      enabled: false,
      token: '',
      botId: undefined,
      userId: undefined,
      nickname: undefined,
      status: result.status,
      boundAt: undefined,
    }))
    setBotBindState({
      status: result.status,
      message: result.message,
      updatedAt: result.updatedAt,
    })
  }, [])

  const applyWechatBotStatus = useCallback((status: {
    status: WechatBotBindStatus
    message: string
    qrcode?: string
    qrContent?: string
    qrDataUrl?: string
    token?: string
    botId?: string
    userId?: string
    nickname?: string
    updatedAt: number
  }) => {
    setBotBindState({
      status: status.status,
      message: status.message,
      qrcode: status.qrcode,
      qrContent: status.qrContent,
      qrDataUrl: status.qrDataUrl,
      token: status.token,
      botId: status.botId,
      userId: status.userId,
      nickname: status.nickname,
      updatedAt: status.updatedAt,
    })

    if (status.status === 'bound') {
      setDraftWechatBotConfig((prev) => ({
        ...prev,
        enabled: true,
        token: status.token ?? prev.token,
        botId: status.botId,
        userId: status.userId,
        nickname: status.nickname,
        status: 'bound',
      }))
    }
  }, [])

  useEffect(() => {
    if (currentView !== 'settings' || settingsTab !== 'wechat') return

    let disposed = false
    const syncStatus = async () => {
      const status = await window.electronAPI.getWechatBotStatus()
      if (disposed) return
      applyWechatBotStatus(status)
    }

    const enterWechatTab = async () => {
      const status = await window.electronAPI.getWechatBotStatus()
      if (disposed) return

      applyWechatBotStatus(status)

      if (status.status !== 'bound' && !status.qrDataUrl) {
        const refreshed = await window.electronAPI.refreshWechatBotQr()
        if (disposed) return
        applyWechatBotStatus(refreshed)
      }
    }

    void enterWechatTab()
    const timer = window.setInterval(() => void syncStatus(), 3000)
    return () => {
      disposed = true
      window.clearInterval(timer)
    }
  }, [applyWechatBotStatus, currentView, settingsTab])

  const selectableModels = models.filter(model => !/embed/i.test(model) && draftModelConfig.localEnabled !== false && !draftModelConfig.localDisabledModels?.includes(model))
  const activeOnlineProfile = draftModelConfig.onlineProfiles.find(item => item.id === draftModelConfig.activeOnlineProfileId) ?? null
  const onlineModelCandidates = activeOnlineProfile ? enabledProfileModels(activeOnlineProfile) : []
  const wechatModelOptions = useMemo<WechatModelOption[]>(
    () => [
      ...selectableModels.map((model) => ({
        value: JSON.stringify({ provider: 'ollama' as const, model }),
        label: `本地 Ollama · ${model}`,
        model,
        provider: 'ollama' as const,
      })),
      ...onlineModelCandidates.map((model) => ({
        value: JSON.stringify({ provider: 'openai-compatible' as const, model }),
        label: `在线模型 · ${model}`,
        model,
        provider: 'openai-compatible' as const,
      })),
    ],
    [onlineModelCandidates, selectableModels]
  )
  const selectedWechatModelValue = useMemo(() => {
    const provider = draftWechatBotConfig.chatProvider
    const model = draftWechatBotConfig.chatModel
    if (!provider || !model) return ''
    const matched = wechatModelOptions.find(
      (option) => option.provider === provider && option.model === model
    )
    return matched?.value ?? JSON.stringify({ provider, model })
  }, [draftWechatBotConfig.chatModel, draftWechatBotConfig.chatProvider, wechatModelOptions])
  const sortedDraftSkills = [...draftSkills].sort(
    (a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt
  )
  const activeSkillDraft = skillEditorDraft

  const handlePickRagFiles = useCallback(async () => {
    setIsRagProcessing(true)
    setRagStatusText('正在选择文档...')

    try {
      const readiness = await window.electronAPI.checkCapability('document')
      if (readiness.status !== 'available') throw new Error(readiness.message)
      const uploaded = await window.electronAPI.rag.pickFiles()
      if (uploaded.length === 0) {
        setIsRagProcessing(false)
        setRagStatusText('')
        return
      }
      setRagContextId(uuidv4())
      setRagFiles((prev) => {
        const merged = new Map(prev.map((file) => [file.path, file]))
        uploaded.forEach((file) => merged.set(file.path, file))
        const nextFiles = [...merged.values()].sort((a, b) => b.uploadedAt - a.uploadedAt)
        ragFilesRef.current = nextFiles
        return nextFiles
      })
      setIsRagProcessing(false)
      setRagStatusText('文档已解析，发送问题后由当前模型分析。')
    } catch (error) {
      const message = error instanceof Error ? error.message : '文档上传失败'
      setIsRagProcessing(false)
      setRagStatusText('')
      window.alert(message)
    }
  }, [])

  const handleRemoveRagFile = useCallback(async (id: string) => {
    try {
      const removed = await window.electronAPI.rag.remove(id)
      if (removed) {
        setRagContextId(uuidv4())
        setRagFiles((prev) => {
          const nextFiles = prev.filter((file) => file.id !== id)
          ragFilesRef.current = nextFiles
          return nextFiles
        })
      }
    } catch (error) {
      console.error('移除文档失败', error)
    }
  }, [])

  const appendToStreamingMessage = useCallback((convId: string, msgId: string, text: string) => {
    if (!text) return
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? {
              ...c,
              messages: c.messages.map((m) =>
                m.id === msgId
                  ? { ...m, content: sanitizeAssistantContent(m.content + text) }
                  : m
              ),
            }
          : c
      )
    )
  }, [])

  const enqueueToken = useCallback(
    (convId: string, msgId: string, token: string) => {
      if (!token) return
      appendToStreamingMessage(convId, msgId, token)
    },
    [appendToStreamingMessage]
  )

  const flushAllQueuedTokens = useCallback((_convId: string, _msgId: string) => {}, [])

  const resetTokenBuffer = useCallback((convId: string) => {
    tokenQueueRef.current[convId] = ''
    const timer = typingTimerRef.current[convId]
    if (timer) {
      clearInterval(timer)
      typingTimerRef.current[convId] = null
    }
  }, [])

  // 中断请求
  const handleAbort = useCallback(() => {
    window.electronAPI.abortChat(activeId)
  }, [activeId])

  const buildKnowledgeOptions = useCallback((agent: AgentProfile | null | undefined) => {
    if (agent) {
      return {
        kbIds: agent.knowledge.defaultKbIds,
        ragOnly: agent.knowledge.ragOnly,
        minScore: agent.knowledge.minScore,
        topK: agent.knowledge.topK,
        fallbackToChat: agent.knowledge.fallbackToChat,
        citationRequired: agent.knowledge.citationRequired,
      }
    }

    return {}
  }, [])

  const handleCopyMessage = useCallback(async (message: Message) => {
    try {
      await navigator.clipboard.writeText(message.content || '')
    } catch (err) {
      console.error('复制失败', err)
    }
  }, [])

  const toggleBookmark = useCallback((messageId: string) => {
    setConversations(prev => prev.map(conv => {
      if (conv.id !== activeId) return conv
      const updated = {
        ...conv,
        messages: conv.messages.map(message => message.id === messageId
          ? { ...message, bookmarked: !message.bookmarked }
          : message),
      }
      persistConversation(updated)
      return updated
    }))
  }, [activeId, persistConversation])

  const handleEditUserMessage = useCallback(
    async (messageId: string, content: string) => {
      if (!activeId) return
      const convId = activeId
      const targetConv = conversations.find((c) => c.id === convId)
      if (!targetConv) return

      // 找到被编辑的 user 消息位置
      const userIndex = targetConv.messages.findIndex((m) => m.id === messageId)
      if (userIndex < 0) return

      // 更新消息内容
      const nextTitle =
        !targetConv.historyBefore && targetConv.messages.find((m) => m.role === 'user')?.id === messageId
          ? generateTitle(content)
          : targetConv.title

      // 截断到这条 user 消息（保留之前的上下文），删掉之后的所有回复
      const baseMessages = targetConv.messages.slice(0, userIndex)
      const editedUserMsg: Message = {
        ...targetConv.messages[userIndex],
        content,
      }

      // 较早的消息内容未改时不重新生成，最后一条用户消息允许直接重发
      if (editedUserMsg.content === targetConv.messages[userIndex].content &&
          targetConv.messages.slice(userIndex + 1).some((m) => m.role === 'user')) {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? { ...c, title: nextTitle, messages: c.messages.map((m) => (m.id === messageId ? { ...m, content } : m)), updatedAt: Date.now() }
              : c
          )
        )
        return
      }

      // 创建新的流式 AI 回复
      const aiMsgId = uuidv4()
      const responseStartedAt = Date.now()
      const targetRagContextId = editedUserMsg.ragContextId
      const nextAiMsg: Message = {
        id: aiMsgId,
        role: 'assistant',
        content: '',
        isStreaming: true,
        toolCalls: [],
        toolResults: [],
        ragContextId: targetRagContextId,
      }

      resetTokenBuffer(convId)
      streamingMsgIdRef.current[convId] = aiMsgId

      const updatedMessages = [...baseMessages, editedUserMsg, nextAiMsg]
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? { ...c, title: nextTitle, messages: updatedMessages, updatedAt: Date.now() }
            : c
        )
      )

      markConversationLoading(convId)

      // 构建历史（截断到 user 消息之前）
      const history = modelHistory(baseMessages, targetRagContextId)

      const removeToken = window.electronAPI.onToken(({ conversationId, token, isFirstToken, elapsedMs }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        enqueueToken(convId, aiMsgId, token)
        if (isFirstToken && elapsedMs !== undefined) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId
                ? { ...c, messages: c.messages.map((m) => (m.id === aiMsgId ? { ...m, firstTokenMs: elapsedMs } : m)) }
                : c
            )
          )
        }
      })

      const removeToolCall = window.electronAPI.onToolCall(({ conversationId, toolName, input }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? { ...c, messages: c.messages.map((m) => (m.id === aiMsgId ? recordToolCall(m, toolName, input) : m)) }
              : c
          )
        )
      })

      const removeToolResult = window.electronAPI.onToolResult(({ conversationId, toolName, result, fileChanges }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? { ...c, messages: c.messages.map((m) => (m.id === aiMsgId ? { ...m, toolResults: [...(m.toolResults ?? []), { toolName, result }], fileChanges: fileChanges ?? m.fileChanges } : m)) }
              : c
          )
        )
      })

      const removeModelInfo = window.electronAPI.onModelInfo(({ conversationId, modelInfo }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? { ...c, messages: c.messages.map((m) => (m.id === aiMsgId ? { ...m, modelInfo } : m)) }
              : c
          )
        )
      })

      const removeAttachments = window.electronAPI.onAttachments(({ conversationId, attachments, stage }) => {
        if (conversationId !== convId) return
        const targetMsgId = stage === 'user-message' ? editedUserMsg.id : aiMsgId
        if (stage !== 'user-message' && streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.id === convId ? { ...c, messages: c.messages.map((m) => (m.id === targetMsgId ? { ...m, attachments } : m)) } : c
          )
          if (stage === 'user-message') {
            const updated = next.find((c) => c.id === convId)
            if (updated) void persistConversation(updated)
          }
          return next
        })
      })

      let finalized = false
      const finalize = (errorUpdate?: Partial<Message>) => {
        if (finalized) return
        finalized = true
        flushAllQueuedTokens(convId, aiMsgId)
        const durationMs = Math.max(0, Date.now() - responseStartedAt)
        setConversations((prev) => {
          const updated = prev.map((c) =>
            c.id === convId
              ? { ...c, messages: c.messages.map((m) => (m.id === aiMsgId ? { ...m, isStreaming: false, durationMs, ...errorUpdate } : m)), updatedAt: Date.now() }
              : c
          )
          const updatedConv = updated.find((c) => c.id === convId)
          if (updatedConv) persistConversation(updatedConv)
          return updated
        })
        clearConversationLoading(convId)
        cleanup()
      }

      const removeDone = window.electronAPI.onDone(({ conversationId }) => {
        if (conversationId !== convId) return
        finalize()
      })

      const removeError = window.electronAPI.onError(event =>
        event.conversationId === convId ? finalize(failedReplyUpdate(event)) : undefined
      )

      const cleanup = () => {
        removeToken()
        removeToolCall()
        removeToolResult()
        removeModelInfo()
        removeAttachments()
        removeDone()
        removeError()
        resetTokenBuffer(convId)
        streamingMsgIdRef.current[convId] = null
      }

      try {
        const earlier = targetConv.historyBefore ? await readEarlierMessages(targetConv) : []
        history.unshift(...modelHistory(earlier, targetRagContextId))
        await persistConversation({ ...targetConv, title: nextTitle, messages: [...baseMessages, editedUserMsg] })
        const activeAgent = targetConv.agentProfileId ? agents.find((a) => a.id === targetConv.agentProfileId) : null
        await window.electronAPI.sendMessage(
          history,
          content,
          convId,
          Boolean(activeAgent?.models.forceAgent),
          editedUserMsg.documentAttachments?.map(file => file.id) ?? [],
          editedUserMsg.attachments ?? [],
          buildKnowledgeOptions(activeAgent ?? null),
        )
      } catch (error) {
        finalize({ content: `错误：${error instanceof Error ? error.message : '发送失败'}`, isError: true })
      }
    },
    [activeId, conversations, agents, persistConversation, markConversationLoading, clearConversationLoading, enqueueToken, flushAllQueuedTokens, resetTokenBuffer, readEarlierMessages, buildKnowledgeOptions]
  )

  const handleRegenerateMessage = useCallback(
    async (messageId: string) => {
      if (!activeId || isConversationLoading(activeId) || isRagProcessing) return

      const convId = activeId
      let targetConv = currentConversations.current.find((c) => c.id === convId)
      if (!targetConv) return

      let aiIndex = targetConv.messages.findIndex(m => m.id === messageId && m.role === 'assistant')
      if (aiIndex < 0) return

      let preceding = targetConv.messages.slice(0, aiIndex)
      let includesEarlierHistory = false
      if (targetConv.historyBefore && !preceding.some(m => m.role === 'user')) {
        // A paginated conversation may load a reply before its prompt.
        try {
          const earlier = await readEarlierMessages(targetConv)
          const current = currentConversations.current.find(c => c.id === convId)
          if (!current || isConversationLoading(convId)) return
          targetConv = current
          aiIndex = targetConv.messages.findIndex(m => m.id === messageId)
          if (aiIndex < 0) return
          preceding = [...earlier, ...preceding]
          includesEarlierHistory = true
        } catch (error) {
          window.alert(`读取原消息失败：${error instanceof Error ? error.message : '请重试'}`)
          return
        }
      }

      let userIndex = preceding.length - 1
      while (userIndex >= 0 && preceding[userIndex].role !== 'user') userIndex--
      if (userIndex < 0) {
        window.alert('未找到这条回复对应的原消息。')
        return
      }

      const originalPrompt = preceding[userIndex]
      const targetReply = targetConv.messages[aiIndex]
      const targetRagContextId = targetReply.ragContextId
      const retryContext = interruptedReplyContext(targetReply)
      // Replace the final prompt/reply pair in place; append a retry of an older turn.
      const replaceLast = retryContext === undefined && aiIndex === targetConv.messages.length - 1
        && targetConv.messages[aiIndex - 1]?.id === originalPrompt.id
      const userMsg = replaceLast ? originalPrompt : { ...originalPrompt, id: uuidv4(), bookmarked: undefined }
      const baseMessages = replaceLast ? targetConv.messages.slice(0, aiIndex) : [...targetConv.messages, userMsg]
      const history = modelHistory(preceding.slice(0, userIndex), targetRagContextId)

      const aiMsgId = uuidv4()
      const responseStartedAt = Date.now()
      const nextAiMsg: Message = {
        id: aiMsgId,
        role: 'assistant',
        content: '',
        isStreaming: true,
        toolCalls: [],
        toolResults: [],
        ragContextId: targetRagContextId,
      }

      resetTokenBuffer(convId)
      streamingMsgIdRef.current[convId] = aiMsgId
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                messages: [...baseMessages, nextAiMsg],
                updatedAt: Date.now(),
              }
            : c
        )
      )

      markConversationLoading(convId)

      const removeToken = window.electronAPI.onToken(({ conversationId, token, isFirstToken, elapsedMs }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        enqueueToken(convId, aiMsgId, token)
        if (isFirstToken && elapsedMs !== undefined) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === aiMsgId ? { ...m, firstTokenMs: elapsedMs } : m
                    ),
                  }
                : c
            )
          )
        }
      })

      const removeToolCall = window.electronAPI.onToolCall(({ conversationId, toolName, input }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId
                      ? recordToolCall(m, toolName, input)
                      : m
                  ),
                }
              : c
          )
        )
      })

      const removeToolResult = window.electronAPI.onToolResult(({ conversationId, toolName, result, fileChanges }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId
                      ? { ...m, toolResults: [...(m.toolResults ?? []), { toolName, result }], fileChanges: fileChanges ?? m.fileChanges }
                      : m
                  ),
                }
              : c
          )
        )
      })

      const removeModelInfo = window.electronAPI.onModelInfo(({ conversationId, modelInfo }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId ? { ...m, modelInfo } : m
                  ),
                }
              : c
          )
        )
      })

      const removeAttachments = window.electronAPI.onAttachments(({ conversationId, attachments, stage }) => {
        if (conversationId !== convId) return
        const targetMsgId = stage === 'user-message' ? (userMsg?.id ?? aiMsgId) : aiMsgId
        if (stage !== 'user-message' && streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.id === convId
              ? { ...c, messages: c.messages.map((m) => m.id === targetMsgId ? { ...m, attachments } : m) }
              : c
          )
          if (stage === 'user-message') {
            const updated = next.find(c => c.id === convId)
            if (updated) void persistConversation(updated)
          }
          return next
        })
      })

      let finalized = false
      const finalize = (errorUpdate?: Partial<Message>) => {
        if (finalized) return
        finalized = true
        flushAllQueuedTokens(convId, aiMsgId)
        const durationMs = Math.max(0, Date.now() - responseStartedAt)
        setConversations((prev) => {
          const updated = prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId ? { ...m, isStreaming: false, durationMs, ...errorUpdate } : m
                  ),
                  updatedAt: Date.now(),
                }
              : c
          )
          const updatedConv = updated.find((c) => c.id === convId)
          if (updatedConv) persistConversation(updatedConv)
          return updated
        })
        clearConversationLoading(convId)
        cleanup()
      }

      const removeDone = window.electronAPI.onDone(({ conversationId, status }) => {
        if (conversationId !== convId) return
        finalize(status === 'aborted' ? { isStopped: true } : undefined)
      })
      const removeError = window.electronAPI.onError(event =>
        event.conversationId === convId
          ? finalize(failedReplyUpdate(event))
          : undefined
      )

      const cleanup = () => {
        removeToken()
        removeToolCall()
        removeToolResult()
        removeModelInfo()
        removeAttachments()
        removeDone()
        removeError()
        resetTokenBuffer(convId)
        streamingMsgIdRef.current[convId] = null
      }

      try {
        const earlier = targetConv.historyBefore && !includesEarlierHistory ? await readEarlierMessages(targetConv) : []
        history.unshift(...modelHistory(earlier, targetRagContextId))
        await persistConversation({ ...targetConv, messages: baseMessages })
        await window.electronAPI.sendMessage(
          history,
          userMsg.content,
          convId,
          // 仅在显式开启 forceAgent 时强制走 Agent，避免简单问答因智能体类型被误送入工具链路。
          Boolean(activeConversationAgent?.models.forceAgent),
          userMsg.documentAttachments?.map(file => file.id) ?? [],
          userMsg.attachments ?? [],
          buildKnowledgeOptions(activeConversationAgent),
          retryContext,
        )
      } catch (error) {
        finalize({
          content: `错误：${error instanceof Error ? error.message : '发送失败'}`,
          isError: true,
        })
      }
    },
    [activeConversationAgent, buildKnowledgeOptions, isRagProcessing, activeId, persistConversation, enqueueToken, flushAllQueuedTokens, resetTokenBuffer, isConversationLoading, markConversationLoading, clearConversationLoading]
  )

  // 发送消息
  const handleSend = useCallback(
    async (
      text: string,
      attachments: ImageAttachment[] = [],
      documentAttachments: RagFileMeta[] = []
    ) => {
      if (isRagProcessing) return

      let convId = activeId
      if (convId && isConversationLoading(convId)) return
      let targetConv = conversations.find((c) => c.id === convId)
      if (!convId) {
        const conv = { ...createConversation(null), projectId: pendingProjectId, knowledgeBaseId: pendingKnowledgeBaseId }
        targetConv = conv
        setConversations((prev) => [conv, ...prev])
        setActiveId(conv.id)
        setPendingKnowledgeBaseId(null)
        convId = conv.id
      }

      if (!convId || !targetConv?.loaded) return

      const knowledge = buildKnowledgeOptions(agents.find(agent => agent.id === targetConv.agentProfileId))
      if (shouldStartBackgroundTask(text, {
        projectId: targetConv.projectId,
        hasAttachments: Boolean(attachments.length || documentAttachments.length || ragFilesRef.current.length),
        hasKnowledge: Boolean(targetConv.knowledgeBaseId || knowledge.ragOnly || knowledge.kbIds?.length),
      })) {
        markConversationLoading(convId)
        const userMsg = createMessage('user', text, attachments, documentAttachments)
        const isFirstMsg = targetConv.messages.length === 0
        const newTitle = isFirstMsg ? generateTitle(text) : targetConv.title

        const taskStartedAt = Date.now()
        try {
          const taskId = await window.electronAPI.task.create(text, targetConv.agentProfileId, 'chat')
          const task = (await window.electronAPI.task.get(taskId)) ?? createPendingTaskSnapshot(taskId, text)
          setActiveTaskId(taskId)
          const taskMessage: Message = {
            id: uuidv4(),
            role: 'assistant',
            content: getTaskMessageContent(task),
            task,
            modelInfo: TASK_MODEL_INFO,
          }
          const updatedConversation: Conversation = {
            ...targetConv,
            title: newTitle,
            messages: [...targetConv.messages, userMsg, taskMessage],
            updatedAt: Date.now(),
          }

          setConversations((prev) => prev.map((conversation) =>
            conversation.id === convId ? updatedConversation : conversation
          ))
          persistConversation(updatedConversation)
        } catch (error) {
          const errorText = error instanceof Error ? error.message : '任务创建失败'
          const errorMessage: Message = {
            id: uuidv4(),
            role: 'assistant',
            content: `错误：${errorText}`,
            isError: true,
            durationMs: Math.max(0, Date.now() - taskStartedAt),
            modelInfo: TASK_MODEL_INFO,
          }
          const updatedConversation: Conversation = {
            ...targetConv,
            title: newTitle,
            messages: [...targetConv.messages, userMsg, errorMessage],
            updatedAt: Date.now(),
          }

          setConversations((prev) => prev.map((conversation) =>
            conversation.id === convId ? updatedConversation : conversation
          ))
          persistConversation(updatedConversation)
        } finally {
          clearConversationLoading(convId)
        }

        return
      }

      const currentRagFiles = ragFilesRef.current
      const activeRagContextId = currentRagFiles.length > 0 ? ragContextId : undefined
      const userMsg: Message = {
        ...createMessage('user', text, attachments, documentAttachments),
        ragContextId: activeRagContextId,
      }
      const aiMsgId = uuidv4()
      const responseStartedAt = Date.now()
      const aiMsg: Message = {
        id: aiMsgId,
        role: 'assistant',
        content: '',
        isStreaming: true,
        toolCalls: [],
        toolResults: [],
        ragContextId: activeRagContextId,
      }

      resetTokenBuffer(convId)
      streamingMsgIdRef.current[convId] = aiMsgId

      const isFirstMsg = (targetConv?.messages.length ?? 0) === 0
      const newTitle = isFirstMsg ? generateTitle(text) : (targetConv?.title ?? '新对话')

      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                title: newTitle,
                messages: [...c.messages, userMsg, aiMsg],
                updatedAt: Date.now(),
              }
            : c
        )
      )

      markConversationLoading(convId)

      const history = modelHistory(targetConv.messages, activeRagContextId)

      const removeToken = window.electronAPI.onToken(({ conversationId, token, isFirstToken, elapsedMs }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        enqueueToken(convId, aiMsgId, token)
        if (isFirstToken && elapsedMs !== undefined) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === aiMsgId ? { ...m, firstTokenMs: elapsedMs } : m
                    ),
                  }
                : c
            )
          )
        }
      })

      const removeToolCall = window.electronAPI.onToolCall(({ conversationId, toolName, input }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId
                      ? recordToolCall(m, toolName, input)
                      : m
                  ),
                }
              : c
          )
        )
      })

      const removeToolResult = window.electronAPI.onToolResult(({ conversationId, toolName, result, fileChanges }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId
                      ? { ...m, toolResults: [...(m.toolResults ?? []), { toolName, result }], fileChanges: fileChanges ?? m.fileChanges }
                      : m
                  ),
                }
              : c
          )
        )
      })

      const removeModelInfo = window.electronAPI.onModelInfo(({ conversationId, modelInfo }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId ? { ...m, modelInfo } : m
                  ),
                }
              : c
          )
        )
      })

      const removeAttachments = window.electronAPI.onAttachments(({ conversationId, attachments, stage }) => {
        if (conversationId !== convId) return
        const targetMsgId = stage === 'user-message' ? (userMsg?.id ?? aiMsgId) : aiMsgId
        if (stage !== 'user-message' && streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.id === convId
              ? { ...c, messages: c.messages.map((m) => m.id === targetMsgId ? { ...m, attachments } : m) }
              : c
          )
          if (stage === 'user-message') {
            const updated = next.find(c => c.id === convId)
            if (updated) void persistConversation(updated)
          }
          return next
        })
      })

      let finalized = false
      const finalize = (errorUpdate?: Partial<Message>) => {
        if (finalized) return
        finalized = true
        flushAllQueuedTokens(convId, aiMsgId)
        const durationMs = Math.max(0, Date.now() - responseStartedAt)
        setConversations((prev) => {
          const updated = prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId ? { ...m, isStreaming: false, durationMs, ...errorUpdate } : m
                  ),
                  updatedAt: Date.now(),
                }
              : c
          )
          const updatedConv = updated.find((c) => c.id === convId)
          if (updatedConv) persistConversation(updatedConv)
          return updated
        })
        clearConversationLoading(convId)
        cleanup()
      }

      const removeDone = window.electronAPI.onDone(({ conversationId, status }) => {
        if (conversationId !== convId) return
        finalize(status === 'aborted' ? { isStopped: true } : undefined)
      })

      const removeError = window.electronAPI.onError(event =>
        event.conversationId === convId
          ? finalize(failedReplyUpdate(event))
          : undefined
      )

      const cleanup = () => {
        removeToken()
        removeToolCall()
        removeToolResult()
        removeModelInfo()
        removeAttachments()
        removeDone()
        removeError()
        resetTokenBuffer(convId)
        streamingMsgIdRef.current[convId] = null
      }

      try {
        // Commit the agent binding before main resolves permissions, including
        // the first message of a newly created conversation.
        const earlier = targetConv.historyBefore ? await readEarlierMessages(targetConv) : []
        history.unshift(...modelHistory(earlier, activeRagContextId))
        await persistConversation({ ...targetConv, title: newTitle, messages: [...targetConv.messages, userMsg] })
        await window.electronAPI.sendMessage(
          history,
          text,
          convId,
          Boolean(
            (targetConv?.agentProfileId
              ? agents.find((agent) => agent.id === targetConv?.agentProfileId)
              : null)?.models.forceAgent
          ),
          documentAttachments.map((file) => file.id),
          userMsg.attachments ?? [],
          knowledge,
        )
      } catch (error) {
        finalize({
          content: `错误：${error instanceof Error ? error.message : '发送失败'}`,
          isError: true,
        })
      }
    },
    [agents, buildKnowledgeOptions, isRagProcessing, activeId, conversations, ragContextId, pendingProjectId, pendingKnowledgeBaseId, persistConversation, enqueueToken, flushAllQueuedTokens, resetTokenBuffer, isConversationLoading, markConversationLoading, clearConversationLoading]
  )

  const selectProject = async (id: string | null) => {
    setPendingProjectId(id); setActiveId(null); setCurrentView('chat')
    resetAttachments(); await window.electronAPI.storage.setActive(null)
  }
  const openProject = () => setShowCreateProject(true)
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.isComposing) {
        if (document.querySelector('[aria-modal="true"], dialog[open]')) return
        event.preventDefault(); setShowSearch(true)
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [])

  // 工作区开合状态按会话独立记忆：曾打开的会话切回时保持打开，其余默认关闭
  const [workbenchOpen, setWorkbenchOpenState] = useState(false)
  const workbenchOpenByConv = useRef<Record<string, boolean>>({})
  useEffect(() => {
    setWorkbenchOpenState(activeId ? Boolean(workbenchOpenByConv.current[activeId]) : false)
  }, [activeId])
  const setWorkbenchOpen = useCallback((open: boolean) => {
    setWorkbenchOpenState(open)
    if (activeId) workbenchOpenByConv.current[activeId] = open
  }, [activeId])
  const [previewTarget, setPreviewTarget] = useState<{ conversationId: typeof activeId; filePath: string; requestId: number } | null>(null)
  useEffect(() => setPreviewTarget(null), [activeId])
  const handlePreviewFile = (change: CodeChange) => {
    setWorkbenchOpen(true)
    setPreviewTarget({ conversationId: activeId, filePath: change.filePath, requestId: Date.now() })
  }
  const workspaceToggle = !workbenchOpen && (
    <Action icon="sidebar" label="展开工作区" className={desk.workspaceToggle} data-open-workbench
      aria-expanded={false} onClick={() => {
        setWorkbenchOpen(true)
        requestAnimationFrame(() => workspace.current?.querySelector<HTMLButtonElement>('[data-close-workbench]')?.focus())
      }} />
  )
  const matchingSettings = [
    { id: DEFAULT_SETTINGS_TAB, icon: 'settings' as const, label: '外观设置', keywords: ' 颜色 主题 深色 浅色 背景 强调色 前景 文字颜色 字体 界面字号 内容字体大小 代码字体大小 聊天字号 行距 布局 动画 代码 换行' },
    { id: 'models', icon: 'sliders' as const, label: '模型设置', keywords: ' API Key 密钥 模型 服务商 本地 Ollama' },
    { id: 'wechat', icon: 'wechat' as const, label: '微信 Bot', keywords: ' 机器人 绑定 二维码' },
    { id: 'tools', icon: 'shield' as const, label: '权限审批', keywords: ' 工具 安全 自动 手动 访问' },
    { id: 'storage', icon: 'folder' as const, label: '数据与存储', keywords: ' 备份 目录 空间 导出 导入 恢复' },
    { id: 'diagnostics', icon: 'activity' as const, label: '日志诊断', keywords: ' Trace 错误 排查' },
  ].filter(item => `${item.label}${item.keywords ?? ''}`.toLowerCase().includes(settingsSearch.trim().toLowerCase()))
  const chatLoading = activeIsLoading || (activeConversation !== null && !activeConversation.loaded)
  const showWelcome = !chatLoading && !activeConversation?.messages.length
  const chatContent = (
    <>
      {!activeProject && <div className={`${styles.topbar} conversation-header`}>
        <span className={styles.convTitle}>{activeConversation?.title ?? '新对话'}</span>
        {workspaceToggle}
      </div>}

      {!showWelcome && <ChatArea
        key={activeId}
        onToggleBookmark={toggleBookmark}
        jumpTarget={searchJump}
        hasOlder={!!activeConversation?.historyBefore}
        onLoadOlder={activeId ? target => loadOlderMessages(activeId, target) : undefined}
        onJumpHandled={() => setSearchJump(null)}
        messages={activeConversation?.messages ?? []}
        isLoading={chatLoading}
        isGenerating={activeIsLoading}
        onCopyMessage={handleCopyMessage}
        onEditUserMessage={handleEditUserMessage}
        onRegenerateMessage={handleRegenerateMessage}
        onAttachmentsReuse={reuseAttachments}
        onPreviewFile={handlePreviewFile}
      />}

      <ChatComposer
        welcome={showWelcome}
        inputRef={composerRef}
        store={composerDraft}
        projects={projects}
        selectedProjectId={activeProjectId}
        onSelectProject={!activeId ? id => { if (id !== activeProjectId) void selectProject(id) } : undefined}
        onNewProject={() => void openProject()}
        knowledgeBases={knowledgeBases}
        selectedKnowledgeBaseId={pendingKnowledgeBaseId}
        onSelectKnowledgeBase={!activeId ? setPendingKnowledgeBaseId : undefined}
        knowledgeState={settingsLoading.knowledge ? 'loading' : settingsLoadErrors.knowledge ? 'error' : 'ready'}
        onRetryKnowledge={() => void refreshModelConfig('knowledge')}
        projectMode={Boolean(activeProject)}
        onSend={handleSend}
        onAbort={handleAbort}
        isLoading={activeIsLoading}
        isRagProcessing={isRagProcessing}
        ragStatusText={ragStatusText}
        ragFiles={ragFiles}
        onPickFiles={handlePickRagFiles}
        onRemoveFile={handleRemoveRagFile}
        modelConfig={modelConfig}
        localModels={selectableModels}
        onlineModelCandidates={onlineModelCandidates}
        skills={draftSkills}
        onUpdateRoute={handleInlineRouteUpdate}
        onApplyOnlineProfile={handleInlineApplyOnlineProfile}
        onUpdateModelThinking={handleInlineUpdateModelThinking}
      />
    </>
  )

  return (
    <div className={styles.app}>
      {Object.keys(conversationSaveErrors).length > 0 && <div role="alert" style={{ position: 'fixed', top: 42, left: '25%', right: 24, zIndex: 10000, padding: 12, background: 'var(--ui-surface-warning)', border: '1px solid var(--ui-color-warning)', borderRadius: 8 }}>
        <strong>有 {Object.keys(conversationSaveErrors).length} 个对话尚未保存，请暂勿退出。</strong>
        <span> {Object.values(conversationSaveErrors)[0]} </span>
        <button onClick={() => {
          for (const id of Object.keys(conversationSaveErrors)) {
            const pending = pendingConversationSaves.current.get(id)
            if (pending) void persistConversation(pending).catch(() => {})
          }
        }}>重试保存</button>
      </div>}
      {editingProject && <CreateProjectDialog key={editingProject.id} project={editingProject} onClose={() => setEditingProject(null)} onCreated={project => {
        setProjects(current => current.map(item => item.id === project.id ? project : item))
        setEditingProject(null)
      }} onRemoved={id => {
        setProjects(current => current.filter(item => item.id !== id))
        setEditingProject(null)
        if (id === activeProjectId) handleNew()
      }} />}
      {showCreateProject && <CreateProjectDialog onClose={() => setShowCreateProject(false)} onCreated={async project => {
        setProjects(current => [...current.filter(item => item.id !== project.id), project])
        setProjectError('')
        setShowCreateProject(false)
        await selectProject(project.id)
      }} />}
      {showSearch && <ConversationSearch projects={projects} onClose={() => setShowSearch(false)} onSelect={hit => {
        handleSelect(hit.conversationId)
        setSearchJump(hit.messageId ? { messageId: hit.messageId, requestId: Date.now() } : null)
        setShowSearch(false)
      }} />}
      <TitleBar collapsed={collapsed} onToggle={currentView === 'settings' ? undefined : () => setCollapsed(value => !value)} />
      {currentView !== 'settings' && <Sidebar
        collapsed={collapsed}
        projects={projects}
        activeProjectId={activeProjectId}
        projectError={projectError}
        onOpenProject={() => void openProject()}
        onSelectProject={id => void selectProject(id)}
        onEditProject={setEditingProject}
        onUpdateProject={async (id, name) => {
          setProjects(await window.electronAPI.projects.update(id, name))
          if (name === null && id === activeProjectId) handleNew()
        }}
        conversations={conversations}
        activeId={activeId}
        onSelect={handleSelect}
        onNew={handleNew}
        onNewInProject={id => {
          void selectProject(id)
          requestAnimationFrame(() => composerRef.current?.focus())
        }}
        onDelete={handleDelete}
        onRename={handleRenameConversation}
        onSearch={() => setShowSearch(true)}
        onOpenSettings={() => handleOpenSettings()}
        currentView={currentView}
        onViewChange={setCurrentView}
        runningTaskCount={runningTaskCount}
        streamingConversationIds={loadingConversationIds}
        unreadConversationIds={unreadConversationIds}
      />}
      <div ref={workspace} className={styles.main} role="region" aria-label={currentView === 'settings' ? '设置' : '工作区'} tabIndex={-1}>
        {currentView === 'outputs' ? (
          <OutputCenter onCreate={() => {
            handleNew()
            composerDraft.update(draft => draft.input ? draft : { ...draft, input: '请帮我创建一份' })
          }} openSource={item => {
            if (item.taskId) { setActiveTaskId(item.taskId); setCurrentView('task') }
            if (item.conversationId && item.messageId) {
              handleSelect(item.conversationId)
              setSearchJump({ messageId: item.messageId, requestId: Date.now() })
            }
          }} />
        ) : currentView === 'kb' ? (
          <KnowledgeBasePanel activeKbId={activeKbId} onActiveKbIdChange={setActiveKbId} />
        ) : currentView === 'skills' ? (
          <ExtensionCenter />
        ) : currentView === 'task' ? (
          <TaskPanel
            selectedTaskId={activeTaskId}
            onSelectedTaskIdChange={setActiveTaskId}
          />
        ) : currentView === 'wechat' ? (
          <WechatBotPanel onOpenSettings={() => handleOpenSettings('wechat')} />
        ) : currentView === 'settings' ? (
          <div className={styles.settingsPage}>
            <div className={styles.modalLayout}>
              <aside className={styles.settingsSidebar} aria-labelledby="settings-heading">
                <header className={styles.settingsHeader}>
                  <button
                    type="button"
                    className={styles.settingsBackBtn}
                    onClick={handleCloseSettings}
                    aria-label="返回主界面"
                    title="返回主界面"
                  >
                    <AppIcon name="arrowLeft" size={18} />
                  </button>
                  <h1 id="settings-heading" className={styles.modalTitle}>设置</h1>
                </header>
                <nav className={styles.settingsNav} aria-label="设置分类">
                  <div className={styles.settingsSearchBox}>
                    <AppIcon name="search" size={14} aria-hidden="true" />
                    <FormInput
                      type="search"
                      aria-label="搜索设置项"
                      placeholder="搜索设置…"
                      value={settingsSearch}
                      onKeyDown={event => {
                        if (event.nativeEvent.isComposing) return
                        if (event.key === 'Escape') setSettingsSearch('')
                        if (event.key === 'Enter' && matchingSettings.length) setSettingsTab(matchingSettings[0].id as SettingsTab)
                      }}
                      onChange={(e) => setSettingsSearch(e.target.value)}
                    />
                  </div>
                  {!matchingSettings.length && <p role="status" className={styles.emptyHint}>没有匹配的设置</p>}
                  {matchingSettings.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={settingsTab === item.id ? 'page' : undefined}
                      className={`${styles.settingsNavItem} ${settingsTab === item.id ? styles.settingsNavItemActive : ''}`}
                      onClick={() => setSettingsTab(item.id as typeof settingsTab)}
                    >
                      <span className={styles.settingsNavIcon}><AppIcon name={item.icon} size={16} /></span>
                      <span className={styles.settingsNavText}>{item.label}</span>
                    </button>
                  ))}
                </nav>
              </aside>

              <div className={styles.modalContent}>
                {currentSettingsErrors.length > 0 && <div className={styles.settingsLoadNotice} role="alert">
                  <span>{currentSettingsErrors.map(([, error]) => error).join('；')}</span>
                  <button className={styles.miniBtn} onClick={() => void refreshModelConfig(settingsTab, true)}>重试失败项</button>
                </div>}
                <div className={styles.modalBody}>
            {modelSaveError && <div className={styles.settingsLoadNotice} role="alert">{modelSaveError}</div>}
            {settingsTab === 'appearance' && <AppearanceSettings />}
            {settingsTab === 'models' && (
              <fieldset className={styles.settingsFields} disabled={settingsLoading.config || Boolean(settingsLoadErrors.config)}>
              <ModelSettings
                config={draftModelConfig}
                saveState={modelAutoState}
                onRetrySave={() => void modelAutoSave.retry()}
                models={models}
                onRefreshModels={setModels}
                onChange={handleModelConfigChange}
              />
              <RetrievalSettings config={draftModelConfig} onChange={handleModelConfigChange} />
              </fieldset>
            )}

            {settingsTab === 'skills' && (
              <div className={styles.modalSection}>
                <div className={styles.modalLabel}>Skills 技能中心</div>

              <div className={styles.profileToolbar}>
                <button className={styles.secondaryBtn} onClick={() => handleAddSkill()}>
                  新建技能
                </button>
                <span className={styles.statusNote}>
                  技能只保存在本机；支持关键词自动触发，也支持在提问里输入 `#技能名` 显式指定。
                </span>
              </div>

              <div className={styles.skillsLayout}>
                <div className={styles.skillList}>
                  {sortedDraftSkills.length === 0 ? (
                    <div className={styles.emptyHint}>还没有创建技能，可先添加一个本地技能模板。</div>
                  ) : (
                    sortedDraftSkills.map((skill) => (
                      <button
                        key={skill.id}
                        className={`${styles.skillCard} ${
                          skill.id === activeSkillId ? styles.skillCardActive : ''
                        }`}
                        onClick={() => handleSelectSkill(skill)}
                      >
                        <div className={styles.skillCardHeader}>
                          <span className={styles.skillCardName}>{skill.name || '未命名技能'}</span>
                          <span
                            className={`${styles.skillState} ${
                              skill.enabled ? styles.skillEnabled : styles.skillDisabled
                            }`}
                          >
                            {skill.enabled ? '已启用' : '已停用'}
                          </span>
                        </div>
                        <div className={styles.skillCardDesc}>
                          {skill.description || '未填写技能说明'}
                        </div>
                        <div className={styles.skillCardMeta}>
                          <span>优先级 {skill.priority}</span>
                        </div>
                        {skill.keywords.length > 0 && (
                          <div className={styles.modelList}>
                            {skill.keywords.slice(0, 4).map((keyword) => (
                              <span key={`${skill.id}-${keyword}`} className={styles.modelTag}>
                                {keyword}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    ))
                  )}
                </div>

                <div className={styles.skillEditor}>
                  {activeSkillDraft ? (
                    <form
                      ref={skillFormRef}
                      key={skillEditorSessionId}
                      className={styles.skillEditorForm}
                      onBlur={() => void handleSaveSkills()}
                      onSubmit={(e) => {
                        e.preventDefault()
                        void handleSaveSkills()
                      }}
                    >
                      <div className={styles.skillEditorHeader}>
                        <div>
                          <div className={styles.routeTitle}>{activeSkillDraft.name || '未命名技能'}</div>
                          <div className={styles.routeHint}>
                            {skillEditorMode === 'new'
                            ? '填写名称和提示词后，离开输入框会自动保存。'
                              : '更改后离开输入框会自动保存到本机。技能会影响提示词和自动路由策略。'}
                          </div>
                        </div>
                        <div className={styles.profileActions}>
                          <button
                            type="button"
                            className={styles.miniBtn}
                            onClick={() =>
                              void handleToggleSkill(activeSkillDraft)
                            }
                          >
                            {activeSkillDraft.enabled ? '停用' : '启用'}
                          </button>
                          <button
                            type="button"
                            className={`${styles.miniBtn} ${styles.dangerBtn}`}
                              onClick={async () => {
                                if (await confirm({ message: `确定删除技能“${activeSkillDraft.name || '未命名技能'}”吗？`, tone: 'danger' })) {
                                  void handleDeleteSkill(activeSkillDraft.id)
                                }
                              }}
                          >
                            删除
                          </button>
                        </div>
                      </div>

                      <div className={styles.fieldGrid}>
                        <label className={styles.fieldItem}>
                          <span>技能名称</span>
                          <FormInput
                            name="name"
                            defaultValue={activeSkillDraft.name}
                            placeholder="例如：写作助手 / 前端代码审查"
                          />
                        </label>

                        <label className={styles.fieldItem}>
                          <span>优先级（0-100）</span>
                          <FormNumberInput
                            min={0}
                            max={100}
                            name="priority"
                            defaultValue={activeSkillDraft.priority}
                          />
                        </label>

                        <label className={styles.fieldItem}>
                          <span>触发关键词</span>
                          <FormInput
                            name="keywords"
                            defaultValue={formatSkillKeywords(activeSkillDraft.keywords)}
                            placeholder="例如：润色, 摘要, 邮件"
                          />
                        </label>
                      </div>

                      <label className={styles.fieldItem}>
                        <span>技能说明</span>
                        <FormInput
                          name="description"
                          defaultValue={activeSkillDraft.description}
                          placeholder="简要说明这个技能适合解决什么任务"
                        />
                      </label>

                      <label className={styles.fieldItem}>
                        <span>自定义提示词</span>
                        <FormTextarea
                          className={styles.fieldTextarea}
                          name="systemPrompt"
                          defaultValue={activeSkillDraft.systemPrompt}
                          placeholder="例如：你是一名资深前端架构师，回答时先给结论，再给可执行步骤与代码示例。"
                        />
                      </label>
                    </form>
                  ) : (
                    <div className={styles.emptyHint}>从左侧选择一个技能，或先新建技能。</div>
                  )}
                </div>
              </div>
              </div>
            )}

            {settingsTab === 'wechat' && (
              <>
                <div className={styles.modalSection}>
                  <div className={styles.modalLabel}>微信 ClawBot 绑定</div>
                  <div className={styles.hintCard}>
                    使用微信「设置 - 插件 - ClawBot」扫描下方二维码完成绑定。这里不是个人微信登录页，二维码来自微信 ClawBot 绑定服务。
                    绑定后请从左侧“微信ClawBot”入口调试对话和复制 OpenClaw Gateway 配置。
                  </div>
                </div>

                <div className={styles.modalSection}>
                  <div className={styles.modalLabel}>微信 ClawBot 模型</div>
                  <div className={styles.fieldGrid}>
                    <div className={styles.fieldItem}>
                      <label htmlFor="wechat-reply-model">回复模型</label>
                      <CustomSelect
                        id="wechat-reply-model"
                        ariaLabel="回复模型"
                        rootClassName={styles.fieldSelectWrap}
                        value={selectedWechatModelValue}
                        onChange={(value) => {
                          if (!value) {
                            updateWechatBotConfig({ chatModel: undefined, chatProvider: undefined })
                            return
                          }
                          const selected = JSON.parse(value) as {
                            provider: ModelProvider
                            model: string
                          }
                          updateWechatBotConfig({
                            chatModel: selected.model,
                            chatProvider: selected.provider,
                          })
                        }}
                        options={[
                          { value: '', label: '跟随当前全局聊天模型' },
                          ...wechatModelOptions.map((option) => ({
                            value: option.value,
                            label: option.label,
                          })),
                        ]}
                      />
                      <div className={styles.fieldHint}>
                        可为微信 ClawBot 单独指定回复模型；留空时默认跟随当前全局聊天模型。
                      </div>
                    </div>
                  </div>
                </div>

                <div className={styles.modalSection}>
                  <div className={styles.modalLabel}>绑定二维码</div>
                  <div className={styles.profileToolbar}>
                    <button
                      className={styles.secondaryBtn}
                      onClick={() => void handleRefreshWechatBotQr()}
                    >
                      刷新二维码
                    </button>
                    <button
                      className={`${styles.secondaryBtn} ${styles.dangerBtn}`}
                      onClick={() => void handleUnbindWechatBot()}
                    >
                      解绑
                    </button>
                    {botBindState.message && (
                      <span
                        className={`${styles.statusNote} ${
                          botBindState.status === 'bound'
                            ? styles.statusSuccess
                            : botBindState.status === 'error'
                              ? styles.statusError
                              : ''
                        }`}
                      >
                        {botBindState.message}
                      </span>
                    )}
                  </div>

                  {botBindState.qrDataUrl ? (
                    <div className={styles.qrWrap}>
                      <img className={styles.qrImage} src={botBindState.qrDataUrl} alt="微信 ClawBot 绑定二维码" />
                      <div className={styles.qrMeta}>
                        <div>请使用微信 ClawBot 扫码完成绑定。</div>
                        <div>绑定状态：{botBindState.status === 'bound' ? '已绑定' : '等待扫码'}</div>
                      </div>
                    </div>
                  ) : (
                    <div className={styles.emptyHint}>点击“刷新二维码”获取微信 ClawBot 绑定二维码。</div>
                  )}

                  {(botBindState.updatedAt || draftWechatBotConfig.updatedAt) && (
                    <div className={styles.metricsGrid}>
                      <div className={styles.metricCard}>
                        <div className={styles.metricLabel}>更新时间</div>
                        <div className={styles.metricValue}>
                          {new Date(botBindState.updatedAt ?? draftWechatBotConfig.updatedAt ?? Date.now()).toLocaleString('zh-CN')}
                        </div>
                      </div>
                      <div className={styles.metricCard}>
                        <div className={styles.metricLabel}>当前状态</div>
                        <div className={styles.metricValue}>
                          {botBindState.status === 'bound'
                            ? '已绑定'
                            : botBindState.status === 'error'
                              ? '绑定异常'
                              : botBindState.status === 'unbound'
                                ? '已解绑'
                                : '等待扫码'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
            {settingsTab === 'storage' && <StorageSettings busy={isBackupBusy} onExport={handleExportBackup} onImport={handleImportBackup} />}
            {settingsTab === 'tools' && <ApprovalSettings />}

            {settingsTab === 'diagnostics' && (
              <div className={styles.modalSection}>
                <div className={styles.modalLabel}>日志与诊断</div>
                <div className={styles.traceCard}>
                  <div className={styles.traceHeader}>
                    <code>{diagnosticLogInfo.currentFile || '尚未生成日志文件'}</code>
                    <span>本地日志</span>
                  </div>
                  <div className={styles.traceMeta}>
                    <span>目录：{diagnosticLogInfo.directory || '待初始化'}</span>
                  </div>
                  <div className={styles.diagnosticsActions}>
                    <button
                      className={`${styles.secondaryBtn} ${styles.diagnosticsActionBtn}`}
                      onClick={() => void handleOpenLogDirectory()}
                    >
                      打开日志目录
                    </button>
                  </div>
                </div>
                <div className={styles.traceList}>
                  {traceSummaries.map((trace) => (
                    <button
                      key={trace.traceId}
                      type="button"
                      className={`${styles.traceCard} ${styles.traceListItem} ${
                        activeTraceId === trace.traceId ? styles.traceCardActive : ''
                      }`}
                      onClick={() => setActiveTraceId(trace.traceId)}
                    >
                      <div className={styles.traceHeader}>
                        <code>{trace.traceId}</code>
                        <span>{trace.lastEventType}</span>
                      </div>
                      <div className={styles.traceMeta}>
                        <span>{trace.eventCount} 个事件</span>
                        <span>更新于 {new Date(trace.updatedAt).toLocaleString('zh-CN')}</span>
                      </div>
                    </button>
                  ))}
                  {traceSummaries.length === 0 && (
                    <div className={styles.emptyHint}>暂无 Trace。执行一次聊天、RAG 或任务后会出现在这里。</div>
                  )}
                </div>
                {traceSummaries.length > 0 && (
                  <div className={styles.traceDetailCard}>
                    <div className={styles.traceDetailHeader}>
                      <div className={styles.routeTitle}>Trace 详情</div>
                      <div className={styles.routeHint}>
                        {activeTraceId ? `当前 Trace：${activeTraceId}` : '请选择一条 Trace'}
                      </div>
                    </div>
                    {isTraceDetailLoading ? (
                      <div className={styles.emptyHint}>正在加载 Trace 详情...</div>
                    ) : activeTraceEvents.length > 0 ? (
                      <>
                        <div className={styles.traceInsightGrid}>
                          <div className={styles.metricCard}>
                            <div className={styles.metricLabel}>执行状态</div>
                            <div
                              className={`${styles.metricValue} ${
                                activeTraceInsight.status === 'error'
                                  ? styles.traceStatusError
                                  : activeTraceInsight.status === 'success'
                                    ? styles.traceStatusSuccess
                                    : styles.traceStatusRunning
                              }`}
                            >
                              {activeTraceInsight.statusText}
                            </div>
                          </div>
                          <div className={styles.metricCard}>
                            <div className={styles.metricLabel}>总耗时</div>
                            <div className={styles.metricValue}>
                              {activeTraceInsight.totalDurationMs !== null
                                ? `${activeTraceInsight.totalDurationMs} ms`
                                : '—'}
                            </div>
                          </div>
                          <div className={styles.metricCard}>
                            <div className={styles.metricLabel}>涉及模型</div>
                            <div className={styles.metricValue}>
                              {activeTraceInsight.models.join('、') || '无'}
                            </div>
                          </div>
                          <div className={styles.metricCard}>
                            <div className={styles.metricLabel}>涉及工具</div>
                            <div className={styles.metricValue}>
                              {activeTraceInsight.tools.join('、') || '无'}
                            </div>
                          </div>
                        </div>
                        <div className={styles.traceSummaryCard}>
                          <div className={styles.traceSummaryRow}>
                            <span className={styles.metricLabel}>开始时间</span>
                            <span className={styles.metricValue}>
                              {activeTraceInsight.startedAt
                                ? new Date(activeTraceInsight.startedAt).toLocaleString('zh-CN')
                                : '—'}
                            </span>
                          </div>
                          <div className={styles.traceSummaryRow}>
                            <span className={styles.metricLabel}>结束时间</span>
                            <span className={styles.metricValue}>
                              {activeTraceInsight.finishedAt
                                ? new Date(activeTraceInsight.finishedAt).toLocaleString('zh-CN')
                                : '—'}
                            </span>
                          </div>
                          <div className={styles.traceSummaryRow}>
                            <span className={styles.metricLabel}>消息数</span>
                            <span className={styles.metricValue}>
                              {activeTraceInsight.messageCount ?? '—'}
                            </span>
                          </div>
                          <div className={styles.traceSummaryRow}>
                            <span className={styles.metricLabel}>工具数</span>
                            <span className={styles.metricValue}>
                              {activeTraceInsight.toolCount}
                            </span>
                          </div>
                          {activeTraceInsight.lastError && (
                            <div className={styles.traceErrorBanner}>
                              最近错误：{activeTraceInsight.lastError}
                            </div>
                          )}
                        </div>
                        <div className={styles.traceEventSectionTitle}>原始事件</div>
                        <div className={styles.traceEventList}>
                          {activeTraceEvents.map((event, index) => (
                            <div
                              key={`${event.traceId}-${event.type}-${event.at}-${index}`}
                              className={styles.traceEventItem}
                            >
                              <div className={styles.traceEventTop}>
                                <span className={styles.traceEventType}>{event.type}</span>
                                <span className={styles.traceEventTime}>
                                  {new Date(event.at).toLocaleString('zh-CN')}
                                </span>
                              </div>
                              <div className={styles.traceEventTitle}>
                                {formatTraceEventTitle(event)}
                              </div>
                              <pre className={styles.traceEventDetail}>
                                {formatTraceEventDetail(event)}
                              </pre>
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className={styles.emptyHint}>当前 Trace 暂无可展示的事件详情。</div>
                    )}
                  </div>
                )}
              </div>
            )}
                </div>

              </div>
            </div>
          </div>
        ) : (
          <div className={desk.split}>
            <div className={desk.chat}>
              {activeProject ? <ProjectWorkbench key={activeProject.id} project={activeProject} conversationTitle={activeConversation?.title} action={workspaceToggle} onEdit={() => setEditingProject(activeProject)}>{chatContent}</ProjectWorkbench> : chatContent}
            </div>
            {workbenchOpen && <Workbench
              key={JSON.stringify([activeId, activeProject?.root])}
              project={activeProject}
              messages={activeConversation?.messages ?? []}
              busy={activeIsLoading}
              onClose={() => {
                setPreviewTarget(null)
                setWorkbenchOpen(false)
                requestAnimationFrame(() => workspace.current?.querySelector<HTMLButtonElement>('[data-open-workbench]')?.focus())
              }}
              preview={previewTarget?.conversationId === activeId ? previewTarget : null}
            />}
          </div>
        )}
      </div>
    </div>
  )
}

export default App
