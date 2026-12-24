import { FormInput, FormTextarea } from './FormField'
import ProviderIcon from './ProviderIcon'
import type { CustomSelectGroup } from './CustomSelect'
import { enabledProfileModels, isModelAvailable, modelThinkingLevel, type ThinkingLevel } from '../../../shared/modelAvailability'
import { getModelProvider } from '../../../shared/modelProviders'
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ImageAttachment, RagFileMeta } from '../../../preload'
import CustomSelect from './CustomSelect'
import styles from './InputBar.module.css'
import AppIcon, { type IconName } from './AppIcon'
import ProjectSelect from './ProjectSelect'
import ApprovalSettings, { FolderApproval, FolderNotice, useFolderAccess } from './ApprovalSettings'
import { isSiliconFlowChina, siliconFlowBilling, siliconFlowModelInfo, type SiliconFlowModelInfo } from '../siliconFlowModels'
import ModelDetail, { modelBillingLabels } from './ModelDetail'

type ModelProvider = 'ollama' | 'openai-compatible'
type RouteKey = 'chat' | 'agent' | 'rag'

type RouteModelConfig = {
  provider: ModelProvider
  model: string
}

type SavedOnlineProfile = {
  modelLabels?: Record<string,string>
  id: string
  enabled?: boolean
  disabledModels?: string[]
  modelConfigs?: Record<string, { thinking?: ThinkingLevel }>
  name: string
  provider: string
  baseUrl: string
  apiKey: string
  chatModel?: string
  agentModel?: string
  ragModel?: string
  models?: string[]
}

type ModelRouteConfig = {
  chat: RouteModelConfig
  agent: RouteModelConfig
  rag: RouteModelConfig
  onlineProfiles: SavedOnlineProfile[]
  activeOnlineProfileId: string | null
  localEnabled?: boolean
  localDisabledModels?: string[]
}

type ModelOptionKind = 'local-model' | 'online-model'

type ModelOption = {
  value: string
  label: string
  kind: ModelOptionKind
  provider: ModelProvider
  model?: string
  displayModel?: string
  profileId?: string
  brand?: string
  free?: boolean
  disabled?: boolean
  group?: CustomSelectGroup
  siliconFlow?: { info?: SiliconFlowModelInfo; billing: ReturnType<typeof siliconFlowBilling> }
}

function modelConfigTab(option: ModelOption): string {
  return option.provider === 'ollama' ? 'ollama' : `profile-${option.profileId}`
}

function modelBrand(model: string, provider?: string): string | undefined {
  const parts = model.toLowerCase().split('/')
  const family = parts.at(-1) ?? ''
  const publisher = parts.at(-2)
  if (publisher === 'thudm' || publisher === 'zai-org') return '智谱 AI'
  if (publisher === 'deepseek-ai' || publisher === 'deepseek') return 'DeepSeek'
  if (publisher === 'moonshotai') return 'Moonshot'
  if (publisher === 'google') return 'Gemini'
  if (publisher === 'mistralai') return 'Mistral'
  const knownPublisher = publisher && getModelProvider(publisher)
  if (knownPublisher) return knownPublisher.id
  if (/^qwen/.test(family)) return '阿里百炼'
  if (/^deepseek/.test(family)) return 'DeepSeek'
  if (/^(kimi|moonshot)/.test(family)) return 'Moonshot'
  if (/^(glm|chatglm)/.test(family)) return '智谱 AI'
  if (/^(gemini|gemma)/.test(family)) return 'Gemini'
  if (/^(mistral|mixtral|codestral)/.test(family)) return 'Mistral'
  if (/^grok/.test(family)) return 'xAI'
  if (/^(gpt-|o[1-9](?:-|$))/.test(family)) return 'OpenAI'
  return publisher ? undefined : provider
}

type SkillConfig = {
  keywords?: string[]
  id: string
  name: string
  description: string
  enabled: boolean
}

type InputContextMenuState = {
  x: number
  y: number
  canCopy: boolean
  canCut: boolean
  canPaste: boolean
}

export type InputBarDraft = {
  input: string
  imageAttachments: ImageAttachment[]
  selectedSkills: SkillConfig[]
}

// The draft survives project/view switches, but only the composer subscribes to typing.
export function createComposerDraft() {
  let draft: InputBarDraft = { input: '', imageAttachments: [], selectedSkills: [] }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => draft,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    update(value: React.SetStateAction<InputBarDraft>) {
      draft = typeof value === 'function' ? value(draft) : value
      listeners.forEach(listener => listener())
    },
  }
}

