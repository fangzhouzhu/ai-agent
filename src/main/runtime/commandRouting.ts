import type { ChatMessage } from '../agent';

const explicitEdit = /^(?:请)?(?:用|使用|通过|调用|执行)?\s*(?:一次\s*)?(?:apply_patch|replace_text|create_file)\b/i;
const localTarget = /[\w-]+\.(?:html?|css|[cm]?[jt]sx?|py|rs|go|java|json|ya?ml|xml|md|txt|csv|svg|sql|toml|ini|sh|ps1|bat)\b|\bhtml\b|(?:源代码|网页|页面|脚本|目录|文件夹|文件|项目|程序|应用|工作区|仓库)/i;
const operation = /创建|新建|写入|写(?:一个|到|进|成)|做一个|生成|保存|落盘|读取|打开|查看|列出|检查|校验|搜索|查找|修改|编辑|重构|修复|替换|删除|重命名|执行|运行|构建|测试|\b(?:create|write|save|read|inspect|check|edit|fix|delete|run|test|build|list|find|search|update|rename)\b/i;
const explanation = /^(?:请问[，, ]*)?(?:如何|怎么|怎样|为什么|什么是|解释|介绍|how\b|why\b|what\b)|只(?:要|给|输出|展示|提供).{0,8}(?:代码|示例|说明|方案)/i;
// An explicit text-only turn must not inherit a previous action request.
export function textOnlyRequest(text: string): boolean {
  return replyOnly.test(text.trim()) || /(?:不(?:要|用|必|需要|得)?|禁止|无需|别)(?:再|去|实际|直接)?\s*(?:调用|使用|用)\s*(?:任何|任何的|项目|外部)?\s*工具|\b(?:no tools?|(?:do not|don't|never|without)\s+(?:call(?:ing)?|us(?:e|ing))\s+(?:any\s+)?tools?)\b/i.test(text);
}

const replyOnly = /^(?:请\s*)?(?:只|仅)(?:需|需要|要)?(?:回复|回答|返回|输出)(?!到)|^(?:please\s+)?(?:only (?:reply|respond)|reply only)\b/i;
const prohibitedAction = /(?:不要|不用|不必|不需要|先别|无需|禁止)(?:实际|直接)?\s*(?:读|写|创建|新建|修改|保存|落盘|删除|执行|运行|调用|使用|打开|访问|检查|查看|搜索|列出|分析|梳理|了解)|^(?:请\s*)?别\s*(?:读|写|动|改|碰|分析|梳理|了解)|\b(?:do not|don't|never|without)\s+(?:read|write|create|edit|save|delete|execute|run|open|access|use|analy[sz]e|review|explore)\b/i;
const shellCommand = /(?:执行|运行|执行一下|运行一下)\s*(?:命令|\x60|[A-Za-z])|\b(?:run|execute)\s+(?:git|npm|pnpm|node|python|rg)\b/i;
const analyzeProject = /(?:分析|梳理|了解).{0,12}(?:项目|仓库|代码库)|\b(?:analy[sz]e|review|explore)\s+(?:(?:this|the|current)\s+)*(?:project|repo(?:sitory)?|codebase)\b/i;

function explicitCommandRequest(text: string, inProject: boolean): boolean {
  if (textOnlyRequest(text) || explanation.test(text)) return false;
  if (explicitEdit.test(text)) return true;
  // The operation and its target must belong to the same affirmative clause.
  return text.split(/[，,。！？?!；;\r\n]+|但是|但(?=请|不|先|只)|\s+but\s+/i).some(clause =>
    !replyOnly.test(clause.trim()) && !prohibitedAction.test(clause.trim())
      && (shellCommand.test(clause) || (operation.test(clause) && localTarget.test(clause))
        || (inProject && analyzeProject.test(clause))));
}

// A concrete edit supersedes a previous creation turn, even when introduced by “继续”.
export function namedEditTarget(message: string): string | undefined {
  const clause = message.trim().replace(/^(?:请|帮我|继续|接着|再|直接|[\s，,])+/, '').split(/[，,。！？?!；;\r\n]/, 1)[0];
  if (/建议|方案|说明|思路|示例代码|如何|怎么|是否|不要修改|禁止修改/.test(clause)) return;
  const match = /^(?:(?:给|为|在)\s*(?:现有的?|已有的?)?\s*[\x60"']?([\w./-]+\.[a-z0-9]+)[\x60"']?\s*(?:中|里|上)?\s*(?:加|增加|添加|补充|支持|实现)|(?:修改|编辑|更新|修复)\s*[\x60"']?([\w./-]+\.[a-z0-9]+)\b)/i.exec(clause);
  return match?.[1] ?? match?.[2];
}

// Only affirmative edit instructions can require a write receipt.
export function requestsProjectEdit(message: string): boolean {
  const text = message.trim();
  if (textOnlyRequest(text) || explanation.test(text)) return false;
  if (explicitEdit.test(text) || namedEditTarget(text)) return true;
  return text.split(/[，,。！？?!；;\r\n]+/).some(value => {
    const clause = value.trim();
    if (prohibitedAction.test(clause) || /建议|方案|说明|思路|示例代码|如何|怎么|是否/.test(clause)) return false;
    return /^(?:请|帮我|给我|再|继续|先|然后|并|直接|同时)*\s*(?:修改|编辑|重构|修复|替换|新增|增加|添加|补充|更新|写入)/.test(clause)
      || /^(?:把|将).{1,80}(?:改为|改成|替换为)|^(?:please\s+)?(?:edit|update|replace|fix|refactor|add)\b/i.test(clause);
  });
}

export function wantsNewArtifact(message: string, history: ChatMessage[]): boolean {
  const text = message.trim();
  const previous = history.filter(item => item.role === 'user').at(-1)?.content ?? '';
  const request = !namedEditTarget(text) && /^(继续|接着|重试|再试|(?:直接)?(?:使用|用)\s*(?:在线|CDN)|continue\b|retry\b)/i.test(text)
    ? previous + '\n' + text : text;
  const intent = request.replace(/(?:不要|无需|不用|不必|禁止|已(?:经)?|刚才|之前)(?:再|重新)?(?:新建|创建)|(?:新建|创建)(?:的|过的)/g, '');
  return /新建|创建|另存|重新生成|再(?:写|做|生成)|(?:写|做|生成)(?:一|另|个|新)|\b(?:create|new file|save as)\b/i.test(intent);
}

export function wantsConversationCommands(message: string, history: ChatMessage[], { inProject = false } = {}): boolean {
  const text = message.trim();
  if (textOnlyRequest(text)) return false;
  if (explicitCommandRequest(text, inProject)) return true;
  if (inProject && (namedEditTarget(text) || requestsProjectEdit(text) && /(?:\bREADME\b|单元测试|函数|方法|模块|接口)/i.test(text))) return true;
  if (explanation.test(text) || prohibitedAction.test(text)) return false;
  const followUp = /^(?:继续|接着|重试|再试|重新(?:来|生成|检查|运行)|再(?:加|改|把|做)|把它|还(?:要|想)|(?:换成|改成)|continue\b|retry\b)/i;
  const dependencyFollowUp = /^(?:直接)?(?:使用|用)\s*(?:在线(?:的)?|CDN\b)[^。！？?!\r\n]*(?:就行|即可|就好)[。！!]?$/i;
  const isFollowUp = (value: string) => followUp.test(value) || (inProject && dependencyFollowUp.test(value));
  if (!isFollowUp(text)) return false;
  const previous = history.filter(entry => entry.role === 'user');
  while (previous.length && isFollowUp(previous.at(-1)!.content.trim()) && !explicitCommandRequest(previous.at(-1)!.content.trim(), inProject)) previous.pop();
  return explicitCommandRequest(previous.at(-1)?.content.trim() ?? '', inProject);
}
