import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const { isImageGenerationRequest } = createTsLoader()('src/main/queryRouting.ts')

test('image capability and model questions stay in conversation', () => {
  for (const question of [
    '哪些模型可以生成图片', '哪些模型可以生成图片？', '我想知道哪些模型可以生成图片',
    '生成图片的模型有哪些', '生成图片可以用哪些模型', '支持生成图片的模型有哪些',
    '推荐几个能生成图片的模型', '请帮我推荐能生成图片的模型',
    '你可以生成图片吗', '能不能生成图片', '当前模型支持生成图片吗？',
    '如何生成图片', '怎么生成一张猫的图片', '不要生成图片，只解释原理',
    'Which models can generate images?', 'Can you generate images?',
    'Can you tell me which models generate images?', 'How do I create an image?',
    '分析这张图片', '解释图片里的内容',
  ]) assert.equal(isImageGenerationRequest(question), false, question)
})

test('actual image requests still route to image generation', () => {
  for (const request of [
    '帮我生成一张猫的图片', '生成一张图', '生成图片：一只猫', '帮我画一张猫',
    '请绘制一张森林插画', '做一张海报', '创建图片', '为我生成一个软件图标',
    '能不能帮我画一张猫？', '生成一张描述春天景色的图片',
    'Generate an image of a cat', 'Draw an image', 'Create a picture of a forest',
  ]) assert.equal(isImageGenerationRequest(request), true, request)
})

test('image endpoint errors include operation and HTTP status', async () => {
  let endpoint = ''
  const load = createTsLoader({}, { fetch: async url => {
    endpoint = url
    return new Response(JSON.stringify({ error: { message: '内部错误' } }), { status: 500 })
  } })
  const { generateOpenAICompatibleImage } = load('src/main/openaiCompatible.ts')
  await assert.rejects(generateOpenAICompatibleImage({ settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test-key' }, model: 'image-model', prompt: '画一张猫' }), error => {
    assert.match(error.message, /图片生成接口请求失败/)
    assert.match(error.message, /HTTP 500/)
    assert.match(error.message, /内部错误/)
    return true
  })
  assert.equal(endpoint, 'https://mock.invalid/v1/images/generations')
})