function Starters({ projectMode, onSuggest }: { projectMode: boolean; onSuggest: (prompt: string) => void }) {
  const features: { icon: IconName; title: string; prompt: string }[] = projectMode ? [
    { icon: 'code', title: '实现新想法', prompt: '请先梳理现有实现，再给出分步方案。我想添加的功能是：' },
    { icon: 'document', title: '读懂项目', prompt: '请梳理这个项目的目录结构、启动入口和核心数据流，并列出建议先读的文件。' },
    { icon: 'tasks', title: '修复与优化', prompt: '请分析以下问题的可能原因，给出最小修复方案和验证步骤：' },
    { icon: 'skills', title: '比较方案', prompt: '请比较几种可行的实现方案，说明各自的成本和取舍。需求是：' },
  ] : [
    { icon: 'chat', title: '整理想法', prompt: '请把下面的想法整理成目标、关键问题和下一步行动：' },
    { icon: 'document', title: '分析文档', prompt: '请总结这份资料的核心结论，标注依据和仍需核实的内容。' },
    { icon: 'code', title: '编写代码', prompt: '请给出可运行的代码和测试示例。我的需求是：' },
    { icon: 'skills', title: '拆解任务', prompt: '请把以下目标拆成可执行的步骤，标出优先级和完成标准：' },
  ]

  return (
    <div className={styles.starters} role="group" aria-label="添加提示词">
      {features.map(({ icon, title, prompt }) => (
        <button type="button" key={title} onClick={() => onSuggest(prompt)} title={prompt}>
          <AppIcon name={icon} size={17} />{title}
        </button>
      ))}
    </div>
  )
}

interface Props {
  inputRef?: React.RefObject<HTMLTextAreaElement>
  draft?: InputBarDraft
  onDraftChange?: React.Dispatch<React.SetStateAction<InputBarDraft>>
  projects?: Array<{ id: string; name: string; root?: string }>
  selectedProjectId?: string | null
  onSelectProject?: (id: string | null) => void
  onNewProject?: () => void
  knowledgeBases?: Array<{ id: string; name: string }>
  selectedKnowledgeBaseId?: string | null
  onSelectKnowledgeBase?: (id: string | null) => void
  knowledgeState?: 'loading' | 'error' | 'ready'
  onRetryKnowledge?: () => void

  welcome?: boolean
  projectMode?: boolean
  onSend: (
    message: string,
    attachments: ImageAttachment[],
    documentAttachments: RagFileMeta[],
    skillId?: string
  ) => void
  onAbort: () => void
  isLoading: boolean
  isRagProcessing: boolean
  ragStatusText: string
  ragFiles: RagFileMeta[]
  onPickFiles: () => void | Promise<void>
  keepDocuments?: boolean
  onKeepDocuments?: (keep: boolean) => void
  onRemoveFile: (id: string) => void | Promise<void>
  modelSelectionDisabled?: boolean
  modelConfig: ModelRouteConfig
  localModels: string[]
  onlineModelCandidates: string[]
  skills: SkillConfig[]
  onUpdateRoute: (routeKey: RouteKey, patch: Partial<RouteModelConfig>) => void | Promise<void>
  onApplyOnlineProfile: (profileId: string, model?: string) => void | Promise<void>
  onUpdateModelThinking?: (profileId: string, model: string, level: ThinkingLevel) => void | Promise<void>
}

function encodeOption(option: Omit<ModelOption, 'value' | 'label'>): string {
  return JSON.stringify(option)
}

function uniqueModels(models: Array<string | undefined>): string[] {
  return Array.from(new Set(models.map((model) => model?.trim()).filter((model): model is string => Boolean(model))))
}

function normalizeSkillToken(value: string): string {
  return value.trim().toLowerCase()
}

function getSkillByExactName(token: string, skills: SkillConfig[], selectedIds: Set<string>) {
  const normalized = normalizeSkillToken(token)
  return (
    skills.find((skill) => skill.enabled && !selectedIds.has(skill.id) && normalizeSkillToken(skill.name) === normalized) ??
    null
  )
}

function getSkillQueryContext(input: string, caret: number) {
  const safeCaret = Math.max(0, Math.min(caret, input.length))
  const beforeCaret = input.slice(0, safeCaret)
  const match = /(?:^|\s)([#/@])([^\s#/@，。,！!？?；;：:()[\]（）]*)$/.exec(beforeCaret)
  if (!match) return null
  return { start: safeCaret - match[2].length - 1, end: safeCaret, query: match[2], prefix: match[1] }
}

const shortcuts = [
  ['checkpoint', '查看当前任务检查点'], ['resume', '继续未完成的任务'],
  ['cost', '查看项目用量'], ['replay', '查看执行记录'],
].map(([name, description]) => ({ name, description, id: 'command:' + name, enabled: true, command: true }))

function filterSuggestedSkills(skills: SkillConfig[], query: string, selectedIds: Set<string>): SkillConfig[] {
  const normalizedQuery = normalizeSkillToken(query)
  const rank = (skill: SkillConfig) => {
    const name = normalizeSkillToken(skill.name)
    if (name === normalizedQuery) return 0
    if (name.startsWith(normalizedQuery)) return 1
    if (name.includes(normalizedQuery)) return 2
    if ([skill.description, ...(skill.keywords ?? [])].some(word => normalizeSkillToken(word || '').includes(normalizedQuery))) return 3
    return 4
  }
  return skills
    .filter(skill => skill.enabled && !selectedIds.has(skill.id) && rank(skill) < 4)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 5)
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function getImageSize(dataUrl: string): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => resolve({})
    image.src = dataUrl
  })
}

