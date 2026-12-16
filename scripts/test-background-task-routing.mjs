import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTsLoader } from './lib/load-typescript.mjs'

const { shouldStartBackgroundTask } = createTsLoader()('src/renderer/src/backgroundTaskRouting.ts')
const chat = { hasAttachments: false, hasKnowledge: false }

test('explicit background requests and standalone research deliverables start a task', () => {
  for (const text of [
    '在后台帮我收集本周科技新闻', '请创建一个后台任务：整理竞品信息',
    '帮我整理竞品信息并生成 PDF 报告', '请调研三家厂商，比较价格，然后输出表格',
    '把南京旅游攻略的整理放到后台执行', 'Run the analysis in the background',
  ]) assert.equal(shouldStartBackgroundTask(text, chat), true, text)
})

test('questions, negations, follow-ups, skills and schedules stay in chat', () => {
  for (const text of [
    '明天北京天气怎么样', '如何创建一个后台任务', '后台运行是什么意思',
    '不要在后台执行，直接回答', '帮我在后台执行这个', '整理上面的资料并生成报告',
    '#调研 搜索竞品并导出 PDF', '搜索北京天气', '调研行业数据并生成报告需要多久？',
    '每天在后台执行', '创建一个后台任务', '在后台执行', '在后台执行：',
  ]) assert.equal(shouldStartBackgroundTask(text, chat), false, text)
})

test('project, files and knowledge context take priority over background routing', () => {
  for (const context of [{ projectId: 'project' }, { hasAttachments: true }, { hasKnowledge: true }]) {
    assert.equal(shouldStartBackgroundTask('在后台执行数据分析', { ...chat, ...context }), false)
  }
})
