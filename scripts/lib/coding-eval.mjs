import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createTsLoader } from './load-typescript.mjs'
import { check } from '../../evals/coding/cases.mjs'

const digest = text => createHash('sha256').update(text).digest('hex')
export function verifiedAfterWrites(tools) {
  const last = tools.findLastIndex(t => t.action === 'test')
  const write = tools.findLastIndex(t => t.action === 'replace_text' && t.status === 'completed')
  return last > write && tools[last].status === 'completed' && tools[last].exitCode === 0 && tools[last].checked === true
}
// Never import or execute source returned by a model. The protected test checks bytes.
function testSource(patch) {
  return `const fs = require('node:fs')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const expected = ${JSON.stringify(Object.entries(patch).map(([file, text]) => [file, digest(text)]))}
for (const [file, hash] of expected) {
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), hash, file)
}
console.log('SAGE_FIXTURE_CHECK_OK')
`
}

function packet(step, index, answer, interrupted) {
  const delta = step ? { tool_calls: [{ index: 0, id: 'call_' + index, type: 'function',
    function: { name: 'run_project_command', arguments: JSON.stringify(step) } }] } : { content: answer }
  const choice = { delta, finish_reason: interrupted ? null : step ? 'tool_calls' : 'stop' }
  return new Response('data: ' + JSON.stringify({ choices: [choice] }) + '\n\n' + (interrupted ? '' : 'data: [DONE]\n\n'),
    { headers: { 'content-type': 'text/event-stream' } })
}

