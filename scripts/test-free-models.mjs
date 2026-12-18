import assert from 'node:assert/strict'
import test from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

test('free probes send one fixed prompt to the selected official endpoint and do not list models', async () => {
  const requests = []
  const { testFreeModel } = createTsLoader({}, { fetch: async (url, options) => {
    requests.push({ url, options })
    return Response.json({ choices: [{ message: { content: 'OK' } }] })
  } })('src/main/freeModelTest.ts')
  for (const model of ['glm-4.7-flash', 'glm-4.6v-flash', 'openrouter/free']) {
    const result = await testFreeModel(model, ' test-only ')
    assert.equal(result.ok, true)
    assert.equal(requests.length, 1)
    const { url, options } = requests.pop()
    assert.equal(url, (model === 'openrouter/free' ? 'https://openrouter.ai/api/v1' : 'https://open.bigmodel.cn/api/paas/v4') + '/chat/completions')
    assert.equal(options.headers.Authorization, 'Bearer test-only')
    assert.equal(options.redirect, 'error')
    const body = JSON.parse(options.body)
    assert.equal(body.model, model)
    assert.deepEqual(body.messages, [{ role: 'user', content: 'Reply with OK only.' }])
    assert.ok(!body.tools && !body.models && !body.stream)
  }
  assert.equal((await testFreeModel('glm-4.7-flashx', 'test-only')).ok, false)
  assert.equal((await testFreeModel('openrouter/free', ' ')).ok, false)
  assert.equal(requests.length, 0)
})

test('invalid replies and rate limits fail without leaking response details or retrying', async () => {
  for (const result of [401, 429, 503, 200, 0]) {
    let count = 0
    const { testFreeModel } = createTsLoader({}, { fetch: async () => {
      count++
      if (!result) throw Error('test-only')
      return Response.json({ error: 'test-only' }, { status: result })
    } })('src/main/freeModelTest.ts')
    const response = await testFreeModel('openrouter/free', 'test-only')
    assert.equal(count, 1)
    assert.equal(response.ok, false)
    assert.doesNotMatch(response.message, /test-only/)
    if (result === 429) assert.match(response.message, /限/)
  }
})