async function createImageAttachment(file: File, source: ImageAttachment['source']): Promise<ImageAttachment> {
  const dataUrl = await readFileAsDataUrl(file)
  const size = await getImageSize(dataUrl)
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: file.name || `image-${Date.now()}.png`,
    mimeType: file.type || 'image/png',
    dataUrl,
    size: file.size,
    width: size.width,
    height: size.height,
    source,
  }
}

function getCaret(textarea: HTMLTextAreaElement | null, fallback: number) {
  return textarea?.selectionStart ?? fallback
}

function hasSelection(textarea: HTMLTextAreaElement) {
  return textarea.selectionStart !== textarea.selectionEnd
}

function insertSkillTag(input: string, start: number, end: number) {
  const prefix = input.slice(0, start)
  const suffix = input.slice(end)
  const compactPrefix = prefix.replace(/\s+$/, '')
  const nextPrefix = compactPrefix ? `${compactPrefix} ` : ''
  const nextSuffix = suffix.replace(/^\s+/, '')
  return `${nextPrefix}${nextSuffix}`
}

function extractSkillsFromInput(input: string, skills: SkillConfig[], selectedIds: Set<string>) {
  const regex = /(?<!\S)#([^\s#，。,！!？?；;：:()[\]（）]+)/g
  const added: SkillConfig[] = []
  const parts: string[] = []
  let lastIndex = 0

  for (const match of input.matchAll(regex)) {
    const token = match[1] ?? ''
    const raw = match[0] ?? ''
    const index = match.index ?? 0
    if (index + raw.length === input.length) continue
    const skill = getSkillByExactName(token, skills, new Set([...selectedIds, ...added.map((item) => item.id)]))

    parts.push(input.slice(lastIndex, index))
    if (skill) {
      added.push(skill)
    } else {
      parts.push(raw)
    }
    lastIndex = index + raw.length
  }

  parts.push(input.slice(lastIndex))
  const nextInput = added.length ? parts.join('').trimStart() : input

  return { nextInput, added }
}