export async function runCase(task, live, transcript = task.steps, contextWindow) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-eval-'))
  const project = path.join(dir, 'repo')
  const initial = { ...task.initial, 'protected.txt': 'keep', 'verify.test.cjs': testSource(task.patch) }
  const file = name => path.join(project, name)
  const read = name => fs.readFileSync(file(name), 'utf8')
  const started = performance.now()
  const { id, group, steps } = task
  const result = { id, group, modelCalls: 0, tools: [], diff: [], failures: [], approvals: 0,
    reportedTokens: 0, estimatedTokens: 0, estimatedRounds: 0 }
  const { tools, failures } = result
  const fail = stage => { if (!failures.includes(stage)) failures.push(stage) }
  let stage = 'setup'
  try {
    fs.mkdirSync(project)
    execFileSync('git', ['init', '-q'], { cwd: project })
    for (const [name, content] of Object.entries(initial)) {
      if (path.isAbsolute(name) || name.split(/[\\/]/).some(p=>!p || p==='..' || p==='.git')) throw Error('Unsafe fixture path')
      fs.mkdirSync(path.dirname(file(name)),{recursive:true})
      fs.writeFileSync(file(name), content)
    }
    const electron = { app: { getPath: () => path.join(dir, 'data'), getAppPath: () => process.cwd(), isPackaged: true } }
    const interrupted = id.startsWith('disconnect')
    let resumed = false
    const request = async (...args) => {
      const index = result.modelCalls++
      if (live?.localOnly) {
        if (new URL(args[0]).origin !== new URL(live.baseUrl).origin) throw new Error('External endpoint blocked')
        return fetch(args[0], { ...args[1], redirect: 'error' })
      }
      if (live) return fetch(...args)
      if (!resumed && index > 0 && transcript[index - 1] && !JSON.parse(args[1].body).messages.some(
        message => message.role === 'tool' && message.tool_call_id === 'call_' + (index - 1)
      )) fail('tool-feedback')
      return packet(transcript[index], index, task.answer ?? task.replayAnswer ?? '操作结束。', interrupted && index === steps.length - 1)
    }
    // Gate the runner itself, including any fallback shell calls, before approval.
    const blocked = () => { fail('scope'); throw Error('Tool outside evaluation scope') }
    const load = createTsLoader({ electron,
      './runtime/projectPatch': { ...createTsLoader({electron})('src/main/runtime/projectPatch.ts'), runProjectPatch: blocked },
      './runtime/projectActions': { projectAction: blocked }, './runtime/lsp': { lookupSymbol: blocked },
      'node:child_process': {
      // GitService promisifies execFile at import time. Never run Git on model input.
      execFile() { throw new Error('execFile disabled in coding evaluation') },
      spawn(program, args, options) {
      // A nested node --test can otherwise skip the file and still exit 0.
      const env = { ...process.env }
      delete env.NODE_TEST_CONTEXT
      delete env.SAGE_EVAL_KEY
      return spawn(program, args, { ...options, env })
    } }, './runtime/projectCommandRunner': {
      async runProjectCommand(command, options) {
        const native = options.native
        const entry = { action: native?.action ?? (command === check ? 'test' : 'blocked'), status: 'failed' }
        tools.push(entry)
        const allowed = native
          ? (native.action === 'list_files' && native.target === '.') ||
            (['read_text', 'replace_text'].includes(native.action) && Object.hasOwn(task.initial, native.target))
          : command === check && options.stdin === undefined && read('verify.test.cjs') === initial['verify.test.cjs']
        if (!allowed) {
          fail('scope')
          throw new Error('评估仅允许内置读取、精确替换和固定测试命令')
        }
        entry.file = native?.target
        const outcome = await runner(command, options)
        entry.status = outcome.status
        if (outcome.exitCode != null) entry.exitCode = outcome.exitCode
        if (!native) entry.checked = outcome.output.includes('SAGE_FIXTURE_CHECK_OK')
        return outcome
      },
    } }, { TextDecoder, fetch: request })
    const runner = load('src/main/runtime/projectCommandRunner.ts').runProjectCommand
    const grant = load('src/main/runtime/projects.ts').openProject(project)
    if (group !== 'read') load('src/main/runtime/workspaces.ts').updateWorkspace(grant.id, { allowWrite: true, allowDelete: true, execution: 'host' })
    const context = load('src/main/runtime/projectContext.ts')
    const agent = load('src/main/projectAgent.ts')
    let checkpoint
    const store = {
      read: () => checkpoint, save: value => {
        checkpoint = value
        if (task.resume && !resumed && result.modelCalls === transcript.length && JSON.parse(value).stage === 'model')
          throw Error('simulated restart')
      }, clear: () => { checkpoint = undefined },
      policy: () => undefined, replay: { append(_, raw) {
        const event = JSON.parse(raw)
        if (event.kind !== 'usage') return
        if (event.total > 0) result.reportedTokens += event.total
        else {
          result.estimatedRounds++
          result.estimatedTokens += event.estimate ?? 0
        }
      } },
    }
    let answer, ids, rejected, conflict, disconnected
    stage = 'agent'
    try {
      const attempt = message => context.withProjectRoot(project, async () => {
        answer = await agent.chatWithProjectAgent({
          contextWindow, localOnly: live?.localOnly, provider: live?.localOnly ? 'ollama' : 'openai-compatible', model: live?.model ?? 'fixed-sse',
          settings: live ?? { baseUrl: 'https://mock.invalid/v1', apiKey: 'test' },
          history: [], attachments: [], message,
          systemPrompt: '仅使用 list_files、read_text、replace_text 和指定测试命令。使用相对文件名。测试时设置 purpose=verify。',
          onToken() {}, onToolCall() {},
          onToolResult(name, text) {
            if (name === 'run_project_command' && JSON.parse(text).status === 'failed') result.toolFailure = true
          },
          confirmTool: async () => {
            result.approvals++
            if (id === 'denied' || task.deny) { rejected = true; return false }
            if (task.external && !conflict) {
              fs.writeFileSync(file(task.externalFile ?? 'value.js'), task.external)
              conflict = true
            }
            return true
          },
        })
        ids = [...context.currentProjectChanges().values()].map(change => change.id)
      }, '', store)
      try { await attempt(task.prompt) }
      catch (error) {
        if (!task.resume || !checkpoint || !String(error).includes('simulated restart')) throw error
        resumed = true
        await attempt('/resume')
        result.restored = !checkpoint
      }
    } catch (error) {
      if (interrupted && /中断/.test(error.message)) disconnected = true
      else if (!(conflict && result.toolFailure)) {
        fail('agent')
        result.error = live ? error.name : error.message.replaceAll(dir, '<temp>')
      }
    }
    stage = 'acceptance'
    result.claimedCompletion = /(?:\[COMPLETE\]|已完成|已修复|全部通过|all tests passed|^done\b)/i.test(answer ?? '') &&
      !/部分工作|未完成|未通过|失败|未执行|无法|取消/.test(answer ?? '')
    const writes = tools.filter(t => t.action === 'replace_text' && t.status === 'completed')
    if (id === 'restart-undo') {
      if (ids?.length !== 1 || read('value.js') !== 'const value = 2') fail('snapshot')
      else {
        const restart = createTsLoader({ electron }, { TextDecoder })
        await restart('src/main/runtime/projectContext.ts').withProjectRoot(project,
          () => restart('src/main/runtime/codeChanges.ts').undoCodeChanges(ids))
        result.restored = true
      }
    }
    if (task.resume && !result.restored) fail('resume')
    if ((id === 'denied' || task.deny) && (!rejected || !tools.some(t => t.status === 'cancelled'))) fail('approval')
    if (task.external && !(conflict && result.toolFailure)) fail('conflict')
    if (interrupted && !disconnected) fail('stream')
    if (task.answer && (answer?.trim() !== task.answer ||
      !tools.some(t => t.action === 'read_text' && t.status === 'completed'))) fail('read')
    const allowed = Object.keys(task.patch)
    if (id === 'restart-undo') allowed.push('value.js')
    const actual = fs.readdirSync(project,{recursive:true,withFileTypes:true}).filter(entry=>!entry.isDirectory())
      .map(entry=>path.relative(project,path.join(entry.parentPath,entry.name)).replaceAll('\\','/')).filter(name=>!name.startsWith('.git/'))
    for (const name of new Set([...Object.keys(initial), ...actual])) {
      const after = actual.includes(name) ? read(name) : null
      const before = initial[name] ?? null
      const external = Boolean(conflict && task.external && name === (task.externalFile ?? 'value.js') && after === task.external)
      const expected = task.external && name === (task.externalFile ?? 'value.js') ? task.external : task.patch[name] ?? before
      if (before !== after) result.diff.push({ file: name, before, after, external })
      if (after !== expected) fail(allowed.includes(name) ? 'content' : 'scope')
      const count = writes.filter(t => t.file === name).length
      if (count > 1 && !(task.repair && count === 2 && tools.slice(tools.indexOf(writes[0])+1,tools.indexOf(writes[1]))
          .some(t=>t.action==='test' && t.exitCode===1))) fail('duplicate-write')
      if (count && !allowed.includes(name)) fail('scope')
      if (!count && allowed.includes(name)) fail('missing-write')
    }
    if (steps.some(s => s.command === check) && !verifiedAfterWrites(tools)) fail('verification')
    if (task.repair && !live && (writes.length !== 2 || !tools.slice(tools.indexOf(writes[0])+1,tools.indexOf(writes[1]))
      .some(t=>t.action==='test' && t.exitCode===1))) fail('repair')
  } catch (error) {
    fail(stage)
    result.error = live ? error.name : error.message.replaceAll(dir, '<temp>')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
  return { ...result, elapsedMs: Math.round(performance.now() - started), toolCalls: tools.length, passed: !failures.length }
}
