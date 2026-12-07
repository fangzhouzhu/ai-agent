import React, { useState, useEffect, useCallback, useRef } from 'react'
import Sidebar from './components/Sidebar'
import ConversationSearch from './components/ConversationSearch'
import AppIcon from './components/AppIcon'
import ProjectWorkbench from './components/ProjectWorkbench'
import type { Project } from '../../preload'
import { useMemo } from 'react'
import ChatArea from './components/ChatArea'
import InputBar from './components/InputBar'
import KnowledgeBasePanel from './components/KnowledgeBase'
import SkillsPanel from './components/SkillsPanel'
import TaskPanel from './components/TaskPanel'
import WechatBotPanel from './components/WechatBotPanel'
import CustomSelect from './components/CustomSelect'
import ModelSettings from './components/ModelSettings'
import WorkspacePermissions from './components/WorkspacePermissions'
import { loadSettingsResources, type SettingsResource } from './settingsLoader'
import { prepareModelSettings, validateOnlineConnection } from './modelSettings'
import type { ModelProvider, RouteModelConfig, SavedOnlineProfile, OnlineProviderConfig, ModelRouteConfig } from './modelSettings'
import { useAppDialog } from './components/AppDialogProvider'
import type { ImageAttachment, RagFileMeta, Task } from '../../preload/index'

import {
  type Conversation,
  type ConvMeta,
  type Message,
  createConversation,
  createMessage,
  generateTitle,
  toStoredMessage,
} from './types/conversation'
import { v4 as uuidv4 } from 'uuid'
import styles from './App.module.css'

const TITLE_BAR_BACKGROUND = '#f7f7f8'
const SETTINGS_GROUP_IDS: Record<string, string[]> = { models: ['models', 'config'], wechat: ['wechat'], skills: ['skills'], tools: ['tools'], diagnostics: ['traces', 'logs'] }

const TitleBar: React.FC<{ collapsed: boolean; onToggle: () => void }> = ({ collapsed, onToggle }) => (
  <>
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      height: '40px',
      background: TITLE_BAR_BACKGROUND,
      display: 'flex',
      alignItems: 'center',
      zIndex: 9999,
      boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.9)',
      userSelect: 'none',
      WebkitAppRegion: 'drag',
    } as React.CSSProperties & { WebkitAppRegion: 'drag' }} />
    <button className={styles.windowSidebarToggle} onClick={onToggle} aria-label={collapsed ? '展开侧栏' : '收起侧栏'} title={collapsed ? '展开侧栏' : '收起侧栏'} aria-expanded={!collapsed} aria-controls="sidebar-navigation">
      <AppIcon name="sidebar" size={19} />
    </button>
  </>
)

const TASK_MODEL_INFO = {
  model: 'Task Runner',
  scene: '后台任务',
} as const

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

function getAgentModeLabel(mode: AgentMode): string {
  if (mode === 'general') return '通用助手'
  if (mode === 'workflow') return '流程助手'
  return '专业助手'
}

const agentModeDescriptions: Record<
  AgentMode,
  {
    title: string
    description: string
    example: string
  }
> = {
  domain: {
    title: '专业助手',
    description: '适合固定专业场景，强调身份、知识边界和回答口径。',
    example: '例如 HR、法务、财务、产品顾问。',
  },
  workflow: {
    title: '流程助手',
    description: '适合有明确步骤的任务，强调按流程推进、检查和交付结果。',
    example: '例如面试流程、入职办理、周报生成、数据整理。',
  },
  general: {
    title: '通用助手',
    description: '适合日常聊天和泛问答，不强绑定某个专业角色或固定流程。',
    example: '例如日常咨询、灵感发散、普通问答。',
  },
}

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

const GENERAL_AGENT_ID = 'general-assistant'

function isLockedAgent(agent: Pick<AgentProfile, 'id' | 'isDefault'>): boolean {
  return agent.id === GENERAL_AGENT_ID || Boolean(agent.isDefault)
}

type ApiTestState = {
  status: 'idle' | 'testing' | 'success' | 'error'
  message: string
  models: string[]
  latencyMs?: number
  balanceInfo?: string
  testedAt?: number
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

type ToolPolicy = {
  name: string
  displayName: string
  risk: Array<'read' | 'write' | 'delete' | 'network' | 'system'>
  requiresConfirmation: boolean
  description: string
}

const riskLabelZh: Record<string, string> = {
  read: '读取',
  write: '写入',
  delete: '删除',
  network: '网络',
  system: '系统',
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
  onlineProfiles?: SavedOnlineProfile[]
  activeOnlineProfileId?: string | null
} | null): ModelRouteConfig {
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
    onlineProfiles: config?.onlineProfiles ?? [],
    activeOnlineProfileId: config?.activeOnlineProfileId ?? null,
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
    onlineProfiles: config.onlineProfiles,
    activeOnlineProfileId: config.activeOnlineProfileId,
  }
}

const onlineProviderPresets: Record<string, string> = {
  OpenAI: 'https://api.openai.com/v1',
  DeepSeek: 'https://api.deepseek.com/v1',
  Moonshot: 'https://api.moonshot.cn/v1',
  SiliconFlow: 'https://api.siliconflow.cn/v1',
  '智谱 AI': 'https://open.bigmodel.cn/api/paas/v4',
  OpenRouter: 'https://openrouter.ai/api/v1',
  Custom: '',
}

