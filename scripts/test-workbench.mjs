import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const load = createTsLoader()
const { prepareHistory, historyBudget } = load('src/shared/chatContext.ts')
const { createToolGuard } = load('src/main/runtime/toolGuard.ts')

test('history is bounded, preserves recent questions, and does not mutate the transcript', () => {
  const history = Array.from({ length: 20 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user', content: '消息' + i, attachments: [i]
  }))
  const result = prepareHistory(history)
  assert.equal(result.recent.length, 6)
  assert.match(result.recent[0].content, /消息12/)
  assert.doesNotMatch(result.notes, /消息13/)
  assert.equal(history[14].content, '消息14')
  assert.equal(result.recent.at(-1).attachments[0], 19)
  history[19].content = '文'.repeat(80000)
  const bounded = prepareHistory(history)
  assert.ok(bounded.characters <= historyBudget)
  assert.equal(bounded.characters, bounded.recent.reduce((sum,m) => sum + m.content.length, 0))
  assert.equal(bounded.recent[0].role, 'user')
  assert.match(bounded.recent.at(-1).content, /截短/)
})

test('repeat guard scopes equivalent arguments and permits configured read retries', () => {
  const guard = createToolGuard()
  guard('write_file', { a: 1, b: 2 })
  guard('write_file', { b: 2, a: 1 })
  assert.throws(() => guard('write_file', { a: 1, b: 2 }), /重复/)
  guard('write_file', { a: 2 })
  createToolGuard()('write_file', { a: 1, b: 2 })
  const readGuard = createToolGuard({ repeatableTools: ['read_file'] })
  for (let i = 0; i < 5; i++) readGuard('read_file', { filePath: 'index.html' })
})

test('explicit skill syntax has precedence over automatic keyword matches and ignores disabled skills', () => {
  const {matchSkillForInput} = load('src/main/skills.ts')
  const skill = {name:'review',enabled:true,priority:1,keywords:['check']}
  const skills = [skill,{...skill,name:'other',priority:99},{...skill,name:'disabled',enabled:false}]
  for(const prefix of ['/', '#', '@']) {
    const hit = matchSkillForInput(prefix+'review check',skills)
    assert.equal(hit.skill.name,'review')
    assert.match(hit.reason,/显式/)
  }
  assert.match(matchSkillForInput('check',skills).reason,/关键词/)
  assert.equal(matchSkillForInput('#disabled',skills),null)
})

test('PDF preview validates size and format before returning an embedded document', t => {
  const {readFilePreview} = load('src/main/runtime/filePreview.ts')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sage-preview-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(dir,'test.PDF')
  fs.writeFileSync(file,'html')
  assert.throws(()=>readFilePreview(file),/格式无效/)
  fs.writeFileSync(file,'%PDF-1.7')
  assert.match(readFilePreview(file).dataUrl,/^data:application\/pdf;base64,/)
  fs.truncateSync(file,8388609)
  assert.throws(()=>readFilePreview(file),/8MB/)
})

test('explicit skill id wins and a deleted or disabled selection never falls back to an automatic match', () => {
  const {matchSkillForInput} = load('src/main/skills.ts')
  const skills = [{id:'qa',name:'QA-REVIEW-42',enabled:true,priority:1,keywords:[]},
    {id:'other',name:'other',enabled:true,priority:99,keywords:['检查']}]
  assert.equal(matchSkillForInput('#other 检查', skills, 'qa').skill.id,'qa')
  skills[0].enabled = false
  assert.throws(()=>matchSkillForInput('检查', skills, 'qa'),/停用/)
  assert.throws(()=>matchSkillForInput('检查', skills, 'missing'),/删除/)
})
