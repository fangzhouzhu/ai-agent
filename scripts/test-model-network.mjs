import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const messages = [{ role: 'user', content: '请继续' }]
const sse = delta => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n'
const simulatedTimers = (callback, delay) => setTimeout(callback, delay >= 45_000 ? 300 : 0)

for (const [code, expected] of [
  ['ENETUNREACH', '无法连接模型服务'],
  ['UND_ERR_CONNECT_TIMEOUT', '连接模型服务超时'],
]) {
  test(`a simulated ${code} uses the existing retry budget and reports the connection stage`, async () => {
    let requests = 0
    const notices = []
    const load = createTsLoader({}, { setTimeout: simulatedTimers, fetch: async () => {
      requests++
      throw new TypeError('fetch failed', { cause: { code } })
    } })
    const { streamOpenAICompatibleChat } = load('src/main/openaiCompatible.ts')
    await assert.rejects(
      streamOpenAICompatibleChat({
        settings: { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' },
        model: 'fixture', messages, onToken: () => assert.fail('unexpected output'),
        onRetry: notice => notices.push(notice),
      }),
      error => error.code === code && error.message.startsWith(expected),
    )
    assert.equal(requests, 3)
    assert.deepEqual(notices.map(({ attempt, delayMs }) => [attempt, delayMs]), [[1, 750], [2, 1500]])
  })
}

for (const scenario of ['no-headers', 'headers-only', 'idle', 'socket-drop', 'early-eof', 'complete', 'cancel']) {
  test(`online model response handles ${scenario} without replaying a started stream`, async () => {
    let requests = 0
    const server = createServer((request, response) => {
      request.resume()
      requests++
      if (scenario === 'no-headers') return
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.flushHeaders()
      if (scenario === 'headers-only') return
      response.write(sse({ content: '已经生成的正文。' }))
      if (scenario === 'socket-drop') setTimeout(() => response.destroy(), 60)
      if (scenario === 'early-eof') response.end()
      if (scenario === 'complete') response.end('data: [DONE]\n\n')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const { streamOpenAICompatibleChat } = createTsLoader({}, { TextDecoder, setTimeout: simulatedTimers })('src/main/openaiCompatible.ts')
      const controller = new AbortController()
      const tokens = [], notices = []
      const work = streamOpenAICompatibleChat({
        settings: { baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'test' },
        model: 'fixture', messages, signal: controller.signal, onRetry: notice => notices.push(notice),
        onToken: token => {
          tokens.push(token)
          if (scenario === 'cancel') controller.abort(new Error('cancelled by user'))
        },
      })
      if (scenario === 'complete') {
        assert.equal(await work, '已经生成的正文。')
      } else if (scenario === 'cancel') {
        await assert.rejects(work, /cancelled by user/)
      } else {
        const expected = ['no-headers', 'headers-only'].includes(scenario) ? 'FIRST_PACKET_TIMEOUT'
          : scenario === 'idle' ? 'STREAM_IDLE_TIMEOUT' : 'STREAM_DISCONNECTED'
        await assert.rejects(work, { code: expected })
      }
      const noFirstPacket = ['no-headers', 'headers-only'].includes(scenario)
      assert.deepEqual(tokens, noFirstPacket ? [] : ['已经生成的正文。'])
      assert.equal(requests, noFirstPacket ? 3 : 1)
      assert.equal(notices.length, noFirstPacket ? 2 : 0)
    } finally {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    }
  })
}

test('interrupted replies keep their text, diagnostics and tool results in storage and recovery context', () => {
  const { failedReplyUpdate, interruptedReplyContext, modelHistory, toStoredMessage } =
    createTsLoader()('src/renderer/src/types/conversation.ts')
  const reply = {
    id: 'reply', role: 'assistant', content: '已完成第一步。', isStreaming: false,
    toolResults: [{ toolName: 'write_file', result: '已创建 result.txt' }],
    ...failedReplyUpdate({ error: '模型回复中断', retryWithoutTools: true }),
  }
  const stored = toStoredMessage(reply)
  assert.equal(stored.content, reply.content)
  assert.equal(stored.replyError.message, '模型回复中断')
  assert.deepEqual(JSON.parse(interruptedReplyContext(stored)), {
    reply: '已完成第一步。', toolResults: [['write_file', '已创建 result.txt']],
  })
  assert.equal(interruptedReplyContext({ ...stored, replyError: { message: '连接失败', retryWithoutTools: false } }), undefined)
  assert.deepEqual(Array.from(modelHistory([{ ...stored, content: '' }, stored]), message => message.content), [reply.content])
  const legacy = { ...stored, replyError: undefined, toolCalls: [{ toolName: 'write_file', input: {} }] }
  assert.deepEqual(JSON.parse(interruptedReplyContext(legacy)), {
    reply: '', toolResults: [['write_file', '已创建 result.txt']],
  })
})
