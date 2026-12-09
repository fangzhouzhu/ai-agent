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
