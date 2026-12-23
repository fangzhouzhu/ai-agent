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

test('model details reuse each saved catalog and attach prices only from the official OpenRouter endpoint', async () => {
  const requests = []
  const catalog = { data: [
    {
      id: 'vendor/model', name: 'Model', context_length: 128000,
      top_provider: { max_completion_tokens: 16000 },
      architecture: { input_modalities: ['text', 'image'] },
      supported_parameters: ['tools', 'structured_outputs'],
      pricing: { prompt: '0.000001', completion: '0.000004', input_cache_read: '0.00000025' },
    },
    { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } },
  ] }
  const { loadOnlineModelMetadata } = createTsLoader({}, { fetch: async (url, init) => {
    requests.push({ url: String(url), method: init.method, token: init.headers?.Authorization, redirect: init.redirect })
    return response(catalog)
  } })('src/main/modelMetadata.ts')
  const official = { id: 'router', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'a' }
  const [info, unpriced] = await Promise.all([
    loadOnlineModelMetadata(official, 'vendor/model'),
    loadOnlineModelMetadata(official, 'openrouter/auto'),
  ])
  assert.equal(info.context, 128000)
  assert.equal(info.maxOutput, 16000)
  assert.deepEqual(Array.from(info.capabilities), ['视觉输入', '工具调用', '结构化输出'])
  assert.equal(info.pricing.currency, 'USD')
  assert.equal(info.pricing.input, 1)
  assert.equal(info.pricing.output, 4)
  assert.equal(info.pricing.cache, 0.25)
  assert.equal(unpriced, undefined)
  assert.deepEqual(requests, [{ url: 'https://openrouter.ai/api/v1/models', method: 'GET', token: 'Bearer a', redirect: 'error' }])
  const proxy = { ...official, baseUrl: 'https://proxy.invalid/v1', apiKey: 'b' }
  assert.equal((await loadOnlineModelMetadata(proxy, 'vendor/model')).pricing, undefined)
  assert.equal(requests[1].token, 'Bearer b')
})

test('DeepSeek and Mistral model details use the limits and features returned by their catalogs', async () => {
  const { loadOnlineModelMetadata } = createTsLoader({}, { fetch: async url => response({ data: String(url).includes('deepseek')
    ? [{ id: 'deepseek-flash', context_window: 1048576, max_output_tokens: 393216, input_modalities: ['image'], effort: { supported_levels: ['low', 'high'] } }]
    : [{ id: 'mistral-small', max_context_length: 128000, capabilities: { completion_chat: true, function_calling: true } }],
  }) })('src/main/modelMetadata.ts')
  const deepseek = await loadOnlineModelMetadata({ id: 'ds', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'key' }, 'deepseek-flash')
  assert.equal(deepseek.vision, true)
  assert.equal(deepseek.context, 1048576)
  assert.equal(deepseek.maxOutput, 393216)
  assert.deepEqual(Array.from(deepseek.capabilities), ['视觉输入', '思考'])
  const mistral = await loadOnlineModelMetadata({ id: 'mi', baseUrl: 'https://api.mistral.ai/v1', apiKey: 'key' }, 'mistral-small')
  assert.equal(mistral.type, '对话')
  assert.equal(mistral.context, 128000)
  assert.deepEqual(Array.from(mistral.capabilities), ['工具调用'])
})

test('Gemini details use the native model endpoint, and failures can be retried', async () => {
  const requests = []
  const { loadOnlineModelMetadata } = createTsLoader({}, { fetch: async (url, init) => {
    requests.push([String(url), init.headers['x-goog-api-key']])
    return requests.length === 1 ? new Response('', { status: 503 }) : response({
      name: 'models/gemini-flash', inputTokenLimit: 1000000, outputTokenLimit: 10000, thinking: true,
      supportedGenerationMethods: ['generateContent'],
    })
  } })('src/main/modelMetadata.ts')
  const profile = { id: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: 'g' }
  await assert.rejects(loadOnlineModelMetadata(profile, 'gemini-flash'), /读取模型信息失败/)
  const info = await loadOnlineModelMetadata(profile, 'gemini-flash')
  assert.equal(info.type, '内容生成')
  assert.equal(info.maxInput, 1000000)
  assert.equal(info.context, undefined)
  assert.equal(info.maxOutput, 10000)
  assert.deepEqual(Array.from(info.capabilities), ['思考'])
  assert.equal(await loadOnlineModelMetadata(profile, '../gemini-flash'), undefined)
  assert.deepEqual(requests, Array.from({ length: 2 }, () => ['https://generativelanguage.googleapis.com/v1beta/models/gemini-flash', 'g']))
})

test('Ollama details show declared context, quantization, and capabilities without inferring prices', () => {
  const { readOllamaMetadata } = createTsLoader()('src/main/modelMetadata.ts')
  const info = readOllamaMetadata({
    details: { parameter_size: '8B', quantization_level: 'Q4_K_M' },
    model_info: { 'general.architecture': 'llama', 'llama.context_length': 131072 },
    capabilities: ['completion', 'tools'],
  })
  assert.equal(info.context, 131072)
  assert.equal(info.parameterSize, '8B')
  assert.equal(info.quantization, 'Q4_K_M')
  assert.deepEqual(Array.from(info.capabilities), ['工具调用'])
  assert.equal(info.pricing, undefined)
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

test('image input respects explicit vision metadata and preserves unknown capabilities', () => {
  const { assertVisionInput, readOllamaMetadata } = createTsLoader()('src/main/modelMetadata.ts')
  assert.throws(() => assertVisionInput('text', readOllamaMetadata({ capabilities: ['completion'] })), /不支持图片输入/)
  assertVisionInput('vision', readOllamaMetadata({ capabilities: ['vision'] }))
  assertVisionInput('unknown')
})
