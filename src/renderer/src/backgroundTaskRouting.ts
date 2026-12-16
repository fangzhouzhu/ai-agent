type Context = {
  projectId?: string | null
  hasAttachments: boolean
  hasKnowledge: boolean
}

// The background runner receives only the prompt. Keep context-dependent work in chat.
export function shouldStartBackgroundTask(text: string, context: Context): boolean {
  if (context.projectId || context.hasAttachments || context.hasKnowledge) return false
  const prompt = text.trim()
  if (/^(?:#|\/)|上文|上面|上述|上次|这段|这项|这些|这件事|它们|它|刚才|之前的|前面|这份|这个|附件|以上内容|接着|继续|根据对话/.test(prompt)) return false
  if (/不要|不用|无需|别在|禁止|不需要|如何|怎么|为什么|什么|哪些|能否|是否|吗[。！!]?$|[？?]|定时|每天|每周|每月|\b(?:how|why|don't|do not)\b/i.test(prompt)) return false

  const request = prompt.replace(/^(?:请|帮我|麻烦|你|给我|先|\s)+/, '')
  if (/^(?:(?:在|放到|转到)?后台(?:帮我)?(?:运行|执行|处理|完成|调研|搜索|整理|生成|分析|收集|查找|对比|写|做)|(?:创建|新建|启动|安排)(?:一个|一项)?后台任务|后台任务[：:])\s*[：:,，]?\s*[^\s：:,，。！!]/.test(request)) return true
  if (/^.+(?:放到|转到|在)后台(?:执行|处理|运行|完成)[。！!]*$/.test(request)) return true
  if (/^(?:please )?(?:run|execute|process) .+ in the background[.!]?$/i.test(request)) return true

  // Independent research with a concrete deliverable can use the task planner and verifier.
  return /^(?:深入|全面|联网|深度)?(?:调研|搜集|收集|搜索|检索|整理|对比|调查|研究).+?(?:生成|输出|撰写|写成|制作|导出|汇总成|整理成|形成).{0,30}(?:报告|表格|演示文稿|PDF|PPT|Excel|Word|文档)/is.test(request)
}
