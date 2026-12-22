export type QueryKind =
  | "realtime-fact"
  | "realtime-recommendation"
  | "local-action"
  | "static-knowledge"
  | "casual-chat";

const REALTIME_TIME_REGEX =
  /(今天|现在|当前|今日).*(日期|时间|几点|几号|星期几|周几|哪天)|((what|which)\s+day\s+is\s+it)|(today'?s?\s+date)|current\s+(date|time)/i;
const DIRECT_TIME_REGEX =
  /^(?:请问\s*)?(?:(?:现在|当前)?几点(?:钟)?(?:了)?|(?:今天|今日)?(?:是)?(?:几号|几月几号|星期几|周几|哪天)(?:了)?|(?:今天|今日|现在|当前)?(?:的)?(?:时间|日期)(?:是?(?:什么|多少)|是几月几号)?|(?:现在|今天|当前)是什么(?:时间|日期)|what time is it|current (?:time|date)|today'?s date|what day is it)$/i;
const TIME_TOOL_REQUEST =
  /^(?:(?:实际)?调用|检查|查询|查(?:一下|下)?|获取|告诉我)\s*(?:(?:当前|现在|本地)时间|北京时间|现在几点(?:了)?)(?:工具)?\s*(?:\(([\w+-]+(?:\/[\w+-]+)*)\))?$/i;
const CALCULATION_REQUEST =
  /^(?:(?:调用)?计算器|计算(?:一下)?|算(?:一下|一算|下)?|calculate\b)\s*[:：]?\s*/i;
const TOOL_REQUEST_PREFIX = /^(?:(?:请(?!问)|顺便|再|然后|同时|并|帮我|and\b)\s*)*/i;
const TOOL_REQUEST_SEPARATOR =
  /(?:和|以及|并(?:且)?|同时|顺便|\band\b)\s*(?=调用|计算|算|查询|查[下当]|检查|告诉我|当前时间|现在几点|calculate\b|what time is it\b)/i;
const TIME_CALCULATION_NOTE =
  /^(?:(?:[\w-]+\s+)?(?:只读)?工具(?:调用)?(?:测试|验证)|两个结果都要|(?:最后\s*)?(?:请\s*)?分别(?:给出|返回)(?:(?:本地|当前)?时间和(?:精确)?(?:整数|计算结果)|两个结果)|若有工具不可用|请明确说明|(?:请\s*)?(?:不要|无需|不用)(?:读写|读取|写入)文件)$/i;
const REALTIME_INFO_REGEX =
  /((今天|今日|当前|现在|最新|最近|实时|20\d{2}年?).*(股市|a股|港股|美股|股票|大盘|指数|行情|市场|新闻|资讯|金价|油价|热点|比赛|票房))|((股市|a股|港股|美股|股票|大盘|指数|行情|市场|新闻|资讯|金价|油价|热点).*(怎么样|如何|多少|走势|情况|消息|动态|表现))/i;
const RECOMMENDATION_CATEGORY_REGEX =
  /(手机|电脑|笔记本|平板|耳机|显卡|处理器|相机|电视|空调|冰箱|洗衣机|汽车|车型|餐厅|酒店|旅游|模型|ai 模型|ai模型)/i;
const RECOMMENDATION_INTENT_REGEX =
  /(最好|推荐|排行|排名|值得买|性价比|怎么选|选哪个|买哪个|哪款好|哪个好)/i;
const RECOMMENDATION_TIME_REGEX = /(今年|最近|最新|目前|现在|当前|20\d{2}年?)/i;
const TOOL_INTENT_REGEX =
  /(读取文件|读文件|写文件|创建文件|新建文件|保存文件|生成文件|删除文件|列出目录|搜索文件|桌面|电脑桌面|desktop|当前时间|当前日期|今天几号|今天是几号|今天几月几号|今天星期几|今天周几|今天是哪天|几号|几月几号|星期几|周几|日期|几点|计算|换算|单位|联网|搜索|网页|链接|url|clipboard|copy|read file|write file|create file|new file|save file|delete file|list directory|search files|time|date|today|day of week|calculate|calculator|unit convert|web search|fetch|股市|a股|港股|美股|股票|大盘|指数|行情|新闻|资讯|上证|深证|沪深|金价|油价|生成pdf|生成ppt|生成报告|写报告|分析报告|投资报告|研究报告|pdf|ppt|pptx|报告|演示文稿|幻灯片)/i;
const CASUAL_CHAT_REGEX =
  /^(你好|您好|嗨|hi|hello|在吗|早上好|下午好|晚上好|谢谢|好的|ok|嗯|好)$/i;
const KNOWLEDGE_INTENT_REGEX =
  /(知识库|文档|文件|资料|材料|原文|上下文|根据|依据|上传|检索|查找|总结|概括|摘要|讲了什么|说了什么|主要内容|出处|来源|引用|pdf|word|docx|txt|表格|合同|手册|报告|政策|说明书)/i;

const LOCAL_SYSTEM_HINTS = [
  "我的电脑",
  "我这台电脑",
  "当前运行",
  "正在运行",
  "运行哪些软件",
  "开着哪些软件",
  "打开了哪些软件",
  "查看进程",
  "列出进程",
  "查看软件",
  "查看应用",
  "task manager",
  "process",
  "processes",
  "running apps",
  "running programs",
];

export function isCasualChatQuery(message: string): boolean {
  return CASUAL_CHAT_REGEX.test(message.trim().toLowerCase());
}

export function isImageGenerationRequest(message: string): boolean {
  const text = message.trim();
  if (!text) return false;
  if (/^(?:请)?(?:不要|不用|别|无需|不需要).{0,30}(?:生成|画|创建|制作)/i.test(text)) return false;
  // Asking about image-generation capabilities is ordinary conversation.
  const informational = /^(?:请(?:你)?\s*)?(?:请问|我想知道|我想了解|想了解|想知道|告诉我|介绍|解释|说明|推荐|列出|比较|对比|如何|怎么|怎样|为什么|哪些|哪个|哪种|哪款|什么|有没有|是否有|what\b|which\b|how\b|why\b)/i;
  if (informational.test(text) || /^(?:请)?(?:帮我|给我)(?:介绍|解释|推荐|比较|查一下|查查)/i.test(text)) return false;
  if (/^(?:支持|可以|能够|能)?(?:生成图片|生成图像|生图|画图|绘图)(?:的)?(?:模型|工具|软件|平台|服务|接口)/i.test(text)) return false;
  if (/^(?:(?:你|您|当前模型|这个模型|该模型).{0,8})?(?:能|可以|支持|能否|能不能|可不可以)(?:直接)?(?:生成图片|生成图像|生图|画图|绘图)[吗么？?。\s]*$/i.test(text)) return false;
  if (/^can\s+(?:you|this\s+model)\s+(?:generate|create|draw)\s+(?:an?\s+)?(?:images?|pictures?)[?.!\s]*$/i.test(text)) return false;
  if (/^(?:can|could|would)\s+you\s+(?:tell|explain|recommend|list)\b/i.test(text)) return false;
  if (/(?:哪些|什么|哪种|哪款|哪个).{0,12}(?:模型|工具|软件|平台|服务|接口)/i.test(text) && !/^(?:请)?(?:帮我|给我|为我)(?:生成|画|绘制|制作|创建)/.test(text)) return false;

  const explicitAction = /^(?:请(?:你)?|麻烦(?:你)?|能不能|能否|可以)?\s*(?:帮我|给我|为我|帮忙)?\s*(?:生成|画|绘制|创建|制作|做)/i.test(text);
  if (!explicitAction && /(分析|识别|描述|解释|看看|看下|ocr|读图|图片里|图里)/i.test(text)) return false;
  if (!explicitAction && /(?:模型|工具|软件|平台|服务|接口).{0,30}(?:生成图片|生成图像|生图|画图).{0,16}(?:吗|么|有哪些|哪个|推荐|\?|？)/i.test(text)) return false;
  return /(?:生成|创建|制作|绘制|画|做)[^。！？\n]{0,60}(?:图片|图像|插画|海报|壁纸|头像|封面|图标|照片|logo|图(?=$|[，,：: ]))|(?:帮我画|画一张|画一幅)|\b(?:draw|generate|create)\s+(?:me\s+)?(?:an?\s+)?(?:images?|pictures?|illustrations?|posters?|logos?)\b/i.test(text);
}

export function isDirectCurrentTimeQuery(message: string): boolean {
  return DIRECT_TIME_REGEX.test(message.trim().replace(/[？?。！!.]+$/, '').trimEnd());
}

export function getDirectTimeQuery(message: string): { timezone: string; expression?: string } | null {
  if (isDirectCurrentTimeQuery(message)) return { timezone: 'Asia/Shanghai' };

  let timezone: string | undefined;
  let expression: string | undefined;
  const clauses = message.split(/[，。！？?!；;\r\n]+|(?<!\d),|,(?!\d)/);
  for (const rawClause of clauses) {
    const clause = rawClause.trim().normalize('NFKC');
    if (!clause || TIME_CALCULATION_NOTE.test(clause)) continue;

    for (const segment of clause.split(TOOL_REQUEST_SEPARATOR)) {
      const part = segment.trim().replace(TOOL_REQUEST_PREFIX, '');
      if (!part) continue;
      const timeRequest = part.match(TIME_TOOL_REQUEST);
      if (!timezone && (timeRequest || isDirectCurrentTimeQuery(part))) {
        timezone = timeRequest?.[1] ?? 'Asia/Shanghai';
        continue;
      }

      if (!expression && CALCULATION_REQUEST.test(part)) {
        const math = part.replace(CALCULATION_REQUEST, '')
          .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
        const parsed = extractMathExpression(math);
        if (parsed) {
          expression = parsed;
          continue;
        }
      }

      // Leave requests with other work to the regular agent flow.
      return null;
    }
  }
  return timezone ? { timezone, expression } : null;
}

export function isRealtimeFactQuery(message: string): boolean {
  const text = message.trim().toLowerCase();
  return REALTIME_TIME_REGEX.test(text) || isDirectCurrentTimeQuery(text);
}

export function isRealtimeRecommendationQuery(message: string): boolean {
  return (
    RECOMMENDATION_CATEGORY_REGEX.test(message) &&
    RECOMMENDATION_INTENT_REGEX.test(message) &&
    RECOMMENDATION_TIME_REGEX.test(message)
  );
}

export function shouldUseWebSearchForQuery(message: string): boolean {
  return /天气|汇率|\b(?:weather|exchange rates?|currency conversion)\b/i.test(message) || REALTIME_INFO_REGEX.test(message) || isRealtimeRecommendationQuery(message);
}

export function isLocalActionQuery(message: string): boolean {
  return (
    /https?:\/\//i.test(message) || TOOL_INTENT_REGEX.test(message) ||
    LOCAL_SYSTEM_HINTS.some((hint) => message.includes(hint))
  );
}

export function isKnowledgeBaseQuery(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || isCasualChatQuery(text)) return false;
  return KNOWLEDGE_INTENT_REGEX.test(text);
}

export function detectQueryKinds(message: string): Set<QueryKind> {
  const kinds = new Set<QueryKind>();
  if (isCasualChatQuery(message)) {
    kinds.add("casual-chat");
  }
  if (isRealtimeFactQuery(message)) {
    kinds.add("realtime-fact");
  }
  if (isRealtimeRecommendationQuery(message)) {
    kinds.add("realtime-recommendation");
  }
  if (isLocalActionQuery(message)) {
    kinds.add("local-action");
  }
  if (!kinds.size) {
    kinds.add("static-knowledge");
  }
  return kinds;
}

export function extractMathExpression(message: string): string | null {
  const compact = message.trim()
    .replace(/^(?:请)?(?:帮我)?(?:计算(?:一下)?|算一下)\s*/i, '')
    .replace(/(?:等于多少|是多少|结果是什么|等于|的结果)[？?。!！\s]*$/, '')
    .replace(/[＝=？?\s]/g, '');
  return compact && /^[0-9+\-*/%^().,]+$/.test(compact) && /[+\-*/%^]/.test(compact) ? compact : null;
}
