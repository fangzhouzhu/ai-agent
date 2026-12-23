import { release } from 'node:os'
import { modelThinkingLevel } from '../../shared/modelAvailability'
import type { ModelSettings } from '../storage'
import type { Schedule } from '../../shared/automation'

declare const __SAGE_BUILD__: { commit: string; builtAt: string }
export function buildInfo(version: string) {
  const build = typeof __SAGE_BUILD__ === 'undefined' ? { commit: 'unknown', builtAt: '' } : __SAGE_BUILD__
  return { version, ...build, os: [process.platform, release(), process.arch].join(' ') }
}

// Retain only public counters and fixed categories. Never serialize raw trace payloads.
const safeModel = (name = '') => /^[\w.-]+(?:[/:][\w.-]+){0,2}$/.test(name) &&
  !/sk-|token|secret|password|api[_-]?key/i.test(name) ? name.slice(0, 96) : 'unknown'
const toolLabel = (name: string) => /^(?:read_file|read_text|list_files|write_file|create_file|replace_text|apply_patch|run_project_command|execute_command|web_search|fetch_url|project_command|stage_file)$/.test(name) ? name : 'other'
const samples = new Map<string, { conversation: string; data: ReturnType<typeof sample> }>()
function sample(traceId: string, started: number) {
  return { traceId, started, outcome: 'running', model: '', durationMs: 0, projectRounds: 0,
    toolCount: 0, tools: [] as string[], approvals: [] as { tool: string; granted: boolean }[], error: '' }
}
export function observeRequest(conversation: string, traceId: string, started: number) {
  const data = sample(traceId, started)
  samples.set(traceId, { conversation, data })
  if (samples.size > 100) samples.delete(samples.keys().next().value!)
  return {
    model: (label: string) => { data.model = safeModel(label.split(' · ')[0]) },
    round: () => { data.projectRounds++ },
    tool: (name: string) => { data.toolCount++; if (data.tools.length < 100) data.tools.push(toolLabel(name)) },
    approval: (name: string, granted: boolean) => {
      if (data.approvals.length < 100) data.approvals.push({ tool: toolLabel(name), granted })
    },
    fail: (message: string) => {
      data.error = /超时|timeout/i.test(message) ? 'timeout' : /网络|连接|fetch/i.test(message) ? 'connection'
        : /权限|拒绝|授权|401|403/.test(message) ? 'access' : /模型|model/i.test(message) ? 'model' : 'request_failed'
    },
    finish: (outcome: 'done' | 'aborted' | 'failed') => {
      data.outcome = outcome
      data.durationMs = Math.max(0, Date.now() - started)
    },
  }
}

export function supportReport(version: string, conversation: string | null, config: ModelSettings, schedules: Schedule[]) {
  const profile = config.onlineProfiles?.find(item => item.id === config.activeOnlineProfileId)
  const models = (['chat','agent','rag'] as const).map(route => {
    const name = config[(route + 'Model') as 'chatModel' | 'agentModel' | 'ragModel'] ?? ''
    const local = config[(route + 'Provider') as 'chatProvider' | 'agentProvider' | 'ragProvider'] === 'ollama'
    return { route, model: safeModel(name), provider: local ? 'ollama' : 'openai-compatible',
      thinking: local ? undefined : modelThinkingLevel(profile, name) }
  })
  return JSON.stringify({
    schema: 1, exportedAt: new Date().toISOString(), build: buildInfo(version), models,
    requests: [...samples.values()].filter(item => item.conversation === conversation).map(item => item.data),
    schedules: schedules.map(s => ({ enabled: s.enabled === true, issue: Boolean(s.issue),
      delayMs: Number.isFinite(s.checkedAt) && Number.isFinite(s.lastSlot) ? s.checkedAt! - s.lastSlot! : undefined })),
  }, null, 2)
}