const InputBar: React.FC<Props> = ({
  inputRef, draft: externalDraft, onDraftChange, projects = [], selectedProjectId = null, onSelectProject, onNewProject,
  knowledgeBases, selectedKnowledgeBaseId, onSelectKnowledgeBase, knowledgeState, onRetryKnowledge,
  welcome = false,
  projectMode = false,
  onSend,
  onAbort,
  isLoading,
  isRagProcessing,
  ragStatusText,
  ragFiles,
  onPickFiles,
  keepDocuments = false,
  onKeepDocuments,
  onRemoveFile,
  modelSelectionDisabled,
  modelConfig,
  localModels,
  onlineModelCandidates,
  skills,
  onUpdateRoute,
  onApplyOnlineProfile,
  onUpdateModelThinking,
}) => {
  const [localDraft, setLocalDraft] = useState<InputBarDraft>({ input: '', imageAttachments: [], selectedSkills: [] })
  const { input, imageAttachments, selectedSkills: chosen } = externalDraft ?? localDraft
  const selectedSkills = useMemo(() => chosen.flatMap(item => skills.find(skill => skill.id === item.id && skill.enabled) ?? []), [chosen, skills])
  const updateDraft = onDraftChange ?? setLocalDraft
  const setInput = (input: string) => updateDraft(current => ({ ...current, input }))
  const setImageAttachments: React.Dispatch<React.SetStateAction<ImageAttachment[]>> = value => updateDraft(current => ({ ...current, imageAttachments: typeof value === 'function' ? value(current.imageAttachments) : value }))
  const setSelectedSkills: React.Dispatch<React.SetStateAction<SkillConfig[]>> = value => updateDraft(current => ({ ...current, selectedSkills: typeof value === 'function' ? value(current.selectedSkills) : value }))
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const suggestionId = React.useId()
  const [suggestionPlacement, setSuggestionPlacement] = useState<'below' | 'above'>('below')
  const [contextMenu, setContextMenu] = useState<InputContextMenuState | null>(null)
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false)
  const [modelQuery, setModelQuery] = useState('')
  const [modelTab, setModelTab] = useState('all')
  const [freeModelsOnly, setFreeModelsOnly] = useState(false)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const addMenuRef = useRef<HTMLDivElement>(null)
  const localRef = useRef<HTMLTextAreaElement>(null)
  const textareaRef = inputRef ?? localRef
  const inputStageRef = useRef<HTMLDivElement>(null)
  const suggestionDropdownRef = useRef<HTMLDivElement>(null)
  const isBusy = isLoading || isRagProcessing

  useEffect(() => {
    if (isBusy) setIsAddMenuOpen(false)
  }, [isBusy])

  useEffect(() => {
    if (!isAddMenuOpen) return
    addMenuRef.current?.querySelector('button')?.focus()

    const closeOnOutside = (event: PointerEvent | FocusEvent) => {
      const target = event.target
      if (target instanceof Node &&
          !addMenuRef.current?.contains(target) &&
          !addButtonRef.current?.contains(target)) {
        setIsAddMenuOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setIsAddMenuOpen(false)
      addButtonRef.current?.focus()
    }
    const closeOnResize = () => setIsAddMenuOpen(false)
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('focusin', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('resize', closeOnResize)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('focusin', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('resize', closeOnResize)
    }
  }, [isAddMenuOpen])

  const unifiedRoute = modelConfig.chat
  const activeOnlineProfile =
    modelConfig.onlineProfiles.find((item) => item.id === modelConfig.activeOnlineProfileId) ?? null


  const selectedSkillIds = useMemo(() => new Set(selectedSkills.map((skill) => skill.id)), [selectedSkills])
  const skillQueryContext = dismissed ? null : getSkillQueryContext(input, getCaret(textareaRef.current, input.length))
  const suggestedSkills = useMemo(() => {
    if (!skillQueryContext) return []
    const { prefix, query } = skillQueryContext
    const commands = prefix === '/' && projectMode && !skillQueryContext.start
      ? shortcuts.filter(item => item.name.startsWith(query)) : []
    if (commands.some(item => item.name === query)) return []
    return [...filterSuggestedSkills(skills, query, selectedSkillIds), ...commands]
  }, [skills, skillQueryContext?.prefix, skillQueryContext?.query, skillQueryContext?.start, selectedSkillIds, projectMode])
  const suggestionIndex = Math.min(activeSuggestionIndex, suggestedSkills.length - 1)
  useEffect(() => {
    if (suggestionIndex >= 0) document.getElementById(suggestionId + suggestionIndex)?.scrollIntoView({ block: 'nearest' })
  }, [suggestionId, suggestionIndex])
  const contextMenuItems = useMemo(
    () => [
      { action: 'copy' as const, label: '复制', shortcut: 'Ctrl+C', disabled: !contextMenu?.canCopy },
      { action: 'paste' as const, label: '粘贴', shortcut: 'Ctrl+V', disabled: !contextMenu?.canPaste },
      { action: 'cut' as const, label: '剪切', shortcut: 'Ctrl+X', disabled: !contextMenu?.canCut },
    ],
    [contextMenu]
  )

  useEffect(() => {
    if (!contextMenu) return

    const closeMenu = () => setContextMenu(null)
    window.addEventListener('click', closeMenu)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('scroll', closeMenu, true)

    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
    }
  }, [contextMenu])

  useEffect(() => {
    if (!skillQueryContext || suggestedSkills.length === 0) return

    const updateSuggestionPlacement = () => {
      const root = inputStageRef.current
      const dropdown = suggestionDropdownRef.current
      if (!root || !dropdown) return

      const rootRect = root.getBoundingClientRect()
      const dropdownHeight = dropdown.offsetHeight
      const viewportHeight = window.innerHeight
      const spaceBelow = viewportHeight - rootRect.bottom
      const spaceAbove = rootRect.top

      if (spaceBelow < dropdownHeight + 8 && spaceAbove > spaceBelow) {
        setSuggestionPlacement('above')
        return
      }

      setSuggestionPlacement('below')
    }

    updateSuggestionPlacement()
    window.addEventListener('resize', updateSuggestionPlacement)
    window.addEventListener('scroll', updateSuggestionPlacement, true)

    return () => {
      window.removeEventListener('resize', updateSuggestionPlacement)
      window.removeEventListener('scroll', updateSuggestionPlacement, true)
    }
  }, [skillQueryContext, suggestedSkills.length, input, selectedSkills.length])

  const { normalizedOptions, currentValue, modelOptionByValue, modelTabs } = useMemo(() => {
    const localGroup: CustomSelectGroup = { id: 'ollama', label: 'Ollama', description: '本地模型', icon: <ProviderIcon provider="ollama" /> }
    const modelOptions: ModelOption[] = [
      ...localModels.filter(model => modelConfig.localEnabled !== false && !modelConfig.localDisabledModels?.includes(model)).map(model => {
        const option = { kind: 'local-model' as const, provider: 'ollama' as const, model }
        return { ...option, value: encodeOption(option), label: `本地模型 · ${model}`, brand: modelBrand(model, 'ollama'), group: localGroup, free: true }
      }),
      ...modelConfig.onlineProfiles.flatMap(profile => {
        const siliconFlowChina = isSiliconFlowChina(profile.baseUrl)
        const openRouter = profile.baseUrl?.trim().replace(/\/+$/, '') === 'https://openrouter.ai/api/v1'
        return enabledProfileModels(profile).map(model => {
          const option = { kind: 'online-model' as const, provider: 'openai-compatible' as const, profileId: profile.id, model }
          const info = siliconFlowChina ? siliconFlowModelInfo(model) : undefined
          const billing = siliconFlowChina ? siliconFlowBilling(info) : undefined
          return {
            ...option, value: encodeOption(option), label: `${profile.name || profile.provider} · ${profile.modelLabels?.[model] || model}`, displayModel:profile.modelLabels?.[model], brand: modelBrand(model, profile.provider),
            group: { id: profile.id, label: profile.name || profile.provider, description: profile.name !== profile.provider ? profile.provider : undefined, icon: <ProviderIcon provider={profile.provider} /> },
            siliconFlow: billing ? { info, billing } : undefined,
            free: billing === 'free' || (openRouter && (model.endsWith(':free') || model === 'openrouter/free')),
          }
        })
      }),
    ]

    const currentOptionBase =
      unifiedRoute.provider === 'ollama'
        ? { kind: 'local-model' as const, provider: 'ollama' as const, model: unifiedRoute.model }
        : {
            kind: 'online-model' as const,
            provider: 'openai-compatible' as const,
            profileId: activeOnlineProfile?.id,
            model: unifiedRoute.model,
          }
    const currentValue = encodeOption(currentOptionBase)
    const normalizedOptions = modelOptions.some((option) => option.value === currentValue)
      ? modelOptions
      : [
          {
            ...currentOptionBase,
            value: currentValue,
            disabled: !isModelAvailable(modelConfig, unifiedRoute.provider, unifiedRoute.model),
            label:
              unifiedRoute.provider === 'ollama'
                ? `本地 Ollama · ${unifiedRoute.model || '未选择模型'}`
                : `${activeOnlineProfile?.name || '在线 API'} · ${unifiedRoute.model || '未选择模型'}`,
          },
          ...modelOptions,
        ]

    const modelOptionByValue = new Map<string, ModelOption>(normalizedOptions.map(option => [option.value, option]))
    const tabs = new Map([['all', '全部']])
    for (const option of modelOptions) {
      if (option.group) tabs.set(modelConfigTab(option), option.group.label)
    }
    const modelTabs = Array.from(tabs, ([value, label]) => ({ value, label }))
    return { normalizedOptions, currentValue, modelOptionByValue, modelTabs }
  }, [modelConfig, localModels, activeOnlineProfile, unifiedRoute])

  const activeModelTab = modelTabs.some(tab => tab.value === modelTab) ? modelTab : 'all'
  const matchingModels = useMemo(() => {
    const searchTerms = modelQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return normalizedOptions.filter(option => {
      if (activeModelTab !== 'all' && modelConfigTab(option) !== activeModelTab) return false
      if (freeModelsOnly && !option.free) return false
      if (!searchTerms.length) return true
      const brand = option.brand && getModelProvider(option.brand)
      const billing = option.free ? modelBillingLabels.free : option.siliconFlow && modelBillingLabels[option.siliconFlow.billing]
      const searchable = [option.label, option.group?.description, option.brand, brand && brand.label, billing, option.siliconFlow?.info?.type].filter(Boolean).join(' ').toLowerCase()
      return searchTerms.every(term => searchable.includes(term))
    })
  }, [activeModelTab, freeModelsOnly, modelQuery, normalizedOptions])

  const handleModelChange = async (value: string) => {
    const selected = JSON.parse(value) as {
      kind: ModelOptionKind
      provider: ModelProvider
      model?: string
      profileId?: string
    }

    if (selected.provider === 'openai-compatible' && selected.profileId) {
      await onApplyOnlineProfile(selected.profileId, selected.model)
      return
    }

    const nextModel =
      selected.model ||
      (selected.provider === 'ollama' ? (localModels[0] ?? unifiedRoute.model) : unifiedRoute.model)

    await onUpdateRoute('chat', {
      provider: selected.provider,
      model: nextModel,
    })
  }

  const applySuggestion = (skill: SkillConfig) => {
    if (!skillQueryContext) return

    if ('command' in skill && skill.command) {
      setInput('/' + skill.name + ' ')
      textareaRef.current?.focus()
      return
    }
    const nextInput = insertSkillTag(input, skillQueryContext.start, skillQueryContext.end)
    setSelectedSkills((prev) => (prev.some((item) => item.id === skill.id) ? prev : [...prev, skill]))
    setInput(nextInput)
    setActiveSuggestionIndex(0)

    requestAnimationFrame(() => {
      textareaRef.current?.focus()
    })
  }

  const removeSelectedSkill = (skillId: string) => {
    setSelectedSkills((prev) => prev.filter((skill) => skill.id !== skillId))
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const projectRoot = projects.find(item => item.id === selectedProjectId)?.root
  const access = useFolderAccess(projectRoot)
  const handleSend = async () => {
    const skillPrefix = selectedSkills.map((skill) => `#${skill.name}`).join(' ')
    const message = [skillPrefix, input.trim()].filter(Boolean).join(' ').trim()
    if ((!message && imageAttachments.length === 0) || isBusy) return

    if (projectRoot && (access.busy || (!access.current?.approvalMode && !await access.ensure()))) return
    setInput('')
    setImageAttachments([])
    setSelectedSkills([])
    setActiveSuggestionIndex(0)
    onSend(message, imageAttachments, ragFiles, selectedSkills[0]?.id)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (contextMenu && e.key === 'Escape') {
      e.preventDefault()
      setContextMenu(null)
      return
    }

    if (skillQueryContext && suggestedSkills.length > 0) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setDismissed(true)
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveSuggestionIndex((current) => (current >= suggestedSkills.length - 1 ? 0 : current + 1))
        return
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveSuggestionIndex((current) => (current <= 0 ? suggestedSkills.length - 1 : current - 1))
        return
      }

      if ((e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && activeSuggestionIndex >= 0) {
        e.preventDefault()
        applySuggestion(suggestedSkills[suggestionIndex])
        return
      }
    }

    if (e.key === 'Backspace' && !input && selectedSkills.length > 0) {
      e.preventDefault()
      setSelectedSkills((prev) => prev.slice(0, -1))
      return
    }

    if (e.key === 'Escape') {
      setActiveSuggestionIndex(0)
      return
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setDismissed(false)
    const rawValue = e.target.value
    const extracted = extractSkillsFromInput(rawValue, skills, selectedSkillIds)
    if (extracted.added.length > 0) {
      setSelectedSkills((prev) => [...prev, ...extracted.added])
    }
    setInput(extracted.nextInput)
    setActiveSuggestionIndex(0)
  }

  const appendImages = async (files: FileList | File[], source: ImageAttachment['source']) => {
    const imageFiles = Array.from(files).filter((file) => file.type.startsWith('image/'))
    if (imageFiles.length === 0) return

    const nextAttachments = await Promise.all(imageFiles.map((file) => createImageAttachment(file, source)))
    setImageAttachments((prev) => [...prev, ...nextAttachments].slice(0, 6))
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imageFiles = Array.from(e.clipboardData.items)
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))

    if (imageFiles.length === 0) return

    e.preventDefault()
    void appendImages(imageFiles, 'paste')
  }

  const removeImageAttachment = (attachmentId: string) => {
    setImageAttachments((prev) => prev.filter((item) => item.id !== attachmentId))
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const handleTextareaContextMenu = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    e.preventDefault()

    const textarea = e.currentTarget
    textarea.focus()
    const stageRect = inputStageRef.current?.getBoundingClientRect()
    const canCopy = hasSelection(textarea)
    const canCut = hasSelection(textarea) && !textarea.readOnly && !textarea.disabled
    const canPaste = !textarea.readOnly && !textarea.disabled
    const estimatedMenuWidth = 136
    const estimatedMenuHeight = 86
    const fallbackX = 8
    const fallbackY = 8
    const rawX = stageRect ? e.clientX - stageRect.left : fallbackX
    const rawY = stageRect ? e.clientY - stageRect.top : fallbackY
    const viewportSpaceBelow = window.innerHeight - e.clientY
    const nextX = stageRect
      ? Math.min(Math.max(8, rawX), Math.max(8, stageRect.width - estimatedMenuWidth))
      : Math.max(8, rawX)
    const nextY =
      stageRect && viewportSpaceBelow < estimatedMenuHeight + 12
        ? Math.max(8, rawY - estimatedMenuHeight)
        : Math.max(8, rawY)

    setContextMenu({
      x: nextX,
      y: nextY,
      canCopy,
      canCut,
      canPaste,
    })
  }

  const handleContextMenuAction = (action: 'copy' | 'cut' | 'paste', disabled: boolean) => {
    if (disabled) return
    textareaRef.current?.focus()
    void window.electronAPI.performInputEditAction(action)
    setContextMenu(null)
  }

  const contextMenuStyle =
    contextMenu && inputStageRef.current
      ? {
          left: `${Math.min(contextMenu.x, Math.max(8, inputStageRef.current.clientWidth - 144))}px`,
          top: `${contextMenu.y}px`,
        }
      : undefined

  const placeholder = isRagProcessing
    ? '正在本地读取文档，请稍候...'
    : ragFiles.length > 0
      ? '提问时将文档内容发送给当前聊天模型，例如：总结重点...'
      : projectMode ? '描述要在当前项目中编写或修改的代码...' : '输入消息，Shift + Enter 换行'

  return (
    <div className={`${styles.container} ${welcome ? styles.welcome : ''}`}>
      {welcome && <h1 className={styles.heading}>
        <AppIcon name="brand" size={50} />
        {projectMode ? '想在项目里做些什么？' : '今天想做些什么？'}
      </h1>}
      <div className={styles.inner}>
        {isAddMenuOpen && (
          <div ref={addMenuRef} id="composer-add-menu" className={styles.addMenu} role="menu" aria-label="添加">
            <div className={styles.addMenuHeading}>添加</div>
            <button
              type="button"
              role="menuitem"
              className={styles.addMenuItem}
              disabled={isBusy}
              onClick={() => {
                setIsAddMenuOpen(false)
                addButtonRef.current?.focus()
                void onPickFiles()
              }}
            >
              <AppIcon name="attach" size={17} />
              <span>文件和文件夹</span>
            </button>
          </div>
        )}
        {(isRagProcessing || ragFiles.length > 0) && (
          <div className={styles.fileList}>
            {isRagProcessing && (
              <div className={styles.processingNotice}>
                <span className={styles.processingSpinner} />
                <span>{ragStatusText || '正在分析文档，请稍候...'}</span>
              </div>
            )}

            {ragFiles.length > 0 && <div className={styles.attachmentHint}>
              <span role="status">{isRagProcessing ? '正在解析' : '文档已解析'} · {keepDocuments ? '文档会持续附带' : '本次回复完成后移除'}</span>
              <label><input type="checkbox" checked={keepDocuments} disabled={isBusy}
                onChange={e => onKeepDocuments?.(e.target.checked)} />持续附带</label>
            </div>}
            {ragFiles.map((file) => (
              <div key={file.id} className={styles.fileChip} title={`${file.name} · ${file.chunks} 个片段`}>
                <span className={styles.fileName}>{file.name}</span>
                <button
                  className={styles.fileRemove}
                  onClick={() => void onRemoveFile(file.id)}
                  title="移除该文档"
                  aria-label={`移除文档 ${file.name}`}
                  disabled={isBusy}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className={styles.composer}>
          <div className={styles.inputStage} ref={inputStageRef}>
            <div className={styles.inputShell}>
              {onSelectProject && <ProjectSelect
                projects={projects}
                projectId={selectedProjectId}
                onSelectProject={onSelectProject}
                onCreate={onNewProject}
                knowledgeBases={knowledgeBases}
                knowledgeBaseId={selectedKnowledgeBaseId}
                onSelectKnowledgeBase={onSelectKnowledgeBase}
                knowledgeState={knowledgeState}
                onRetryKnowledge={onRetryKnowledge}
                disabled={isBusy}
              />}

              {selectedSkills.length > 0 && (
                <div className={styles.selectedSkillRow}>
                  {selectedSkills.map((skill) => (
                    <div
                      key={skill.id}
                      className={styles.selectedSkillChip}
                      title={skill.description?.trim() || skill.name}
                    >
                      <span>#{skill.name}</span>
                      <button
                        type="button"
                        className={styles.selectedSkillClose}
                        onClick={() => removeSelectedSkill(skill.id)}
                        aria-label={`移除技能 ${skill.name}`}
                        title="移除技能"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {imageAttachments.length > 0 && (
                <div className={styles.imagePreviewRow}>
                  {imageAttachments.map((attachment) => (
                    <div key={attachment.id} className={styles.imagePreviewCard}>
                      <img
                        className={styles.imagePreview}
                        src={attachment.dataUrl}
                        alt={attachment.name}
                      />
                      <button
                        type="button"
                        className={styles.imagePreviewRemove}
                        onClick={() => removeImageAttachment(attachment.id)}
                        title="移除图片" aria-label={'移除图片 ' + attachment.name}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <FormTextarea
                ref={textareaRef}
                className={styles.textarea}
                value={input}
                onChange={handleInput}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                onClick={() => setActiveSuggestionIndex(0)}
                onContextMenu={handleTextareaContextMenu}
                aria-label="消息输入框"
                aria-autocomplete="list"
                aria-controls={suggestedSkills.length ? suggestionId : undefined}
                aria-activedescendant={suggestedSkills.length ? suggestionId + suggestionIndex : undefined}
                placeholder={placeholder}
                spellCheck={false}
                rows={1}
              />
            </div>

            {contextMenu && (
              <div
                className={styles.contextMenu}
                style={contextMenuStyle}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
              >
                {contextMenuItems.map((item) => (
                  <button
                    key={item.action}
                    type="button"
                    className={styles.contextMenuItem}
                    disabled={item.disabled}
                    onClick={() => handleContextMenuAction(item.action, item.disabled)}
                  >
                    <span>{item.label}</span>
                    <span className={styles.contextMenuShortcut}>{item.shortcut}</span>
                  </button>
                ))}
              </div>
            )}

            {skillQueryContext && suggestedSkills.length > 0 && (
              <div
                ref={suggestionDropdownRef}
                className={`${styles.suggestionDropdown} ${
                  suggestionPlacement === 'above' ? styles.suggestionDropdownAbove : ''
                }`}
              >
                <div id={suggestionId} role="listbox" aria-label="技能与命令" className={styles.suggestionList}>
                  {suggestedSkills.map((skill, index) => (
                    <button
                      key={`${skill.id}-${skill.name}`}
                      type="button"
                      className={`${styles.suggestionItem} ${index === suggestionIndex ? styles.suggestionItemActive : ''}`}
                      id={suggestionId + index}
                      role="option"
                      aria-selected={index === suggestionIndex}
                      tabIndex={-1}
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => applySuggestion(skill)}
                      aria-label={('command' in skill ? '插入命令 ' : '插入技能 ') + skill.name}
                      title={skill.description?.trim() || skill.name}
                    >
                      <strong>{'command' in skill ? '/' : '#'}{skill.name}</strong>
                      <span>{skill.description?.trim() || '显式命中该技能'}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {projectRoot && <FolderNotice access={access} />}
          <div className={styles.composerFooter}>
            <div className={styles.footerControls}>
              <button
                ref={addButtonRef}
                type="button"
                className={styles.uploadBtn}
                onClick={() => {
                  setContextMenu(null)
                  setIsAddMenuOpen((open) => !open)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault()
                    setIsAddMenuOpen(true)
                  }
                }}
                disabled={isBusy}
                title="添加文件和文件夹"
                aria-label="添加文件和文件夹"
                aria-haspopup="menu"
                aria-expanded={isAddMenuOpen}
                aria-controls={isAddMenuOpen ? 'composer-add-menu' : undefined}
              >
                <AppIcon name="plus" size={19} />
              </button>
              {projectRoot ? <FolderApproval access={access} disabled={isBusy} /> : <ApprovalSettings compactScope="regular" disabled={isBusy} />}
            </div>

            <div className={styles.footerActions}>
              <CustomSelect
                rootClassName={styles.modelSelectWrap}
                size="compact"
                ariaLabel="聊天模型"
                menuClassName={`${styles.selectMenu} ${styles.modelMenu}`}
                optionClassName={styles.selectOption}
                renderValue={option => {
                  const model = modelOptionByValue.get(option.value)
                  const profile = modelConfig.onlineProfiles.find(profile => profile.id === model?.profileId)
                  return <span className={styles.modelValue}><ProviderIcon provider={model?.provider === 'ollama' ? 'ollama' : profile?.provider} size={15} /><span>{model?.displayModel || model?.model || option.label}</span></span>
                }}
                fixedHeader
                tabs={{ items: modelTabs, value: activeModelTab, onChange: setModelTab }}
                search={{
                  reset: () => setModelQuery(''),
                  options: matchingModels,
                  field: (
                    <div className={styles.modelFilters}>
                      <label className={styles.modelSearch}>
                        <AppIcon name="search" size={15} />
                        <FormInput search aria-label="搜索模型" placeholder="搜索模型或厂商" value={modelQuery} onChange={event => setModelQuery(event.target.value)} />
                      </label>
                      <label className={styles.modelFreeFilter}>
                        <input type="checkbox" role="switch" checked={freeModelsOnly} onChange={event => setFreeModelsOnly(event.target.checked)} />
                        <span>仅免费</span>
                      </label>
                    </div>
                  ),
                  empty: !matchingModels.length && <p className={styles.modelSearchEmpty} role="status">{freeModelsOnly ? '未找到匹配的免费模型' : '未找到匹配的模型'}</p>,
                }}
                renderOption={option => {
                  const model = modelOptionByValue.get(option.value)
                  const billing = model?.free ? 'free' : model?.siliconFlow?.billing
                  return (
                    <>
                      <ProviderIcon provider={model?.brand} size={14} />
                      <span className={styles.modelOptionName}>{model?.displayModel || model?.model || option.label}</span>
                      {billing && <span className={styles.modelBilling} data-billing={billing}>{modelBillingLabels[billing]}</span>}
                    </>
                  )
                }}
                detailLabel="模型配置"
                renderDetail={(detailOption, close) => {
                  const item = modelOptionByValue.get(detailOption.value)
                  const model = item?.model
                  if (!item || !model || item.disabled) return null
                  const profile = modelConfig.onlineProfiles.find(p => p.id === item.profileId)
                  if (item.provider === 'openai-compatible' && !profile) return null
                  return (
                    <ModelDetail
                      key={JSON.stringify([item.value, profile?.baseUrl])}
                      model={model}
                      brand={item.brand}
                      providerName={profile?.name || profile?.provider || 'Ollama'}
                      profileId={profile?.id}
                      baseUrl={profile?.baseUrl}
                      siliconFlow={item.siliconFlow}
                      level={modelThinkingLevel(profile, model) ?? 'auto'}
                      onChangeThinking={profile ? level => {
                        close()
                        void onUpdateModelThinking?.(profile.id, model, level)
                      } : undefined}
                    />
                  )
                }}
                value={currentValue}
                onChange={handleModelChange}
                disabled={modelSelectionDisabled || !normalizedOptions.some(option => !option.disabled)}
                title={normalizedOptions.find((option) => option.value === currentValue)?.label}
                options={
                  normalizedOptions.length === 0
                    ? [{ value: '', label: '未检测到可用模型' }]
                    : normalizedOptions
                }
              />
              {isLoading ? (
                <button type="button" className={styles.stopBtn} onClick={onAbort} aria-label="停止生成" title="停止生成">
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                </button>
              ) : (
                <button
                  className={styles.sendBtn}
                  onClick={handleSend}
                  disabled={(!input.trim() && selectedSkills.length === 0 && imageAttachments.length === 0) || isBusy || Boolean(projectRoot && (access.busy || !access.current))}
                  title="发送消息"
                >
                  <AppIcon name="send" size={20} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      {welcome && <Starters projectMode={projectMode} onSuggest={prompt => {
        setInput(input ? input + '\n' + prompt : prompt)
        requestAnimationFrame(() => {
          const field = textareaRef.current
          if (!field) return
          field.focus()
          field.setSelectionRange(field.value.length, field.value.length)
          field.scrollTop = field.scrollHeight
        })
      }} />}
    </div>
  )
}

export function ChatComposer({ store, ...props }: Omit<Props, 'draft' | 'onDraftChange'> & { store: ReturnType<typeof createComposerDraft> }) {
  const draft = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return <InputBar {...props} draft={draft} onDraftChange={store.update} />
}

export default InputBar
