import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createTsLoader } from './lib/load-typescript.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-diagnostics-'))
after(() => fs.rmSync(root, { recursive: true, force: true }))
const load = createTsLoader({ electron: { app: { getPath: () => root } } })
const { sanitizeDiagnosticValue, redactDiagnosticText } = load('src/main/runtime/diagnostics.ts')

test('diagnostics redact nested credentials and file content without changing source data', () => {
  const original = { apiKey: 'private-key', nested: [{ Authorization: 'private-auth', content: 'private-document', count: 3 }], tool: 'write_file' }
  const clean = sanitizeDiagnosticValue(original)
  const serialized = JSON.stringify(clean)
  for (const secret of ['private-key', 'private-auth', 'private-document']) assert.ok(!serialized.includes(secret))
  assert.equal(clean.nested[0].count, 3)
  assert.equal(clean.tool, 'write_file')
  assert.equal(original.apiKey, 'private-key')
  assert.equal(original.nested[0].content, 'private-document')
})

test('diagnostic text masks headers, URL credentials and common inline secrets', () => {
  const text = 'Bearer auth-value Basic basic-value https://user:password@example.com/?api_key=query-secret&token=token-secret&safe=yes ' +
    'apiKey="inline secret" password=pass-secret {"refresh_token":"refresh-secret"}'
  const clean = redactDiagnosticText(text)
  for (const secret of ['auth-value', 'basic-value', 'user:password', 'query-secret', 'token-secret', 'inline secret', 'pass-secret', 'refresh-secret']) {
    assert.ok(!clean.includes(secret), secret)
  }
  assert.ok(clean.includes('safe=yes'))
})

test('diagnostics safely serialize cycles, bigint, errors and accessors within size limits', () => {
  const value = { count: 1n, error: new Error('Bearer hidden-error'), long: 'x'.repeat(5000), list: Array(150).fill('item') }
  value.self = value
  Object.defineProperty(value, 'getter', { enumerable: true, get() { throw new Error('must not execute') } })
  const clean = sanitizeDiagnosticValue(value)
  assert.equal(clean.count, '1')
  assert.equal(clean.self, '[CIRCULAR]')
  assert.equal(clean.getter, '[ACCESSOR]')
  assert.ok(clean.long.length < 4100)
  assert.equal(clean.list.length, 101)
  assert.ok(!JSON.stringify(clean).includes('hidden-error'))
  let deep = {}
  for (let i = 0; i < 100; i++) deep = { nested: deep }
  assert.ok(JSON.stringify(sanitizeDiagnosticValue(deep)).includes('[MAX_DEPTH]'))
})

test('actual log files contain sanitized JSON even for circular extra data', () => {
  const logger = load('src/main/runtime/logger.ts')
  const extra = { api_key: 'disk-secret', content: 'private-file', count: 2n }
  extra.self = extra
  logger.writeAppLog('error', 'test', 'Request failed: Bearer message-secret', extra)
  const line = fs.readFileSync(logger.getCurrentLogFilePath(), 'utf8').trim()
  const parsed = JSON.parse(line)
  assert.equal(parsed.extra.count, '2')
  assert.equal(parsed.extra.self, '[CIRCULAR]')
  for (const secret of ['disk-secret', 'private-file', 'message-secret']) assert.ok(!line.includes(secret))
})

test('traces redact before storage, isolate callers and cap events and externally supplied IDs', () => {
  const trace = load('src/main/runtime/trace.ts')
  const id = trace.createTraceId()
  const event = { type: 'tool_start', traceId: id, tool: 'write_file', args: { content: 'private-trace', apiKey: 'trace-secret', count: 1 }, at: 1 }
  trace.recordTrace(event)
  event.args.count = 2
  let stored = trace.getTrace(id)
  assert.equal(stored[0].args.count, 1)
  assert.ok(!JSON.stringify(stored).includes('private-trace'))
  assert.ok(!JSON.stringify(stored).includes('trace-secret'))
  stored[0].args.count = 3
  assert.equal(trace.getTrace(id)[0].args.count, 1)
  for (let i = 0; i < 205; i++) trace.recordTrace({ type: 'model_start', traceId: id, model: 'mock', messages: 1, at: i })
  stored = trace.getTrace(id)
  assert.equal(stored.length, 200)
  assert.equal(stored.at(-1).at, 204)
  for (let i = 0; i < 105; i++) trace.recordTrace({ type: 'model_start', traceId: `external-${i}`, model: 'mock', messages: 1, at: i })
  assert.equal(trace.listTraces().length, 100)
  assert.equal(trace.getTrace(id).length, 0)
  const cycle = { apiKey: 'preview-secret' }
  cycle.self = cycle
  assert.ok(!trace.previewTraceValue(cycle).includes('preview-secret'))
})

test('support report selects one conversation and emits only bounded public metadata', () => {
  const { observeRequest, supportReport } = load('src/main/runtime/supportReport.ts')
  const run = observeRequest('chat', 'trace-a', Date.now())
  run.model('deepseek-flash · private-profile')
  run.round()
  run.tool('private-service')
  run.approval('apply_patch', false)
  run.fail('网络错误 private-body')
  run.finish('failed')
  observeRequest('other', 'trace-b', Date.now())
  const json = supportReport('1.2.3', 'chat', {
    chatModel: 'deepseek-flash', agentModel: 'sk-private', online: { apiKey: 'private-key' },
    onlineProfiles: [{ id: 'p', baseUrl: 'private-url', modelConfigs: { 'deepseek-flash': { thinking: 'low' } } }],
    activeOnlineProfileId: 'p',
  }, [{ enabled: true, lastSlot: 100, checkedAt: 220, issue: 'private-error', prompt: 'private-prompt' }])
  assert.doesNotMatch(json, /private|trace-b/)
  const report = JSON.parse(json)
  assert.equal(report.build.version, '1.2.3')
  assert.equal(report.models[0].thinking, 'low')
  assert.equal(report.schedules[0].delayMs, 120)
  assert.equal(report.requests[0].traceId, 'trace-a')
  assert.equal(report.requests[0].projectRounds, 1)
  assert.equal(report.requests[0].error, 'connection')
  assert.deepEqual(report.requests[0].approvals, [{tool:'apply_patch',granted:false}])
  assert.equal(JSON.parse(supportReport('1', null, {}, [])).requests.length, 0)
})
