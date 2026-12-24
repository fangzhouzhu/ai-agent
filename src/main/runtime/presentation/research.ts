import { z } from 'zod'
import { collectTaskEvidence, evaluateTaskEvidence, describeTaskStrategy, type TaskStrategy, type TaskEvidence } from '../taskStrategy'
import { requestJson, type Model, type Progress } from './planner'
import type { Web } from './pictures'

// Chat has no background workflow. Apply the same source thresholds before
// handing material to the presentation planner.
export async function researchDeck(prompt:string, strategy:TaskStrategy, model:Model,
  signal:AbortSignal, web:Web, progress:Progress) {
  progress('规划资料检索')
  const queries = await requestJson(model,signal, prompt+'\n'+describeTaskStrategy(strategy)
    + '\n仅输出 {"queries":["检索词"]}，2 至 4 条不同的公开检索词。需要官方来源时优先 site: 官方域名。不包含私人资料。',
    obj=>z.object({queries:z.array(z.string().min(1).max(180)).min(1).max(4)}).parse(obj).queries,progress)
  const evidence: TaskEvidence[] = []
  const seen = new Set<string>()
  for (const query of queries) {
    signal.throwIfAborted()
    const results = await web('web_search',{query,maxResults:5})
    for (const url of (results.match(/^https?:\/\/\S+$/gm) || []).slice(0,3)) {
      if (seen.has(url)) continue
      signal.throwIfAborted()
      seen.add(url)
      const item = collectTaskEvidence(await web('fetch_url',{url,publicOnly:true,maxLength:3000}),strategy)
      if (item) evidence.push(item)
      if (evidence.length>=6 && !evaluateTaskEvidence(strategy,evidence).length) break
    }
    if (evidence.length>=6 && !evaluateTaskEvidence(strategy,evidence).length) break
  }
  const issues = evaluateTaskEvidence(strategy,evidence)
  if (issues.length) throw new Error('原文资料不足，未生成演示文稿。'+issues.join('；'))
  return evidence.map(({title,excerpt,url})=>title+'\n'+url+'\n'+excerpt).join('\n\n')
}
