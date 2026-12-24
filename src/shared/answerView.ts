// Absent on existing messages: keep their original renderer and form state.
export type AnswerView = 'markdown' | 'weather' | 'line' | 'bar' | 'interactive' | 'literal'

export function answerView(request: string): AnswerView {
  const text = request.normalize('NFKC').replace(/\x60\x60\x60[\s\S]*?\x60\x60\x60|\x60[^\x60\n]+\x60|^>.*$/gm, '').trim()
  if (/(?:只|仅)(?:用|需|输出|返回|使用)?\s*(?:纯文本|代码|JSON|Markdown)|原样输出|逐字|源码|源代码|示例代码|(?:plain text|markdown|json|code) only/i.test(text)) return 'literal'
  if (/(?:不用|不要|无需|不需要|禁止|关闭|取消|禁用|去掉|避免|不使用|别).{0,12}(?:图表|交互|可视化|openui|仪表盘)|(?:without|no|disable|remove|do not use)\s+(?:an? )?(?:interactive|openui|dashboard|chart)/i.test(text)) return 'markdown'
  if (/(?:生成|创建|保存|导出|写入|下载|编写|制作|修改|输出|设计|写|做|开发|create|generate|export|build)[\s\S]{0,160}(?:文件|代码|网页|HTML|PDF|PPTX?|演示文稿|幻灯片|Excel|xlsx|csv|docx|SVG|JSON|Markdown|file\b|website|source code)/i.test(text)) return 'markdown'
  if (/(?:解释|介绍|什么是|如何|怎么|为什么|原理|区别|教程|是什么|what is|how (?:do|to)|explain)/i.test(text)
    && !/(?:请用|直接生成|请生成|帮我做|展示为|呈现为|请画)/.test(text)) return 'markdown'

  const interactive = /(?:交互式?|可交互|可操作|可筛选|可排序|可填写)(?:的)?(?:数据|销售|分析|趋势|对比|统计|动态|可视化|折线|柱状|条形|饼|雷达|多系列){0,4}(?:界面|视图|面板|图表?|仪表[盘板]|看板|表单|表格|问卷|选择器)|\binteractive\s+(?:\w+\s+){0,3}(?:chart|dashboard|form|table|view|plot|visualization|graph)\b/i
  const requested = /(?:生成|创建|绘制|做|画|制作|展示|显示|提供|给我|渲染|打开|使用|用|启用|切换到|呈现|构建|\b(?:create|make|show|render|use|using|enable|build)\b)/i
  if (/^(?:交互式?(?:图表|表单|界面|仪表盘|看板)|interactive (?:chart|dashboard|form))$/i.test(text)
    || (requested.test(text) && (interactive.test(text) || /(?:使用|用|启用|打开|渲染为|生成|展示为|切换到|\b(?:use|using|render with|show in|enable)\b)\s*openui\b/i.test(text) || /(?:图表|仪表盘|看板|表单).{0,10}(?:可交互|支持筛选|支持切换)/.test(text)))) return 'interactive'

  if (/(?:画|生成|绘制|做|展示|用|显示|plot|draw|show|create|make)/i.test(text)) {
    if (/折线图|line chart/i.test(text)) return 'line'
    if (/柱状图|条形图|bar chart/i.test(text)) return 'bar'
  }
  if (/天气|气温|会下雨|降雨概率|\bweather\b/i.test(text) && !/表格|比较|对比|分析|报告|table/i.test(text)) return 'weather'
  return 'markdown'
}

export function nativeAnswerPrompt(request: string) {
  const mode = answerView(request)
  if (mode === 'weather') return '查证天气后用普通 Markdown 回答。预报完整时用四列表格，表头依次为日期、天气、最高温、最低温，温度为摄氏度数字。地点、建议和来源链接写在表格外。没有可靠数据时直接说明，不填占位值。'
  if (mode === 'line' || mode === 'bar') return '使用 Markdown 两列表格提供图表数据。第一列是项目或时间，第二列表头注明指标和单位，单元格只写数字。保留必要的解释和来源。无数据时直接说明。'
  return ''
}
