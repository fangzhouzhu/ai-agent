import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const settings = { provider: 'Custom', baseUrl: 'https://models.invalid/v1', apiKey: 'fixture-key' }
const response = data => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })

test('model discovery needs no model ID and retains every model beyond the old 30-item limit', async () => {
  const requests = []
  const api = createTsLoader({}, { fetch: async (url, options) => {
    requests.push({ url: String(url), method: options.method })
    return response({ data: [...Array.from({ length: 75 }, (_, i) => ({ id: `model-${i}` })), { id: ' model-74 ' }, { id: 12 }, null] })
  } })('src/main/openaiCompatible.ts')
  const result = await api.testOpenAICompatibleApi({ settings: { ...settings, provider: 'OpenRouter' } })
  assert.equal(result.ok, true)
  assert.equal(result.models.length, 75)
  assert.equal(result.models.at(-1), 'model-74')
  assert.deepEqual(requests, [{ url: 'https://models.invalid/v1/models', method: 'GET' }])
})

test('explicit model pagination reads all pages and deduplicates overlaps', async () => {
  const requests = []
  const api = createTsLoader({}, { fetch: async url => {
    requests.push(String(url))
    return requests.length === 1
      ? response({ data: [{ id: 'a' }, { id: 'b' }], has_more: true, last_id: 'b' })
      : response({ data: [{ id: 'b' }, { id: 'c' }], has_more: false })
  } })('src/main/openaiCompatible.ts')
  const result = await api.testOpenAICompatibleApi({ settings })
  assert.equal(result.ok, true)
  assert.equal(result.models.join(','), 'a,b,c')
  assert.equal(requests[1], 'https://models.invalid/v1/models?after=b')
})

test('pagination failures and repeated cursors never report a partial list as complete', async () => {
  for (const repeated of [false, true]) {
    let requests = 0
    const api = createTsLoader({}, { fetch: async () => {
      requests++
      if (!repeated && requests > 1) return new Response('unavailable', { status: 503 })
      return response({ data: [{ id: 'a' }], has_more: true, last_id: 'a' })
    } })('src/main/openaiCompatible.ts')
    const result = await api.testOpenAICompatibleApi({ settings })
    assert.equal(result.ok, false)
    assert.equal(result.models.length, 0)
    assert.equal(requests, 2)
    assert.match(result.message, /分页|后续模型/)
  }
})

test('unsupported or invalid discovery responses do not silently run chat inference', async () => {
  for (const result of [new Response('no models endpoint', { status: 404 }), response({ models: [] }), response({ data: [] })]) {
    let requests = 0
    const api = createTsLoader({}, { fetch: async () => { requests++; return result } })('src/main/openaiCompatible.ts')
    const discovered = await api.testOpenAICompatibleApi({ settings })
    assert.equal(requests, 1)
    assert.equal(discovered.models.length, 0)
    assert.match(discovered.message, /模型列表/)
  }
})


test('new provider presets discover models using their full compatible API roots', async () => {
  const { MODEL_PROVIDERS } = createTsLoader()('src/shared/modelProviders.ts')
  const expected = {
    '阿里百炼': 'https://dashscope.aliyuncs.com/compatible-mode/v1/models',
    Gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/models',
    xAI: 'https://api.x.ai/v1/models',
    Groq: 'https://api.groq.com/openai/v1/models',
    Mistral: 'https://api.mistral.ai/v1/models',
  }
  for (const [provider, endpoint] of Object.entries(expected)) {
    const definition = MODEL_PROVIDERS.find(item => item.id === provider)
    let target = ''
    const api = createTsLoader({}, { fetch: async (url, options) => {
      target = String(url)
      assert.equal(options.method, 'GET')
      assert.equal(options.headers.Authorization, 'Bearer fixture-key')
      return response(provider === 'Mistral' ? [{ id: 'fixture-model' }] : { data: [{ id: 'fixture-model' }] })
    } })('src/main/openaiCompatible.ts')
    const result = await api.testOpenAICompatibleApi({ settings: { provider, baseUrl: definition.baseUrl, apiKey: 'fixture-key' } })
    assert.equal(target, endpoint)
    assert.equal(result.ok, true)
    assert.equal(result.models[0], 'fixture-model')
  }
})