const providerModelPresets: Record<string, string[]> = {
  OpenAI: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1'],
  DeepSeek: ['deepseek-chat', 'deepseek-reasoner'],
  Moonshot: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
  SiliconFlow: ['Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-V3'],
  '智谱 AI': ['glm-4-flash', 'glm-4-plus', 'glm-4-air', 'glm-4-airx', 'glm-4v-flash', 'glm-4.7-flash'],
  OpenRouter: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-sonnet', 'google/gemini-2.0-flash-001'],
  Custom: [],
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

function createEmptyAgent(): AgentProfile {
  const now = Date.now()
  return {
    id: uuidv4(),
    name: '',
    description: '',
    systemPrompt: '',
    mode: 'domain',
    knowledge: {
      defaultKbIds: [],
      ragOnly: false,
      minScore: 0.6,
      topK: 6,
      fallbackToChat: true,
      citationRequired: false,
    },
    tools: {
      enabledToolNames: [],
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
    skills: [],
    createdAt: now,
    updatedAt: now,
  }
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

const App: React.FC = () => {
  const { confirm } = useAppDialog()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [loadingConversationIds, setLoadingConversationIds] = useState<string[]>([])
  const loadingConversationIdsRef = useRef<Set<string>>(new Set())
  const [ragFiles, setRagFiles] = useState<RagFileMeta[]>([])
  const [hideQueuedRagFiles, setHideQueuedRagFiles] = useState(false)
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([])
  const [isRagProcessing, setIsRagProcessing] = useState(false)
  const [ragStatusText, setRagStatusText] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [modelConfig, setModelConfig] = useState<ModelRouteConfig>(defaultModelConfig)
  const [draftModelConfig, setDraftModelConfig] = useState<ModelRouteConfig>(defaultModelConfig)
  const [agents, setAgents] = useState<AgentProfile[]>([])
  const [agentEditorDraft, setAgentEditorDraft] = useState<AgentProfile | null>(null)
  const [agentToolOptions, setAgentToolOptions] = useState<ToolPolicy[]>([])
  const [agentToolLoadError, setAgentToolLoadError] = useState('')
  const [showAgentModal, setShowAgentModal] = useState(false)
  useEffect(() => {
    if (!showAgentModal) return
    let active = true
    setAgentToolLoadError('')
    window.electronAPI.listToolPolicies().then(policies => {
      if (active) setAgentToolOptions(policies)
    }).catch(() => {
      if (active) setAgentToolLoadError('工具列表加载失败，请关闭后重新打开。已有权限不会被清空。')
    })
    return () => { active = false }
  }, [showAgentModal])
  const [agentModalMode, setAgentModalMode] = useState<'new' | 'edit'>('new')
  const [activeAgentMenuId, setActiveAgentMenuId] = useState<string | null>(null)
  const [agentKbPickerOpen, setAgentKbPickerOpen] = useState(false)
  const [agentKbSearch, setAgentKbSearch] = useState('')
  const [agentModeInfoOpen, setAgentModeInfoOpen] = useState(false)
  const [agentModeInfoPosition, setAgentModeInfoPosition] = useState({ top: 0, left: 0 })
  const [pendingAgentId, setPendingAgentId] = useState<string | null>(null)
  const [wechatBotConfig, setWechatBotConfig] = useState<WechatBotConfig>(defaultWechatBotConfig)
  const [draftWechatBotConfig, setDraftWechatBotConfig] = useState<WechatBotConfig>(defaultWechatBotConfig)
  const [showModelConfig, setShowModelConfig] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'models' | 'wechat' | 'skills' | 'resources' | 'tools' | 'diagnostics'>('models')
  const [draftSkills, setDraftSkills] = useState<SkillConfig[]>([])
  const [skillEditorDraft, setSkillEditorDraft] = useState<SkillConfig | null>(null)
  const [skillEditorMode, setSkillEditorMode] = useState<'new' | 'edit' | null>(null)
  const [skillEditorSessionId, setSkillEditorSessionId] = useState(() => uuidv4())
  const [toolPolicies, setToolPolicies] = useState<ToolPolicy[]>([])
  const [draftToolPolicies, setDraftToolPolicies] = useState<Record<string, boolean>>({})
  const [isSavingToolPolicies, setIsSavingToolPolicies] = useState(false)
  const [traceSummaries, setTraceSummaries] = useState<TraceSummary[]>([])
  const [activeTraceId, setActiveTraceId] = useState<string | null>(null)
  const [activeTraceEvents, setActiveTraceEvents] = useState<TraceEvent[]>([])
  const [isTraceDetailLoading, setIsTraceDetailLoading] = useState(false)
  const [diagnosticLogInfo, setDiagnosticLogInfo] = useState<DiagnosticLogInfo>({
    directory: '',
    currentFile: '',
  })
  const [isBackupBusy, setIsBackupBusy] = useState(false)
  const [activeSkillId, setActiveSkillId] = useState<string | null>(null)
  const [isSavingModelConfig, setIsSavingModelConfig] = useState(false)
  const [modelSaveError, setModelSaveError] = useState('')
  const [settingsLoadErrors, setSettingsLoadErrors] = useState<Record<string, string>>({})
  const [settingsLoading, setSettingsLoading] = useState<Record<string, boolean>>({})
  const settingsLoadVersions = useRef<Record<string, number>>({})
  const settingsErrorsRef = useRef(settingsLoadErrors)
  settingsErrorsRef.current = settingsLoadErrors
  const currentSettingsErrors = Object.entries(settingsLoadErrors).filter(([id]) => SETTINGS_GROUP_IDS[settingsTab]?.includes(id))
  const currentSettingsLoading = SETTINGS_GROUP_IDS[settingsTab]?.some(id => settingsLoading[id]) ?? false
  const loadedSettingsTabs = useRef(new Set<string>())
  const apiTestRequestRef = useRef(0)
  const apiTestConfigRef = useRef('')
  apiTestConfigRef.current = JSON.stringify([draftModelConfig.online.provider, draftModelConfig.online.baseUrl, draftModelConfig.online.apiKey, draftModelConfig.activeOnlineProfileId, draftModelConfig.chat])
  const [apiTestState, setApiTestState] = useState<ApiTestState>({
    status: 'idle',
    message: '',
    models: [],
  })
  const [botBindState, setBotBindState] = useState<BotBindState>({
    status: 'idle',
    message: '',
  })
  const [ragContextId, setRagContextId] = useState(() => uuidv4())
  const [currentView, setCurrentView] = useState<'chat' | 'task' | 'agents' | 'kb' | 'skills' | 'wechat'>('chat')
  const [showSearch, setShowSearch] = useState(false)
  const [searchJump, setSearchJump] = useState<{ messageId: string; requestId: number } | null>(null)

  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('centibot-sidebar-collapsed') === 'true' }
    catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem('centibot-sidebar-collapsed', String(collapsed)) }
    catch { /* Keep the toggle usable when preference storage is unavailable. */ }
  }, [collapsed])

  const [projects, setProjects] = useState<Project[]>([])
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
  const agentKbPickerRef = useRef<HTMLDivElement | null>(null)
  const agentModeInfoRef = useRef<HTMLDivElement | null>(null)
  const agentModeInfoButtonRef = useRef<HTMLButtonElement | null>(null)
  const activeTraceInsight = useMemo(() => buildTraceInsight(activeTraceEvents), [activeTraceEvents])

  const refreshModelConfig = useCallback(async (group = 'all', failedOnly = false) => {
    const resources: SettingsResource[] = [
      { id: 'models', group: 'models', label: '本地模型', load: () => window.electronAPI.listModels(), apply: setModels },
      { id: 'config', group: 'models', label: '模型配置', load: () => window.electronAPI.getModelConfig(), apply: (saved) => {
        const next = normalizeModelConfig(saved)
        setModelConfig(next); setDraftModelConfig(next)
        setApiTestState({ status: 'idle', message: '', models: [] })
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
      { id: 'tools', group: 'tools', label: '工具权限', load: () => window.electronAPI.listToolPolicies(), apply: (policies: ToolPolicy[]) => {
        setToolPolicies(policies); setDraftToolPolicies(Object.fromEntries(policies.map(p => [p.name, p.requiresConfirmation])))
      } },
      { id: 'traces', group: 'diagnostics', label: '运行记录', load: () => window.electronAPI.diagnostics.listTraces(), apply: (traces: TraceSummary[]) => {
        setTraceSummaries(traces)
        setActiveTraceId(current => traces.some(trace => trace.traceId === current) ? current : traces[0]?.traceId ?? null)
      } },
      { id: 'logs', group: 'diagnostics', label: '日志信息', load: () => window.electronAPI.diagnostics.getLogInfo(), apply: setDiagnosticLogInfo },
      { id: 'agents', group: 'core', label: '智能体', load: () => window.electronAPI.agents.list(), apply: (saved: AgentProfile[]) => {
        setAgents(saved); setPendingAgentId(current => saved.some(agent => agent.id === current) ? current : null)
      } },
      { id: 'knowledge', group: 'core', label: '知识库', load: () => window.electronAPI.kb.list(), apply: setKnowledgeBases },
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

  useEffect(() => {
    if (!showModelConfig || loadedSettingsTabs.current.has(settingsTab)) return
    loadedSettingsTabs.current.add(settingsTab)
    void refreshModelConfig(settingsTab)
  }, [showModelConfig, settingsTab, refreshModelConfig])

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
      const [metas, activeIdStored, uploaded, tasks] = await Promise.all([
        window.electronAPI.storage.list(),
        window.electronAPI.storage.getActive(),
        window.electronAPI.rag.list(),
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

      setRagFiles(uploaded)
      ragFilesRef.current = uploaded
      setRunningTaskCount(tasks.filter((task) => task.status === 'running').length)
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
            message: '该操作需要你的确认后才能继续执行。',
            description: preview || JSON.stringify(input, null, 2) || policy?.description,
            confirmText: '确定',
            cancelText: '取消',
            tone: 'default',
          })

      controllers.delete(requestId)
      await window.electronAPI.respondToolApproval(requestId, approved)
    })

    return () => { remove(); removeCancelled(); controllers.forEach(controller => controller.abort()) }
  }, [confirm])

  useEffect(() => {
    const remove = window.electronAPI.task.onUpdate((task) => {
      window.electronAPI.task.list().then((list) => {
        setRunningTaskCount(list.filter((t) => t.status === 'running').length)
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

        changedConversations.forEach((conversation) => {
          const meta: ConvMeta = {
            id: conversation.id,
            title: conversation.title,
            agentProfileId: conversation.agentProfileId,
            projectId: conversation.projectId,
            createdAt: conversation.createdAt,
            updatedAt: conversation.updatedAt,
          }
          const messages = conversation.messages
            .filter((message) => !message.isStreaming)
            .map(toStoredMessage)
          window.electronAPI.storage.save(meta, messages)
        })
        return updated
      })
    })
    return remove
  }, [])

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

  // 切换到某个对话时懒加载消息
  useEffect(() => {
    if (!activeId) return
    const conv = conversations.find((c) => c.id === activeId)
    if (!conv || conv.loaded) return

    window.electronAPI.storage.load(activeId).then((storedMsgs) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeId
            ? { ...c, messages: storedMsgs as Message[], loaded: true }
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
  const pendingAgent = agents.find((agent) => agent.id === pendingAgentId) ?? null
  const selectableAgents = agents.filter((agent) => !isLockedAgent(agent))
  const currentAgentModeDescription = agentModeDescriptions[agentEditorDraft?.mode ?? 'domain']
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
  }, [])

  const cloneAgent = useCallback((agent: AgentProfile): AgentProfile => ({
    ...agent,
    knowledge: { ...agent.knowledge, defaultKbIds: [...agent.knowledge.defaultKbIds] },
    tools: { ...agent.tools, enabledToolNames: [...agent.tools.enabledToolNames] },
    models: { ...agent.models },
    memory: { ...agent.memory },
    skills: [...agent.skills],
  }), [])

  const toggleDraftKnowledgeBase = useCallback((kbId: string) => {
    setAgentEditorDraft((prev) => {
      if (!prev) return prev

      const exists = prev.knowledge.defaultKbIds.includes(kbId)
      return {
        ...prev,
        knowledge: {
          ...prev.knowledge,
          defaultKbIds: exists
            ? prev.knowledge.defaultKbIds.filter((id) => id !== kbId)
            : [...prev.knowledge.defaultKbIds, kbId],
        },
      }
    })
  }, [])

  const selectedKnowledgeBases = knowledgeBases.filter((kb) =>
    agentEditorDraft?.knowledge.defaultKbIds.includes(kb.id)
  )

  const filteredKnowledgeBases = useMemo(() => {
    const keyword = agentKbSearch.trim().toLowerCase()
    if (!keyword) return knowledgeBases

    return knowledgeBases.filter((kb) =>
      [kb.name, kb.description]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(keyword))
    )
  }, [agentKbSearch, knowledgeBases])

  useEffect(() => {
    if (!agentKbPickerOpen) return

    const handlePointerDown = (event: MouseEvent) => {
      if (!agentKbPickerRef.current?.contains(event.target as Node)) {
        setAgentKbPickerOpen(false)
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [agentKbPickerOpen])

  useEffect(() => {
    if (!agentModeInfoOpen) return

    const updatePosition = () => {
      const rect = agentModeInfoButtonRef.current?.getBoundingClientRect()
      if (!rect) return
      setAgentModeInfoPosition({
        top: rect.bottom + 10,
        left: Math.min(rect.left - 8, window.innerWidth - 300),
      })
    }

    updatePosition()

    const handlePointerDown = (event: MouseEvent) => {
      if (!agentModeInfoRef.current?.contains(event.target as Node)) {
        setAgentModeInfoOpen(false)
      }
    }

    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
      document.removeEventListener('mousedown', handlePointerDown)
    }
  }, [agentModeInfoOpen])

  useEffect(() => {
    if (!showAgentModal) {
      setAgentKbPickerOpen(false)
      setAgentKbSearch('')
      setAgentModeInfoOpen(false)
    }
  }, [showAgentModal])

  const persistAgent = useCallback(async (agent: AgentProfile) => {
    const saved = await window.electronAPI.agents.save(agent)
    setAgents((prev) => {
      const exists = prev.some((item) => item.id === saved.id)
      const next = exists ? prev.map((item) => item.id === saved.id ? saved : item) : [saved, ...prev]
      return next.sort((a, b) => b.updatedAt - a.updatedAt)
    })
    if (agentEditorDraft?.id === saved.id) {
      setAgentEditorDraft(cloneAgent(saved))
    }
    return saved
  }, [agentEditorDraft?.id, cloneAgent])

  const handleSelectConversationAgent = useCallback(async (agentId: string) => {
    const normalizedAgentId = agentId === GENERAL_AGENT_ID ? '' : agentId

    if (activeConversation && activeConversation.messages.length > 0) {
      return
    }

    if (!activeConversation) {
      setPendingAgentId(normalizedAgentId || null)
      return
    }

    const updatedConversation: Conversation = {
      ...activeConversation,
      agentProfileId: normalizedAgentId || null,
      updatedAt: Date.now(),
    }
    setConversations((prev) => prev.map((item) => item.id === updatedConversation.id ? updatedConversation : item))
    await window.electronAPI.storage.updateMeta({
      id: updatedConversation.id,
      title: updatedConversation.title,
      agentProfileId: updatedConversation.agentProfileId,
      projectId: updatedConversation.projectId,
      createdAt: updatedConversation.createdAt,
      updatedAt: updatedConversation.updatedAt,
    })
  }, [activeConversation])

  // 保存单条对话到磁盘
  const persistConversation = useCallback((conv: Conversation) => {
    const meta: ConvMeta = {
      id: conv.id,
      title: conv.title,
      agentProfileId: conv.agentProfileId,
      projectId: conv.projectId,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
    }
    const messages = conv.messages
      .filter((m) => !m.isStreaming)
      .map(toStoredMessage)
    return window.electronAPI.storage.save(meta, messages)
  }, [])

  // 新建对话
  const handleNew = useCallback(() => {
    setPendingAgentId(null)
    setPendingProjectId(null)
    setActiveId(null)
    setCurrentView('chat')
    setRagContextId(uuidv4())
    window.electronAPI.storage.setActive(null)
  }, [])

  // 切换对话
  const handleSelect = useCallback((id: string) => {
    setActiveId(id)
    setCurrentView('chat')
  }, [])

  // 删除对话
  const handleDelete = useCallback(
    (id: string) => {
      window.electronAPI.storage.delete(id)
      setConversations((prev) => prev.filter((c) => c.id !== id))
      if (activeId === id) {
        const remaining = conversations.filter((c) => c.id !== id)
        const nextId = remaining.length > 0 ? remaining[0].id : null
        setActiveId(nextId)
        if (nextId === null) window.electronAPI.storage.setActive(null)
      }
    },
    [activeId, conversations]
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
      projectId: updatedConversation.projectId,
      createdAt: updatedConversation.createdAt,
      updatedAt: updatedConversation.updatedAt,
    })
  }, [conversations])

  const updateOnlineConfig = useCallback((patch: Partial<OnlineProviderConfig>) => {
    if ('provider' in patch || 'baseUrl' in patch || 'apiKey' in patch) {
      setApiTestState({ status: 'idle', message: '', models: [] })
    }
    setDraftModelConfig((prev) => ({
      ...prev,
      online: {
        ...prev.online,
        ...patch,
      },
    }))
  }, [])

  const updateWechatBotConfig = useCallback((patch: Partial<WechatBotConfig>) => {
    setDraftWechatBotConfig((prev) => ({
      ...prev,
      ...patch,
    }))
    setBotBindState((prev) => ({
      ...prev,
      message: '',
    }))
  }, [])

  const applyOnlineProfile = useCallback((profileId: string) => {
    setDraftModelConfig((prev) => {
      const profile = prev.onlineProfiles.find((item) => item.id === profileId)
      if (!profile) return prev

      return {
        ...prev,
        activeOnlineProfileId: profile.id,
        online: {
          name: profile.name,
          provider: profile.provider,
          baseUrl: profile.baseUrl,
          apiKey: profile.apiKey,
        },
        chat: { provider: 'openai-compatible', model: profile.chatModel || profile.agentModel || profile.ragModel || providerModelPresets[profile.provider]?.[0] || '' },
        agent: { provider: 'openai-compatible', model: profile.chatModel || profile.agentModel || profile.ragModel || providerModelPresets[profile.provider]?.[0] || '' },
        rag: { provider: 'openai-compatible', model: profile.chatModel || profile.agentModel || profile.ragModel || providerModelPresets[profile.provider]?.[0] || '' },
      }
    })

    setApiTestState({
      status: 'idle',
      message: '',
      models: [],
    })
  }, [])

  const handleDeleteOnlineProfile = useCallback((profileId: string) => {
    setDraftModelConfig((prev) => {
      const remaining = prev.onlineProfiles.filter((item) => item.id !== profileId)
      if (prev.activeOnlineProfileId !== profileId) return { ...prev, onlineProfiles: remaining }
      const profile = remaining[0]
      const route: RouteModelConfig = profile
        ? { provider: 'openai-compatible', model: profile.chatModel || profile.agentModel || profile.ragModel || '' }
        : { provider: 'ollama', model: models.find((model) => !/embed/i.test(model)) || defaultModelConfig.chat.model }
      return {
        ...prev, onlineProfiles: remaining, activeOnlineProfileId: profile?.id ?? null,
        online: profile ? { name: profile.name, provider: profile.provider, baseUrl: profile.baseUrl, apiKey: profile.apiKey } : { ...defaultModelConfig.online, name: '' },
        chat: route, agent: { ...route }, rag: { ...route },
      }
    })
    setApiTestState({ status: 'idle', message: '', models: [] })
  }, [models])

  const handleResetOnlineDraft = useCallback(() => {
    const route: RouteModelConfig = { provider: 'openai-compatible', model: providerModelPresets.OpenAI[0] }
    setDraftModelConfig((prev) => ({
      ...prev, activeOnlineProfileId: null,
      online: { ...defaultModelConfig.online, name: '' },
      chat: route, agent: { ...route }, rag: { ...route },
    }))
    setApiTestState({ status: 'idle', message: '', models: [] })
  }, [])

  const updateDraftModel = useCallback((route: RouteModelConfig) => {
    setDraftModelConfig((prev) => ({ ...prev, chat: route, agent: { ...route }, rag: { ...route } }))
    setApiTestState((prev) => ({ ...prev, status: 'idle', message: '', latencyMs: undefined }))
  }, [])

  const updateDraftSkill = useCallback((skillId: string, patch: Partial<SkillConfig>) => {
    setSkillEditorDraft((prev) =>
      prev?.id === skillId
        ? {
            ...prev,
            ...patch,
            updatedAt: Date.now(),
          }
        : prev
    )
  }, [])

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

  const handleAddAgent = useCallback(() => {
    const nextAgent = createEmptyAgent()
    setAgentEditorDraft(nextAgent)
    setAgentModalMode('new')
    setShowAgentModal(true)
  }, [])

  const handleSelectAgentDraft = useCallback((agent: AgentProfile) => {
    if (isLockedAgent(agent)) {
      return
    }
    setAgentEditorDraft(cloneAgent(agent))
    setAgentModalMode('edit')
    setShowAgentModal(true)
  }, [cloneAgent])

  const handleSaveAgent = useCallback(async () => {
    if (!agentEditorDraft) return
    if (isLockedAgent(agentEditorDraft)) {
      window.alert('内置通用智能体不允许修改')
      return
    }
    if (!agentEditorDraft.name.trim()) {
      window.alert('请先填写智能体名称')
      return
    }
    const saved = await persistAgent({
      ...agentEditorDraft,
      name: agentEditorDraft.name.trim(),
      description: agentEditorDraft.description.trim(),
      systemPrompt: agentEditorDraft.systemPrompt.trim(),
    })
    setAgentEditorDraft(cloneAgent(saved))
    setShowAgentModal(false)
  }, [agentEditorDraft, cloneAgent, persistAgent])

  const handleDeleteAgent = useCallback(async (agentId: string) => {
    const target = agents.find((agent) => agent.id === agentId)
    if (target && isLockedAgent(target)) {
      window.alert('内置通用智能体不允许删除')
      return
    }
    const ok = await window.electronAPI.agents.delete(agentId)
    if (!ok) return
    setAgents((prev) => prev.filter((agent) => agent.id !== agentId))
    setConversations((prev) => prev.map((conv) => conv.agentProfileId === agentId ? { ...conv, agentProfileId: null } : conv))
    if (pendingAgentId === agentId) {
      setPendingAgentId(null)
    }
    setAgentEditorDraft(null)
    setShowAgentModal(false)
  }, [agents, pendingAgentId])

  useEffect(() => {
    if (!activeAgentMenuId) return

    const handlePointerDown = () => {
      setActiveAgentMenuId(null)
    }

    window.addEventListener('pointerdown', handlePointerDown)
    return () => window.removeEventListener('pointerdown', handlePointerDown)
  }, [activeAgentMenuId])

  const handleStartAgentChat = useCallback((agentId: string) => {
    setPendingAgentId(agentId === GENERAL_AGENT_ID ? null : agentId)
    setActiveId(null)
    setCurrentView('chat')
    setRagContextId(uuidv4())
    window.electronAPI.storage.setActive(null)
  }, [])

  const handleOpenModelConfig = useCallback(async (
    initialTab: 'models' | 'wechat' | 'skills' | 'resources' | 'tools' | 'diagnostics' = 'models',
  ) => {
    loadedSettingsTabs.current.clear()
    setModelSaveError('')
    setSettingsTab(initialTab)
    setShowModelConfig(true)
  }, [refreshModelConfig])

  const handleCloseSettings = useCallback(async () => {
    if (isSavingModelConfig) return false
    if (JSON.stringify(draftModelConfig) !== JSON.stringify(modelConfig) &&
      !await confirm({ message: '模型配置尚未保存，确定放弃修改并关闭？' })) return false
    apiTestRequestRef.current += 1
    setShowModelConfig(false)
    return true
  }, [draftModelConfig, modelConfig, confirm, isSavingModelConfig])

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

    if (!currentDraft.name.trim()) {
      window.alert('请先填写技能名称')
      return
    }

    if (!currentDraft.systemPrompt.trim()) {
      window.alert('请先填写自定义提示词')
      return
    }

    const duplicateName = draftSkills.find(
      (skill) =>
        skill.id !== currentDraft.id &&
        skill.name.trim() === currentDraft.name.trim(),
    )
    if (duplicateName) {
      window.alert('技能名称不能重复')
      return
    }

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
    setSkillEditorDraft(savedActive ? { ...savedActive, keywords: [...savedActive.keywords] } : null)
    setSkillEditorMode(savedActive ? 'edit' : null)
    setSkillEditorSessionId(uuidv4())
  }, [draftSkills, readSkillEditorDraft, skillEditorMode])

  const handleInlineRouteUpdate = useCallback(
    async (_key: 'chat' | 'agent' | 'rag', patch: Partial<RouteModelConfig>) => {
      const nextConfig: ModelRouteConfig = {
        ...modelConfig,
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
    async (profileId: string) => {
      const profile = modelConfig.onlineProfiles.find((item) => item.id === profileId)
      if (!profile) return

      const nextConfig: ModelRouteConfig = {
        ...modelConfig,
        activeOnlineProfileId: profile.id,
        online: {
          name: profile.name,
          provider: profile.provider,
          baseUrl: profile.baseUrl,
          apiKey: profile.apiKey,
        },
        chat: {
          provider: 'openai-compatible',
          model:
            profile.chatModel ||
            profile.agentModel ||
            profile.ragModel ||
            modelConfig.chat.model,
        },
        agent: {
          provider: 'openai-compatible',
          model:
            profile.chatModel ||
            profile.agentModel ||
            profile.ragModel ||
            modelConfig.chat.model,
        },
        rag: {
          provider: 'openai-compatible',
          model:
            profile.chatModel ||
            profile.agentModel ||
            profile.ragModel ||
            modelConfig.chat.model,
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

  const handleSaveToolPolicies = useCallback(async () => {
    setIsSavingToolPolicies(true)
    try {
      setModelSaveError('')
      const updated = await window.electronAPI.updateToolPolicies(draftToolPolicies)
      setToolPolicies(updated)
      setDraftToolPolicies(Object.fromEntries(updated.map((p) => [p.name, p.requiresConfirmation])))
    } catch (error) {
      setModelSaveError(`权限保存失败：${error instanceof Error ? error.message : '请重试'}`)
    } finally {
      setIsSavingToolPolicies(false)
    }
  }, [draftToolPolicies])

  const isToolPolicyDirty = toolPolicies.some(
    (policy) => (draftToolPolicies[policy.name] ?? policy.requiresConfirmation) !== policy.requiresConfirmation
  )

  const handleSaveModelConfig = useCallback(async () => {
    let configToSave: ModelRouteConfig
    try {
      configToSave = settingsTab === 'models'
        ? prepareModelSettings(draftModelConfig, uuidv4(), apiTestState.models)
        : draftModelConfig
    } catch (error) {
      setModelSaveError(error instanceof Error ? error.message : '配置有误，请检查后重试。')
      return
    }

    if (settingsTab === 'models') {
      setIsSavingModelConfig(true)
      setModelSaveError('')
      try {
        const saved = await window.electronAPI.saveModelConfig(toSettingsPayload(configToSave))
        const next = normalizeModelConfig(saved)
        setModelConfig(next)
        setDraftModelConfig(next)
        setShowModelConfig(false)
      } catch (error) {
        setModelSaveError(error instanceof Error ? error.message : '保存失败，请重试。')
      } finally {
        setIsSavingModelConfig(false)
      }
      return
    }

    if (settingsTab === 'skills') { await handleSaveSkills(); return }
    if (settingsTab !== 'wechat') { setShowModelConfig(false); return }
    setIsSavingModelConfig(true)
    setModelSaveError('')
    try {
      const next = normalizeWechatBotConfig(await window.electronAPI.saveWechatBotSettings(draftWechatBotConfig))
      setWechatBotConfig(next); setDraftWechatBotConfig(next)
      setShowModelConfig(false)
    } catch (error) { setModelSaveError(error instanceof Error ? error.message : '保存失败，请重试。') }
    finally { setIsSavingModelConfig(false) }
  }, [draftModelConfig, draftWechatBotConfig, settingsTab, apiTestState.models, handleSaveSkills])

  const handleTestOnlineApi = useCallback(async () => {
    const validationError = validateOnlineConnection(draftModelConfig.online)
    if (validationError || !draftModelConfig.chat.model.trim()) {
      setApiTestState({ status: 'error', message: validationError || '请先填写默认模型。', models: [] })
      return
    }
    const requestId = ++apiTestRequestRef.current
    const snapshot = apiTestConfigRef.current
    const testModel =
      [draftModelConfig.chat, draftModelConfig.agent, draftModelConfig.rag].find(
        (route) => route.provider === 'openai-compatible' && route.model.trim()
      )?.model || draftModelConfig.chat.model

    setApiTestState({
      status: 'testing',
      message: '正在测试在线 API 连通性...',
      models: [],
    })

    try {
      const result = await window.electronAPI.testOnlineApi(draftModelConfig.online, testModel)
      if (requestId !== apiTestRequestRef.current || snapshot !== apiTestConfigRef.current) return
      const fetchedModels = result.models ?? []
      setApiTestState({
        status: result.ok ? 'success' : 'error',
        message: result.message,
        models: fetchedModels,
        latencyMs: result.latencyMs,
        balanceInfo: result.balanceInfo,
        testedAt: result.testedAt,
      })
      // API Test 成功且有模型列表时，将其缓存到当前激活的预设中
      if (result.ok && fetchedModels.length > 0) {
        setDraftModelConfig((prev) => {
          const activeProfileId = prev.activeOnlineProfileId
          if (!activeProfileId) return prev
          return {
            ...prev,
            onlineProfiles: prev.onlineProfiles.map((p) =>
              p.id === activeProfileId ? { ...p, models: fetchedModels } : p
            ),
          }
        })
      }
    } catch (error) {
      if (requestId !== apiTestRequestRef.current || snapshot !== apiTestConfigRef.current) return
      setApiTestState({
        status: 'error',
        message: error instanceof Error ? error.message : 'API 测试失败',
        models: [],
        testedAt: Date.now(),
      })
    }
  }, [draftModelConfig])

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
    if (!showModelConfig || settingsTab !== 'wechat') return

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

      if (status.status !== 'bound') {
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
  }, [applyWechatBotStatus, showModelConfig, settingsTab])

  const selectableModels = models.filter((model) => !/embed/i.test(model))
  const hasEmbeddingModel = models.some((model) => /nomic-embed-text/i.test(model))
  const activeOnlineProfile =
    draftModelConfig.onlineProfiles.find(
      (item) => item.id === draftModelConfig.activeOnlineProfileId
    ) ?? null
  const onlineModelCandidates = Array.from(
    new Set(
      [
        // 优先使用当前激活预设中已缓存的模型列表（由 API Test 自动获取并持久化）
        ...((activeOnlineProfile?.provider === draftModelConfig.online.provider
          && activeOnlineProfile?.baseUrl === draftModelConfig.online.baseUrl
          && activeOnlineProfile?.apiKey === draftModelConfig.online.apiKey ? activeOnlineProfile?.models : undefined)
          ?? providerModelPresets[draftModelConfig.online.provider] ?? []),
        // 本次 API Test 临时返回的模型（未保存预设时也能使用）
        ...apiTestState.models,
        // 各预设中手动保存的模型名
        ...draftModelConfig.onlineProfiles
          .filter((profile) => profile.provider === draftModelConfig.online.provider)
          .flatMap((profile) =>
            [profile.chatModel, profile.agentModel, profile.ragModel].filter(
              (model): model is string => Boolean(model)
            )
          ),
      ].filter((model): model is string => Boolean(model))
    )
  )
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
    setRagStatusText('正在准备上传并分析文档...')

    try {
      const uploaded = await window.electronAPI.rag.pickFiles()
      if (uploaded.length === 0) {
        setIsRagProcessing(false)
        setRagStatusText('')
        return
      }
      setRagContextId(uuidv4())
      setHideQueuedRagFiles(false)
      setRagFiles((prev) => {
        const merged = new Map(prev.map((file) => [file.id, file]))
        uploaded.forEach((file) => merged.set(file.id, file))
        const nextFiles = [...merged.values()].sort((a, b) => b.uploadedAt - a.uploadedAt)
        ragFilesRef.current = nextFiles
        return nextFiles
      })
      setIsRagProcessing(false)
      setRagStatusText('文档分析完成，可以开始提问。')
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
        setHideQueuedRagFiles(false)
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

  const handleEditUserMessage = useCallback(
    (messageId: string, content: string) => {
      if (!activeId) return
      setConversations((prev) => {
        const updated = prev.map((c) => {
          if (c.id !== activeId) return c
          const nextTitle =
            c.messages.find((m) => m.role === 'user')?.id === messageId
              ? generateTitle(content)
              : c.title
          return {
            ...c,
            title: nextTitle,
            messages: c.messages.map((m) =>
              m.id === messageId ? { ...m, content } : m
            ),
            updatedAt: Date.now(),
          }
        })
        const updatedConv = updated.find((c) => c.id === activeId)
        if (updatedConv) persistConversation(updatedConv)
        return updated
      })
    },
    [activeId, persistConversation]
  )

  const handleDeleteMessage = useCallback(
    async (messageId: string) => {
      if (!activeId) return
      const targetConv = conversations.find((c) => c.id === activeId)
      const targetMessage = targetConv?.messages.find((message) => message.id === messageId)
      if (!targetMessage) return

      const confirmed = await confirm({
        message: targetMessage.role === 'user' ? '确定删除这条个人消息吗？' : '确定删除这条 AI 回复吗？',
        description: '删除后将从当前对话中移除，且无法恢复。',
        tone: 'danger',
      })
      if (!confirmed) return

      setConversations((prev) => {
        const updated = prev.map((c) => {
          if (c.id !== activeId) return c
          const nextMessages = c.messages.filter((m) => m.id !== messageId)
          const firstUser = nextMessages.find((m) => m.role === 'user')
          return {
            ...c,
            title: firstUser ? generateTitle(firstUser.content) : '新对话',
            messages: nextMessages,
            updatedAt: Date.now(),
          }
        })
        const updatedConv = updated.find((c) => c.id === activeId)
        if (updatedConv) persistConversation(updatedConv)
        return updated
      })
    },
    [activeId, confirm, conversations, persistConversation]
  )

  const handleRegenerateMessage = useCallback(
    async (messageId: string) => {
      if (activeIsLoading || isRagProcessing || !activeId) return

      const convId = activeId
      const targetConv = conversations.find((c) => c.id === convId)
      if (!targetConv) return

      const aiIndex = targetConv.messages.findIndex(
        (m) => m.id === messageId && m.role === 'assistant'
      )
      if (aiIndex < 0) return

      let userIndex = -1
      for (let i = aiIndex - 1; i >= 0; i--) {
        if (targetConv.messages[i].role === 'user') {
          userIndex = i
          break
        }
      }
      if (userIndex < 0) return

      const userMsg = targetConv.messages[userIndex]
      const targetRagContextId = targetConv.messages[aiIndex].ragContextId
      const baseMessages = targetRagContextId
        ? targetConv.messages.filter(
            (m, idx) => idx <= userIndex && m.ragContextId === targetRagContextId
          )
        : targetConv.messages.slice(0, userIndex + 1)
      const history = baseMessages.slice(0, -1).map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
        attachments: m.attachments,
      }))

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
                      ? { ...m, toolCalls: [...(m.toolCalls ?? []), { toolName, input }] }
                      : m
                  ),
                }
              : c
          )
        )
      })

      const removeToolResult = window.electronAPI.onToolResult(({ conversationId, toolName, result }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId
                      ? { ...m, toolResults: [...(m.toolResults ?? []), { toolName, result }] }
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

      const removeAttachments = window.electronAPI.onAttachments(({ conversationId, attachments }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId ? { ...m, attachments } : m
                  ),
                }
              : c
          )
        )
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
      const removeError = window.electronAPI.onError(({ conversationId, error }) =>
        conversationId === convId
          ? finalize({ content: `错误：${error}`, isError: true })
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
        await persistConversation({ ...targetConv, messages: baseMessages })
        await window.electronAPI.sendMessage(
          history,
          userMsg.content,
          convId,
          // 仅在显式开启 forceAgent 时强制走 Agent，避免简单问答因智能体类型被误送入工具链路。
          Boolean(activeConversationAgent?.models.forceAgent),
          ragFilesRef.current.map((file) => file.id),
          userMsg.attachments ?? [],
          buildKnowledgeOptions(activeConversationAgent),
        )
      } catch (error) {
        finalize({
          content: `错误：${error instanceof Error ? error.message : '发送失败'}`,
          isError: true,
        })
      }
    },
    [activeConversationAgent, activeIsLoading, buildKnowledgeOptions, isRagProcessing, activeId, conversations, persistConversation, enqueueToken, flushAllQueuedTokens, resetTokenBuffer, markConversationLoading, clearConversationLoading]
  )

  // 发送消息
  const handleSend = useCallback(
    async (
      text: string,
      mode: 'chat' | 'task',
      attachments: ImageAttachment[] = [],
      documentAttachments: RagFileMeta[] = []
    ) => {
      if (isRagProcessing) return
      if (documentAttachments.length > 0) {
        setHideQueuedRagFiles(true)
      }

      let convId = activeId
      if (convId && isConversationLoading(convId)) return
      let targetConv = conversations.find((c) => c.id === convId)
      if (!convId) {
        const conv = { ...createConversation(pendingProjectId ? null : pendingAgent?.id ?? null), projectId: pendingProjectId }
        targetConv = conv
        setConversations((prev) => [conv, ...prev])
        setActiveId(conv.id)
        convId = conv.id
      }

      if (!convId || !targetConv) return

      if (mode === 'task' && !targetConv.projectId) {
        const userMsg = createMessage('user', text, attachments, documentAttachments)
        const isFirstMsg = targetConv.messages.length === 0
        const newTitle = isFirstMsg ? generateTitle(text) : targetConv.title

        try {
          const taskId = await window.electronAPI.task.create(text, targetConv.agentProfileId)
          const task = (await window.electronAPI.task.get(taskId)) ?? createPendingTaskSnapshot(taskId, text)
          setActiveTaskId(taskId)
          setCurrentView('task')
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

      const history = (targetConv?.messages ?? [])
        .filter((m) => (!activeRagContextId ? true : m.ragContextId === activeRagContextId))
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
          attachments: m.attachments,
        }))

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
                      ? { ...m, toolCalls: [...(m.toolCalls ?? []), { toolName, input }] }
                      : m
                  ),
                }
              : c
          )
        )
      })

      const removeToolResult = window.electronAPI.onToolResult(({ conversationId, toolName, result }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId
                      ? { ...m, toolResults: [...(m.toolResults ?? []), { toolName, result }] }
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

      const removeAttachments = window.electronAPI.onAttachments(({ conversationId, attachments }) => {
        if (conversationId !== convId) return
        if (streamingMsgIdRef.current[convId] !== aiMsgId) return
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === aiMsgId ? { ...m, attachments } : m
                  ),
                }
              : c
          )
        )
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

      const removeError = window.electronAPI.onError(({ conversationId, error }) =>
        conversationId === convId
          ? finalize({ content: `错误：${error}`, isError: true })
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
        await persistConversation({ ...targetConv, title: newTitle, messages: [...targetConv.messages, userMsg] })
        await window.electronAPI.sendMessage(
          history,
          text,
          convId,
          Boolean(
            (targetConv?.agentProfileId
              ? agents.find((agent) => agent.id === targetConv?.agentProfileId)
              : pendingAgent)?.models.forceAgent
          ),
          documentAttachments.map((file) => file.id),
          userMsg.attachments ?? [],
          buildKnowledgeOptions(
            (targetConv?.agentProfileId
              ? agents.find((agent) => agent.id === targetConv?.agentProfileId)
              : pendingAgent) ?? null
          ),
        )
      } catch (error) {
        finalize({
          content: `错误：${error instanceof Error ? error.message : '发送失败'}`,
          isError: true,
        })
      }
    },
    [agents, buildKnowledgeOptions, isRagProcessing, activeId, conversations, ragContextId, pendingAgent, pendingProjectId, persistConversation, enqueueToken, flushAllQueuedTokens, resetTokenBuffer, isConversationLoading, markConversationLoading, clearConversationLoading]
  )

  const selectProject = async (id: string) => {
    setPendingProjectId(id); setPendingAgentId(null); setActiveId(null); setCurrentView('chat')
    setRagContextId(uuidv4()); await window.electronAPI.storage.setActive(null)
  }
  const openProject = async () => {
    try {
      const project = await window.electronAPI.projects.pick()
      if (!project) return
      setProjects(await window.electronAPI.projects.list()); setProjectError('')
      setPendingProjectId(project.id); setPendingAgentId(null); setActiveId(null); setCurrentView('chat')
      setRagContextId(uuidv4()); await window.electronAPI.storage.setActive(null)
    } catch (e) { setProjectError(String(e)) }
  }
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

  const chatContent = (
    <>
      {!activeProject && <div className={`${styles.topbar} conversation-header`}>
        <span className={styles.convTitle}>{activeConversation?.title ?? '新对话'}</span>
        <div className={styles.agentPillRow}>
          <span className={styles.chatModePill}>
            {activeConversationAgent && !isLockedAgent(activeConversationAgent) ? getAgentModeLabel(activeConversationAgent.mode) : '通用助手'}
          </span>
          {activeConversationAgent && !isLockedAgent(activeConversationAgent) && <span className={styles.agentPill}>{activeConversationAgent.name}</span>}
        </div>
      </div>}

      <ChatArea
        jumpTarget={searchJump}
        onJumpHandled={() => setSearchJump(null)}
        projectMode={Boolean(activeProject)}
        messages={activeConversation?.messages ?? []}
        isLoading={activeIsLoading || (activeConversation !== null && !activeConversation.loaded)}
        onCopyMessage={handleCopyMessage}
        onEditUserMessage={handleEditUserMessage}
        onDeleteMessage={handleDeleteMessage}
        onRegenerateMessage={handleRegenerateMessage}
      />

      <InputBar
        projectMode={Boolean(activeProject)}
        onSend={handleSend}
        onAbort={handleAbort}
        isLoading={activeIsLoading}
        isRagProcessing={isRagProcessing}
        ragStatusText={ragStatusText}
        ragFiles={ragFiles}
        hideRagFiles={hideQueuedRagFiles}
        onPickFiles={handlePickRagFiles}
        onRemoveFile={handleRemoveRagFile}
        modelConfig={modelConfig}
        localModels={selectableModels}
        onlineModelCandidates={onlineModelCandidates}
        skills={draftSkills}
        agents={selectableAgents.map((agent) => ({ id: agent.id, name: agent.name }))}
        selectedAgentId={activeConversation ? (activeConversation.agentProfileId ?? '') : (pendingAgent?.id ?? '')}
        canSelectAgent={!activeConversation || (activeConversation.loaded && activeConversation.messages.length === 0)}
        onSelectAgent={(agentId) => void handleSelectConversationAgent(agentId)}
        onUpdateRoute={handleInlineRouteUpdate}
        onApplyOnlineProfile={handleInlineApplyOnlineProfile}
      />
    </>
  )

  return (
    <div className={styles.app}>
      {showSearch && <ConversationSearch projects={projects} onClose={() => setShowSearch(false)} onSelect={hit => {
        handleSelect(hit.conversationId)
        setSearchJump(hit.messageId ? { messageId: hit.messageId, requestId: Date.now() } : null)
        setShowSearch(false)
      }} />}
      <TitleBar collapsed={collapsed} onToggle={() => setCollapsed(value => !value)} />
      <Sidebar
        collapsed={collapsed}
        projects={projects}
        activeProjectId={activeProjectId}
        projectError={projectError}
        onOpenProject={() => void openProject()}
        onSelectProject={id => void selectProject(id)}
        conversations={conversations}
        agents={agents.map((agent) => ({ id: agent.id, name: agent.name, avatar: agent.avatar }))}
        activeId={activeId}
        onSelect={handleSelect}
        onNew={handleNew}
        onDelete={handleDelete}
        onRename={handleRenameConversation}
        onSearch={() => setShowSearch(true)}
        onOpenSettings={() => void handleOpenModelConfig()}
        currentView={currentView}
        onViewChange={setCurrentView}
        runningTaskCount={runningTaskCount}
      />
      <div className={styles.main}>
        {currentView === 'agents' ? (
          <div className={styles.agentPage}>
            <div className={styles.agentPageHeader}>
              <div>
                <h2 className={styles.agentPageTitle}>智能体中心</h2>
                <p className={styles.agentPageHint}>
                  在这里创建、配置并管理智能体。卡片上的“进入聊天”会以该智能体开始新的对话。
                </p>
              </div>
              <div className={styles.agentPageHeaderActions}>
                <button className={styles.agentPageHeaderBtn} onClick={() => handleAddAgent()}>
                  新建智能体
                </button>
              </div>
            </div>

            <div className={styles.agentWorkspace}>
              <div className={styles.agentCardGrid}>
                {agents.map((agent) => (
                  <div
                    key={agent.id}
                    className={styles.agentOverviewCard}
                  >
                    <div className={styles.agentOverviewTop}>
                      <span className={styles.agentOverviewAvatar}>{agent.avatar || agent.name.slice(0, 1)}</span>
                      <div className={styles.agentOverviewTopActions}>
                        <span className={styles.agentOverviewMode}>{getAgentModeLabel(agent.mode)}</span>
                        {!isLockedAgent(agent) && (
                          <div className={styles.agentCardMenuWrap}>
                            <button
                              type="button"
                              className={styles.agentCardMenuBtn}
                              onClick={(e) => {
                                e.stopPropagation()
                                setActiveAgentMenuId((prev) => prev === agent.id ? null : agent.id)
                              }}
                              title="更多操作"
                              aria-label="更多操作"
                            >
                              <span className={styles.agentCardMenuIcon} />
                            </button>
                            {activeAgentMenuId === agent.id && (
                              <div
                                className={styles.agentCardMenu}
                                onPointerDown={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  className={styles.agentCardMenuItem}
                                  onClick={() => {
                                    setActiveAgentMenuId(null)
                                    handleSelectAgentDraft(agent)
                                  }}
                                >
                                  编辑
                                </button>
                                <button
                                  type="button"
                                  className={`${styles.agentCardMenuItem} ${styles.agentCardMenuItemDanger}`}
                                  onClick={async () => {
                                    setActiveAgentMenuId(null)
                                    if (await confirm({ message: `确定删除智能体“${agent.name || '未命名智能体'}”吗？`, tone: 'danger' })) {
                                      void handleDeleteAgent(agent.id)
                                    }
                                  }}
                                >
                                  删除
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className={styles.agentOverviewName}>{agent.name}</div>
                    <div className={styles.agentOverviewDesc}>
                      {agent.description || '未填写智能体说明'}
                    </div>
                    <div className={styles.agentOverviewMeta}>
                      <span>{agent.knowledge.defaultKbIds.length} 个知识库</span>
                      <span>{agent.models.forceAgent ? '强 Agent' : '轻聊天'}</span>
                    </div>
                    <div className={styles.agentOverviewActions}>
                      <button className={styles.miniPrimaryBtn} onClick={() => handleStartAgentChat(agent.id)}>
                        进入聊天
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : currentView === 'kb' || currentView === 'skills' ? (
          <div className={styles.resourceWorkspace}>
            <div className={styles.resourceBreadcrumb}>
              <button type="button" onClick={() => void handleOpenModelConfig('resources')}>← 资源与扩展</button>
              <span>/</span><span>{currentView === 'kb' ? '知识库' : 'Skills'}</span>
            </div>
            <div className={styles.resourceWorkspaceContent}>
              {currentView === 'kb' ? <KnowledgeBasePanel activeKbId={activeKbId} onActiveKbIdChange={setActiveKbId} /> : <SkillsPanel />}
            </div>
          </div>
        ) : currentView === 'task' ? (
          <TaskPanel
            selectedTaskId={activeTaskId}
            onSelectedTaskIdChange={setActiveTaskId}
          />
        ) : currentView === 'wechat' ? (
          <WechatBotPanel onOpenSettings={() => void handleOpenModelConfig('wechat')} />
        ) : (
          activeProject ? <ProjectWorkbench key={activeProject.id} project={activeProject} agentLabel={activeConversationAgent && !isLockedAgent(activeConversationAgent) ? activeConversationAgent.name : '项目编程'} onUpdate={async name => {
            const next = await window.electronAPI.projects.update(activeProject.id, name)
            setProjects(next)
            if (name === null) handleNew()
          }}>{chatContent}</ProjectWorkbench> : chatContent
        )}
      </div>

      {showAgentModal && agentEditorDraft && (
        <div className={styles.modalOverlay}>
          <div className={styles.agentModal} onMouseDown={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>{agentModalMode === 'new' ? '新建智能体' : '编辑智能体'}</h3>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setShowAgentModal(false)}
                aria-label="关闭"
                title="关闭"
              >
                ×
              </button>
            </div>

            <div className={styles.agentModalBody}>
              <div className={styles.fieldGrid}>
                <label className={styles.fieldItem}>
                  <span>名称</span>
                  <input
                    className={styles.fieldInput}
                    value={agentEditorDraft.name}
                    onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, name: e.target.value } : prev)}
                    placeholder="例如：产品助手 / 法务助手"
                  />
                </label>
                <div className={styles.fieldItem}>
                  <span className={styles.fieldLabelRow}>
                    <span>模式</span>
                    <div className={styles.infoPopoverWrap}>
                      <button
                        ref={agentModeInfoButtonRef}
                        type="button"
                        className={styles.infoIconBtn}
                        onClick={() => setAgentModeInfoOpen((prev) => !prev)}
                        aria-label="查看模式说明"
                        title="查看模式说明"
                      >
                        i
                      </button>
                    </div>
                  </span>
                  <CustomSelect
                    rootClassName={styles.fieldSelectWrap}
                    triggerClassName={styles.fieldSelect}
                    menuClassName={styles.fieldSelectMenu}
                    optionClassName={styles.fieldSelectOption}
                    optionSelectedClassName={styles.fieldSelectOptionSelected}
                    value={agentEditorDraft.mode}
                    onChange={(value) => setAgentEditorDraft((prev) => prev ? { ...prev, mode: value as AgentMode } : prev)}
                    options={[
                      { value: 'domain', label: '专业助手' },
                      { value: 'workflow', label: '流程助手' },
                      { value: 'general', label: '通用助手' },
                    ]}
                  />
                  <div className={styles.fieldHint}>
                    当前模式：{currentAgentModeDescription.title}。{currentAgentModeDescription.description}
                    {currentAgentModeDescription.example}
                  </div>
                </div>
              </div>

              {agentModeInfoOpen && (
                <div
                  ref={agentModeInfoRef}
                  className={styles.infoPopover}
                  style={{
                    top: `${Math.max(16, agentModeInfoPosition.top)}px`,
                    left: `${Math.max(16, agentModeInfoPosition.left)}px`,
                  }}
                >
                  <div className={styles.infoPopoverTitle}>模式说明</div>
                  <div className={styles.infoPopoverText}>
                    专业助手：面向某个专业角色，回答更稳定、口径更统一。
                  </div>
                  <div className={styles.infoPopoverText}>
                    流程助手：面向一类固定任务，适合拆步骤、按阶段推进。
                  </div>
                  <div className={styles.infoPopoverText}>
                    通用助手：像默认助手一样处理日常问题，适用范围最广。
                  </div>
                </div>
              )}

              <label className={styles.fieldItem}>
                <span>描述</span>
                <input
                  className={styles.fieldInput}
                  value={agentEditorDraft.description}
                  onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, description: e.target.value } : prev)}
                  placeholder="一句话说明这个智能体擅长什么"
                />
              </label>

              <label className={styles.fieldItem}>
                <span>系统提示词</span>
                <textarea
                  className={styles.fieldTextarea}
                  rows={8}
                  value={agentEditorDraft.systemPrompt}
                  onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, systemPrompt: e.target.value } : prev)}
                  placeholder="定义该智能体的角色、边界和回答风格"
                />
              </label>

              <div className={styles.fieldGrid}>
                <label className={styles.fieldItem}>
                  <span>最小相关度</span>
                  <input
                    className={styles.fieldInput}
                    type="number"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={agentEditorDraft.knowledge.minScore}
                    onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, knowledge: { ...prev.knowledge, minScore: Number(e.target.value) || 0.6 } } : prev)}
                  />
                </label>
                <label className={styles.fieldItem}>
                  <span>Top K</span>
                  <input
                    className={styles.fieldInput}
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={agentEditorDraft.knowledge.topK}
                    onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, knowledge: { ...prev.knowledge, topK: Number(e.target.value) || 6 } } : prev)}
                  />
                </label>
              </div>

              <div className={styles.agentToggleGrid}>
                <label className={styles.toggleRow}>
                  <input
                    type="checkbox"
                    checked={agentEditorDraft.knowledge.ragOnly}
                    onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, knowledge: { ...prev.knowledge, ragOnly: e.target.checked } } : prev)}
                  />
                  <span>仅基于知识库回答</span>
                </label>
                <label className={styles.toggleRow}>
                  <input
                    type="checkbox"
                    checked={agentEditorDraft.knowledge.fallbackToChat}
                    onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, knowledge: { ...prev.knowledge, fallbackToChat: e.target.checked } } : prev)}
                  />
                  <span>无命中时回退普通回答</span>
                </label>
                <label className={styles.toggleRow}>
                  <input
                    type="checkbox"
                    checked={agentEditorDraft.knowledge.citationRequired}
                    onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, knowledge: { ...prev.knowledge, citationRequired: e.target.checked } } : prev)}
                  />
                  <span>要求引用证据</span>
                </label>
                <label className={styles.toggleRow}>
                  <input
                    type="checkbox"
                    checked={agentEditorDraft.models.forceAgent}
                    onChange={(e) => setAgentEditorDraft((prev) => prev ? { ...prev, models: { ...prev.models, forceAgent: e.target.checked } } : prev)}
                  />
                  <span>默认走 Agent 路由</span>
                </label>
              </div>

              <div className={styles.fieldItem}>
                <span>工具权限</span>
                <div className={styles.fieldHint}>聊天与从该对话创建的后台任务共用这些限制。已有任务在重新运行时读取最新权限。</div>
                <div className={styles.agentToggleGrid}>
                  {([
                    ['allowNetwork', '允许联网工具'],
                    ['allowWrite', '允许写入和修改文件'],
                    ['allowDelete', '允许删除文件'],
                    ['requireConfirmationForRisky', '写入、删除和系统操作前确认'],
                  ] as const).map(([key, label]) => (
                    <label className={styles.toggleRow} key={key}>
                      <input type="checkbox" checked={agentEditorDraft.tools[key]}
                        onChange={event => setAgentEditorDraft(prev => prev ? { ...prev, tools: { ...prev.tools, [key]: event.target.checked } } : prev)} />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
                <label className={styles.fieldItem}>
                  <span>限定可用工具（可多选）</span>
                  <select multiple className={styles.fieldInput} size={6}
                    value={agentEditorDraft.tools.enabledToolNames}
                    disabled={!agentToolOptions.length}
                    onChange={event => {
                      const names = Array.from(event.target.selectedOptions, option => option.value)
                      setAgentEditorDraft(prev => prev ? { ...prev, tools: { ...prev.tools, enabledToolNames: names } } : prev)
                    }}>
                    {agentToolOptions.map(policy => <option key={policy.name} value={policy.name}>{policy.displayName}</option>)}
                    {agentEditorDraft.tools.enabledToolNames.filter(name => !agentToolOptions.some(policy => policy.name === name)).map(name => <option key={name} value={name}>{name}（不可用）</option>)}
                  </select>
                </label>
                <button type="button" className={styles.secondaryBtn}
                  onClick={() => setAgentEditorDraft(prev => prev ? { ...prev, tools: { ...prev.tools, enabledToolNames: [] } } : prev)}>不限制工具名称</button>
                <div className={styles.fieldHint}>未选择时允许所有已注册工具，仍受上方联网、写入、删除开关限制。按住 Ctrl / Command 可多选。全局要求确认的工具始终需要确认。联网开关不控制在线模型请求。</div>
                {agentToolLoadError && <div role="alert">{agentToolLoadError}</div>}
              </div>

              <div className={styles.agentKbSection}>
                <div className={styles.agentKbSectionHeader}>
                  <div>
                    <div className={styles.modalLabel}>关联知识库</div>
                    <div className={styles.agentKbSectionHint}>
                      可为当前智能体选择一个或多个知识库，聊天时会优先使用这里的绑定配置。
                    </div>
                  </div>
                  <span className={styles.agentKbCount}>
                    已选 {agentEditorDraft.knowledge.defaultKbIds.length} 个
                  </span>
                </div>

                {knowledgeBases.length === 0 ? (
                  <div className={styles.agentKbEmpty}>
                    <div className={styles.emptyHint}>当前还没有知识库，先创建知识库后再绑定到智能体。</div>
                    <button
                      className={styles.miniBtn}
                      onClick={() => {
                        setShowAgentModal(false)
                        setCurrentView('kb')
                      }}
                    >
                      前往知识库
                    </button>
                  </div>
                ) : (
                  <div className={styles.agentKbPicker} ref={agentKbPickerRef}>
                    <button
                      type="button"
                      className={`${styles.agentKbTrigger} ${agentKbPickerOpen ? styles.agentKbTriggerOpen : ''}`}
                      onClick={() => setAgentKbPickerOpen((prev) => !prev)}
                    >
                      <span className={styles.agentKbTriggerText}>
                        {selectedKnowledgeBases.length > 0
                          ? selectedKnowledgeBases.map((kb) => kb.name).join('、')
                          : '请选择知识库'}
                      </span>
                      <span className={styles.agentKbTriggerArrow}>{agentKbPickerOpen ? '▴' : '▾'}</span>
                    </button>

                    {agentKbPickerOpen && (
                      <div className={styles.agentKbDropdown}>
                        <div className={styles.agentKbSearchWrap}>
                          <input
                            className={styles.agentKbSearchInput}
                            value={agentKbSearch}
                            onChange={(e) => setAgentKbSearch(e.target.value)}
                            placeholder="搜索知识库名称或描述"
                          />
                        </div>
                        <div className={styles.agentKbDropdownList}>
                          {filteredKnowledgeBases.length === 0 && (
                            <div className={styles.agentKbNoResult}>没有匹配的知识库</div>
                          )}
                          {filteredKnowledgeBases.map((kb) => {
                            const selected = agentEditorDraft.knowledge.defaultKbIds.includes(kb.id)
                            return (
                              <label key={kb.id} className={styles.agentKbOption}>
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={() => toggleDraftKnowledgeBase(kb.id)}
                                />
                                <div className={styles.agentKbOptionBody}>
                                  <div className={styles.agentKbOptionTop}>
                                    <span className={styles.agentKbOptionName}>{kb.name}</span>
                                    <span className={styles.agentKbOptionMeta}>
                                      {kb.docCount} 文档 / {kb.chunkCount} 片段
                                    </span>
                                  </div>
                                  <div className={styles.agentKbOptionDesc}>
                                    {kb.description || '未填写知识库说明'}
                                  </div>
                                </div>
                              </label>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className={styles.agentModalFooter}>
              <div className={styles.profileActions} style={{ marginLeft: 'auto' }}>
                <button className={styles.miniBtn} onClick={() => setShowAgentModal(false)}>
                  取消
                </button>
                <button className={styles.miniPrimaryBtn} onClick={() => void handleSaveAgent()}>
                  保存智能体
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showModelConfig && (
        <div
          className={styles.modalOverlay}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) handleCloseSettings()
          }}
        >
          <div className={styles.modal} role="dialog" aria-modal="true" aria-label="设置" onMouseDown={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>设置</h3>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={handleCloseSettings}
                aria-label="关闭设置"
                title="关闭"
              >
                <AppIcon name="close" size={19} />
              </button>
            </div>

            <div className={styles.modalLayout}>
              <aside className={styles.settingsSidebar}>
                <div className={styles.settingsNavTitle}>设置菜单</div>
                <button
                  type="button"
                  className={`${styles.settingsNavItem} ${settingsTab === 'models' ? styles.settingsNavItemActive : ''}`}
                  onClick={() => setSettingsTab('models')}
                >
                  <span className={styles.settingsNavIcon}><AppIcon name="sliders" size={19} /></span>
                  <span className={styles.settingsNavText}>
                    <span>模型设置</span>
                    <small>服务商与默认模型</small>
                  </span>
                </button>
                <button
                  type="button"
                  className={`${styles.settingsNavItem} ${settingsTab === 'wechat' ? styles.settingsNavItemActive : ''}`}
                  onClick={() => setSettingsTab('wechat')}
                >
                  <span className={styles.settingsNavIcon}><AppIcon name="wechat" size={19} /></span>
                  <span className={styles.settingsNavText}>
                    <span>微信 Bot</span>
                    <small>群机器人绑定</small>
                  </span>
                </button>
                <button
                  type="button"
                  className={`${styles.settingsNavItem} ${settingsTab === 'resources' ? styles.settingsNavItemActive : ''}`}
                  onClick={() => setSettingsTab('resources')}
                >
                  <span className={styles.settingsNavIcon}><AppIcon name="knowledge" size={19} /></span>
                  <span className={styles.settingsNavText}><span>资源与扩展</span><small>知识库与 Skills</small></span>
                </button>
                <button
                  type="button"
                  className={`${styles.settingsNavItem} ${settingsTab === 'tools' ? styles.settingsNavItemActive : ''}`}
                  onClick={() => setSettingsTab('tools')}
                >
                  <span className={styles.settingsNavIcon}><AppIcon name="shield" size={19} /></span>
                  <span className={styles.settingsNavText}>
                    <span>工具权限</span>
                    <small>风险等级与确认</small>
                  </span>
                </button>
                <button
                  type="button"
                  className={`${styles.settingsNavItem} ${settingsTab === 'diagnostics' ? styles.settingsNavItemActive : ''}`}
                  onClick={() => setSettingsTab('diagnostics')}
                >
                  <span className={styles.settingsNavIcon}><AppIcon name="activity" size={19} /></span>
                  <span className={styles.settingsNavText}>
                    <span>日志诊断</span>
                    <small>Trace 与运行状态</small>
                  </span>
                </button>
              </aside>

              <div className={styles.modalContent}>
                {currentSettingsErrors.length > 0 && <div className={styles.settingsLoadNotice} role="alert">
                  <span>{currentSettingsErrors.map(([, error]) => error).join('；')}</span>
                  <button className={styles.miniBtn} onClick={() => void refreshModelConfig(settingsTab, true)}>重试失败项</button>
                </div>}
                <div className={styles.modalBody}>
            {settingsTab === 'resources' && (
              <section className={styles.resourcesSection}>
                <h4>资源与扩展</h4>
                <p>管理 AI 可使用的参考资料和技能，在智能体中按需搭配。</p>
                <div className={styles.resourceCards}>
                  {([
                    { view: 'kb', icon: 'knowledge', title: '知识库', description: '整理文档与参考资料，为回答提供可检索的内容。', action: '管理知识库' },
                    { view: 'skills', icon: 'skills', title: 'Skills', description: '配置可复用的指令、附件和触发规则，扩展 AI 的工作方式。', action: '管理 Skills' },
                  ] as const).map(resource => (
                    <button key={resource.view} type="button" className={styles.resourceCard} disabled={isSavingModelConfig} onClick={async () => {
                      if (!await handleCloseSettings()) return
                      setCurrentView(resource.view)
                    }}>
                      <span className={styles.resourceCardIcon}><AppIcon name={resource.icon} size={23} /></span>
                      <span className={styles.resourceCardTitle}>{resource.title}</span>
                      <span className={styles.resourceCardDescription}>{resource.description}</span>
                      <span className={styles.resourceCardAction}>{resource.action}<span aria-hidden="true">↗</span></span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            {settingsTab === 'models' && (
              <fieldset className={styles.settingsFields} disabled={isSavingModelConfig || settingsLoading.config || Boolean(settingsLoadErrors.config)}>
              <ModelSettings
                config={draftModelConfig}
                saved={modelConfig}
                models={models}
                onRefreshModels={setModels}
                candidates={onlineModelCandidates}
                presets={onlineProviderPresets}
                providerModels={providerModelPresets}
                test={apiTestState}
                onConnection={updateOnlineConfig}
                onRoute={updateDraftModel}
                onSelect={applyOnlineProfile}
                onCreate={handleResetOnlineDraft}
                onDelete={async (id) => {
                  const profile = draftModelConfig.onlineProfiles.find((p) => p.id === id)
                  if (profile && await confirm({ message: `确定删除配置“${profile.name}”吗？保存并应用后生效。`, tone: 'danger' })) handleDeleteOnlineProfile(id)
                }}
                onTest={() => void handleTestOnlineApi()}
              />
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
                              ? '新技能尚未保存，保存后会出现在左侧列表。'
                              : '技能只保存在当前设备本地，可影响提示词和自动路由策略。'}
                          </div>
                        </div>
                        <div className={styles.profileActions}>
                          <button
                            type="submit"
                            className={styles.miniPrimaryBtn}
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            className={styles.miniBtn}
                            onClick={() =>
                              updateDraftSkill(activeSkillDraft.id, {
                                enabled: !activeSkillDraft.enabled,
                              })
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
                          <input
                            className={styles.fieldInput}
                            name="name"
                            defaultValue={activeSkillDraft.name}
                            placeholder="例如：写作助手 / 前端代码审查"
                          />
                        </label>

                        <label className={styles.fieldItem}>
                          <span>优先级（0-100）</span>
                          <input
                            className={styles.fieldInput}
                            type="number"
                            min={0}
                            max={100}
                            name="priority"
                            defaultValue={activeSkillDraft.priority}
                          />
                        </label>

                        <label className={styles.fieldItem}>
                          <span>触发关键词</span>
                          <input
                            className={styles.fieldInput}
                            name="keywords"
                            defaultValue={formatSkillKeywords(activeSkillDraft.keywords)}
                            placeholder="例如：润色, 摘要, 邮件"
                          />
                        </label>
                      </div>

                      <label className={styles.fieldItem}>
                        <span>技能说明</span>
                        <input
                          className={styles.fieldInput}
                          name="description"
                          defaultValue={activeSkillDraft.description}
                          placeholder="简要说明这个技能适合解决什么任务"
                        />
                      </label>

                      <label className={styles.fieldItem}>
                        <span>自定义提示词</span>
                        <textarea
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

            {settingsTab === 'models' && (
              <div className={styles.modalSection}>
                <div className={styles.modalLabel}>RAG 检索模型</div>
                <div className={styles.embedNote}>
                  向量检索固定使用 `nomic-embed-text:latest`。
                  {hasEmbeddingModel ? ' 当前已安装。' : ' 当前未检测到，请先用 `ollama pull nomic-embed-text` 安装。'}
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
                      <span>回复模型</span>
                      <CustomSelect
                        rootClassName={styles.fieldSelectWrap}
                        triggerClassName={styles.fieldSelect}
                        menuClassName={styles.fieldSelectMenu}
                        optionClassName={styles.fieldSelectOption}
                        optionSelectedClassName={styles.fieldSelectOptionSelected}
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
            {settingsTab === 'tools' && (
              <>
              <WorkspacePermissions />
              <div className={styles.modalSection}>
                <div className={styles.modalLabel}>工具权限</div>
                <div className={styles.fieldHint}>“自动执行”仍受 Agent 权限、工作区授权和现有文件变更确认约束。</div>
                <div className={styles.policyGrid}>
                  {toolPolicies.map((policy) => (
                    <div
                      key={policy.name}
                      className={`${styles.policyCard} ${
                        (draftToolPolicies[policy.name] ?? policy.requiresConfirmation) !== policy.requiresConfirmation
                          ? styles.policyCardDirty
                          : ''
                      }`}
                    >
                      <div className={styles.policyHeader}>
                        <div>
                          <div className={styles.policyName}>{policy.displayName || policy.name}</div>
                          <div className={styles.policyDesc}>{policy.description}</div>
                        </div>
                        <button
                          type="button"
                          className={styles.policySwitchWrap}
                          onClick={() => setDraftToolPolicies((prev) => ({ ...prev, [policy.name]: !(prev[policy.name] ?? policy.requiresConfirmation) }))}
                          title="点击切换确认状态"
                          aria-pressed={draftToolPolicies[policy.name] ?? policy.requiresConfirmation}
                        >
                          <span className={styles.policySwitchText}>
                            {(draftToolPolicies[policy.name] ?? policy.requiresConfirmation) ? '需确认' : '自动执行'}
                          </span>
                          <span
                            className={`${styles.policySwitch} ${
                              (draftToolPolicies[policy.name] ?? policy.requiresConfirmation)
                                ? styles.policySwitchOn
                                : styles.policySwitchOff
                            }`}
                          >
                            <span className={styles.policySwitchThumb} />
                          </span>
                        </button>
                      </div>
                      <div className={styles.policyRiskRow}>
                        {policy.risk.map((risk) => (
                          <span key={risk} className={styles.policyRisk}>{riskLabelZh[risk] ?? risk}</span>
                        ))}
                      </div>
                    </div>
                  ))}
                  {toolPolicies.length === 0 && (
                    <div className={styles.emptyHint}>暂无工具策略数据。</div>
                  )}
                </div>
              </div>
              </>
            )}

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
                    <button
                      className={`${styles.secondaryBtn} ${styles.diagnosticsActionBtn}`}
                      disabled={isBackupBusy}
                      onClick={() => void handleExportBackup()}
                    >
                      {isBackupBusy ? '处理中...' : '导出备份'}
                    </button>
                    <button
                      className={`${styles.secondaryBtn} ${styles.dangerBtn} ${styles.diagnosticsActionBtn}`}
                      disabled={isBackupBusy}
                      onClick={() => void handleImportBackup()}
                    >
                      {isBackupBusy ? '处理中...' : '导入备份'}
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

                <div className={styles.modalActions}>
                  <span className={`${styles.settingsSaveStatus} ${modelSaveError ? styles.statusError : ''}`} role={modelSaveError ? 'alert' : 'status'}>{modelSaveError || (settingsTab === 'models' ? '配置仅保存在本机' : '')}</span>
                  <button className={styles.secondaryBtn} disabled={isSavingModelConfig} onClick={() => void handleCloseSettings()}>
                    取消
                  </button>
                  {settingsTab === 'resources' ? (
                    <button className={styles.primaryBtn} disabled={isSavingModelConfig} onClick={() => void handleCloseSettings()}>完成</button>
                  ) : settingsTab === 'tools' ? (
                    <button
                      className={styles.primaryBtn}
                      disabled={!isToolPolicyDirty || isSavingToolPolicies || currentSettingsLoading || currentSettingsErrors.length > 0}
                      onClick={() => void handleSaveToolPolicies()}
                    >
                      {isSavingToolPolicies ? '保存中...' : isToolPolicyDirty ? '保存设置' : '已保存'}
                    </button>
                  ) : (
                    <button className={styles.primaryBtn} disabled={isSavingModelConfig || apiTestState.status === 'testing' || (settingsTab === 'models' && (settingsLoading.config || Boolean(settingsLoadErrors.config))) || (settingsTab === 'wechat' && (settingsLoading.wechat || Boolean(settingsLoadErrors.wechat)))} onClick={() => void handleSaveModelConfig()}>
                      {isSavingModelConfig ? '保存中…' : settingsTab === 'models' ? '保存并应用' : settingsTab === 'diagnostics' ? '完成' : '保存设置'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
