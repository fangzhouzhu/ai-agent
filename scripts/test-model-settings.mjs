import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/renderer/src/modelSettings.ts', import.meta.url), 'utf8')
let { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
const availabilitySource = readFileSync(new URL('../src/shared/modelAvailability.ts', import.meta.url), 'utf8')
const availabilityCode = ts.transpileModule(availabilitySource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const availabilityUrl = `data:text/javascript;base64,${Buffer.from(availabilityCode).toString('base64')}`
outputText = outputText.replace('../../shared/modelAvailability', availabilityUrl)
const { isModelAvailable, enabledProfileModels } = await import(availabilityUrl)
const { defaultConversationModel, restoreConversationModel, prepareModelSettings, validateOnlineConnection, reconcileModelSelection, selectProfileModel } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
const route = { provider: 'openai-compatible', model: ' deepseek-chat ' }
const config = {
  chat: route, agent: { provider: 'ollama', model: 'old-local' }, rag: { ...route, model: 'old-online' },
  online: { name: '', provider: 'DeepSeek', baseUrl: ' https://api.deepseek.com/v1/ ', apiKey: ' test-key ' },
  onlineProfiles: [], activeOnlineProfileId: null,
}

const saved = prepareModelSettings(config, 'new-profile', ['deepseek-chat', 'deepseek-reasoner'])
assert.equal(saved.activeOnlineProfileId, 'new-profile')
assert.equal(saved.onlineProfiles.length, 1)
assert.equal(saved.online.name, 'DeepSeek')
assert.equal(saved.online.baseUrl, 'https://api.deepseek.com/v1')
assert.equal(saved.online.apiKey, 'test-key')
assert.deepEqual(saved.agent, saved.chat)
assert.deepEqual(saved.rag, saved.chat)
assert.equal(saved.onlineProfiles[0].chatModel, 'deepseek-chat')
assert.equal(config.onlineProfiles.length, 0, 'Preparing a save must not mutate the draft')

const edited = prepareModelSettings({ ...saved, chat: { ...route, model: 'deepseek-reasoner' } }, 'unused', [])
assert.equal(edited.onlineProfiles.length, 1, 'Editing must update the existing profile')
assert.equal(edited.onlineProfiles[0].id, 'new-profile')
assert.equal(edited.onlineProfiles[0].createdAt, saved.onlineProfiles[0].createdAt)
assert.equal(edited.onlineProfiles[0].ragModel, 'deepseek-reasoner')
assert.deepEqual(edited.onlineProfiles[0].models, ['deepseek-reasoner', 'deepseek-chat'])

const changedConnection = prepareModelSettings({ ...saved, online: { ...saved.online, apiKey: 'another-key' } }, 'unused', [])
assert.deepEqual(changedConnection.onlineProfiles[0].models, ['deepseek-chat'], 'Changed credentials must not reuse a stale model list')
assert.throws(() => prepareModelSettings({ ...config, chat: { ...route, model: ' ' } }, 'id', []))
assert.throws(() => prepareModelSettings({ ...config, onlineProfiles: saved.onlineProfiles }, 'id', []), /配置名称已存在/)
for (const baseUrl of ['', 'not-a-url', 'file:///tmp', 'https://user:password@example.com/v1', 'https://example.com/v1?key=secret']) {
  assert.ok(validateOnlineConnection({ ...config.online, baseUrl }), `Must reject ${baseUrl}`)
}
assert.ok(validateOnlineConnection({ ...config.online, apiKey: ' ' }))
assert.equal(validateOnlineConnection({ ...config.online, baseUrl: 'http://localhost:1234/v1' }), null)
const local = prepareModelSettings({ ...config, chat: { provider: 'ollama', model: ' qwen2.5:3b ' }, online: { ...config.online, apiKey: '' } }, 'unused', [])
assert.equal(local.chat.model, 'qwen2.5:3b')
assert.deepEqual(local.agent, local.chat)
assert.equal(local.onlineProfiles.length, 0, 'Local save must not create an online profile')
console.log('Model settings regression checks passed.')

const profileA = { ...saved.onlineProfiles[0], id: 'a', name: 'A', models: ['deepseek-chat', 'shared'], disabledModels: ['deepseek-chat'] }
const profileB = { ...profileA, id: 'b', name: 'B', apiKey: 'b-key', chatModel: 'shared', agentModel: 'shared', ragModel: 'shared', disabledModels: [] }
const managed = { ...saved, onlineProfiles: [profileA, profileB], activeOnlineProfileId: 'a' }
const fallback = reconcileModelSelection(managed, [])
assert.equal(fallback.activeOnlineProfileId, 'a')
assert.equal(fallback.chat.model, 'shared')
assert.deepEqual(enabledProfileModels({ ...profileA, enabled: false }), [])
const switched = reconcileModelSelection({ ...managed, onlineProfiles: [{ ...profileA, enabled: false }, profileB] }, [])
assert.equal(switched.activeOnlineProfileId, 'b')
assert.equal(switched.online.apiKey, 'b-key')
assert.equal(isModelAvailable(managed, 'openai-compatible', 'deepseek-chat'), false)
assert.equal(isModelAvailable({ ...managed, activeOnlineProfileId: 'b' }, 'openai-compatible', 'deepseek-chat'), true)
assert.throws(() => selectProfileModel(managed, profileA, 'deepseek-chat'), /启用/)
const allOff = reconcileModelSelection({ ...managed, onlineProfiles: managed.onlineProfiles.map(p => ({ ...p, enabled: false })), localEnabled: false }, ['qwen:8b'])
assert.equal(allOff.chat.model, '')
assert.equal(isModelAvailable(allOff, allOff.chat.provider, allOff.chat.model), false)
assert.equal(isModelAvailable(allOff, 'openai-compatible', 'shared'), false, 'Clearing active selection must not re-enable disabled cached API credentials')
assert.deepEqual(allOff.agent, allOff.chat)
console.log('Managed model checks passed: per-API toggles, same-API fallback, credentials switch, model isolation and no-model state.')

const other = { ...saved.onlineProfiles[0], id: 'second', name: 'Second', apiKey: 'different' }
const multiple = { ...saved, onlineProfiles: [...saved.onlineProfiles, other] }
const first = { provider: 'openai-compatible', profileId: 'new-profile', model: 'deepseek-chat' }
assert.deepEqual(defaultConversationModel(multiple), first)
assert.deepEqual(restoreConversationModel(multiple, [], 'Second · deepseek-chat'), { ...first, profileId: 'second' })
assert.deepEqual(restoreConversationModel(multiple, ['local'], 'local · Ollama'), { provider: 'ollama', model: 'local' })
assert.deepEqual(restoreConversationModel(multiple, [], 'deepseek-reasoner'), first, 'ambiguous historical model uses default')
assert.deepEqual(restoreConversationModel(multiple, [], 'deleted'), first)
