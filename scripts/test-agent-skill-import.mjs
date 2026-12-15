import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const load = createTsLoader()
const { parseAgentSkill } = load('src/main/agentSkillImport.ts')
const { buildSkillPrompt, matchSkillForInput, getVisibleSkillName } = load('src/main/skills.ts')

test('bundled Anthropic skill can be imported and selected by name', () => {
  const source = fs.readFileSync('build/skills/frontend-design/SKILL.md', 'utf8')
  const draft = parseAgentSkill(source)
  assert.equal(draft.name, 'frontend-design')
  assert.match(draft.systemPrompt, /^# Frontend Design/)
  const match = matchSkillForInput('#frontend-design 改进表单', [{ ...draft, enabled: true, priority: 50, keywords: [] }])
  assert.match(buildSkillPrompt(match?.skill), /# Frontend Design/)
})

test('imports Windows line endings and folded metadata while excluding metadata from the prompt', () => {
  const source = '\uFEFF---\r\nname: ui-review\r\ndescription: >-\r\n  Review form fields\r\n  and focus styles.\r\nmetadata:\r\n  author: example\r\n---\r\n# Review\r\n\r\n---\r\n继续检查'
  assert.deepEqual(JSON.parse(JSON.stringify(parseAgentSkill(source))), {
    name: 'ui-review',
    description: 'Review form fields and focus styles.',
    systemPrompt: '# Review\n\n---\n继续检查',
  })
})

test('rejects unnamed skills, invalid YAML and files without instructions', () => {
  for (const source of [
    '# no frontmatter',
    '---\nname: [invalid\n---\nbody',
    '---\nname: ../escape\ndescription: example\n---\nbody',
    '---\nname: valid\ndescription: example\n---',
  ]) assert.throws(() => parseAgentSkill(source))
})

test('frontend design routes by default but stays outside the managed list', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'centibot-default-skills-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const mocks = { electron: { app: { getPath: () => folder, getAppPath: () => process.cwd() } } }
  const store = createTsLoader(mocks)('src/main/storage.ts')
  const [builtin] = store.getSkills()
  assert.equal(builtin.name, 'frontend-design')
  assert.equal(builtin.enabled, true)
  assert.equal(matchSkillForInput('帮我调整界面设计', [builtin])?.skill.id, builtin.id)
  assert.equal(matchSkillForInput('今天怎么样', [builtin]), null)
  assert.equal(store.getManagedSkills().length, 0)
  assert.equal(getVisibleSkillName(builtin), undefined)
  await store.saveModelSettings({ skills: [{ ...builtin, enabled: false }] })
  await store.saveSkills([{ ...builtin, id: 'custom', name: 'custom-design' }])
  assert.equal(store.getManagedSkills().length, 1)
  const reloaded = createTsLoader(mocks)('src/main/storage.ts').getSkills()
  assert.equal(reloaded.length, 2)
  assert.equal(reloaded.find(skill => skill.id === builtin.id).enabled, false)
  await store.saveModelSettings({ skills: [{ ...builtin, id: 'earlier-import', enabled: false }] })
  assert.equal(store.getSkills().length, 1)
  assert.equal(store.getSkills()[0].id, 'earlier-import')
})
