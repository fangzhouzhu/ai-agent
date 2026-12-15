import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const load = createTsLoader()
const { parseAgentSkill } = load('src/main/agentSkillImport.ts')
const { buildSkillPrompt, matchSkillForInput } = load('src/main/skills.ts')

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
