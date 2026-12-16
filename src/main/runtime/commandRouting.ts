import type { ChatMessage } from '../agent';

const localTarget = /[\w-]+\.(?:html?|css|[cm]?[jt]sx?|py|rs|go|java|json|ya?ml|xml|md|txt|csv|svg|sql|toml|ini|sh|ps1|bat)\b|\bhtml\b|(?:源代码|网页|页面|脚本|目录|文件夹|文件|项目|程序|应用|工作区|仓库)/i;
const operation = /创建|新建|写入|写(?:一个|到|进|成)|做一个|生成|保存|落盘|读取|打开|查看|列出|检查|校验|搜索|查找|修改|编辑|重构|修复|替换|删除|重命名|执行|运行|构建|测试|\b(?:create|write|save|read|inspect|check|edit|fix|delete|run|test|build|list|find|search|update|rename)\b/i;
const explanation = /^(?:请问[，, ]*)?(?:如何|怎么|怎样|为什么|什么是|解释|介绍|how\b|why\b|what\b)|只(?:要|给|输出|展示|提供).{0,8}(?:代码|示例|说明|方案)|(?:不要|不用|先别|无需)(?:实际|直接)?(?:创建|新建|修改|写入|保存|落盘|执行|运行)/i;

function explicitCommandRequest(text: string): boolean {
  return !explanation.test(text) && ((operation.test(text) && localTarget.test(text))
    || /(?:执行|运行|执行一下|运行一下)\s*(?:命令|\x60|[A-Za-z])|\b(?:run|execute)\s+(?:git|npm|pnpm|node|python|rg)\b/i.test(text));
}

export function wantsConversationCommands(message: string, history: ChatMessage[]): boolean {
  const text = message.trim();
  if (explicitCommandRequest(text)) return true;
  if (explanation.test(text)) return false;
  const followUp = /^(?:继续|接着|重试|再试|重新(?:来|生成|检查|运行)|再(?:加|改|把|做)|把它|还(?:要|想)|(?:换成|改成)|continue\b|retry\b)/i;
  if (!followUp.test(text)) return false;
  const previous = history.filter(entry => entry.role === 'user');
  while (previous.length && followUp.test(previous.at(-1)!.content.trim()) && !explicitCommandRequest(previous.at(-1)!.content.trim())) previous.pop();
  return explicitCommandRequest(previous.at(-1)?.content.trim() ?? '');
}
