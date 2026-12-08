/** Remove transport metadata before selecting or displaying conversation text. */
export function stripOpenClawConversationMetadata(content: string): string {
  return content
    .replace(/(?:^|\n)[ \t]*OpenClaw runtime context:(?:\r?\n)[\s\S]*?(?:^|\n)[ \t]*End OpenClaw runtime context\.[ \t]*(?=\r?\n|$)/gm, '')
    .replace(/<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>[\s\S]*?<<<END_OPENCLAW_INTERNAL_CONTEXT>>>/g, '')
    .replace(/^(?:\[[^\]]+\]\s+)?Conversation info \(untrusted metadata\):\s*```json[\s\S]*?```\s*/i, '')
    .trim()
    .replace(/^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})? GMT[+-]\d{1,2}(?::\d{2})?\]\s*/, '');
}

/** Suppress complete and unfinished analysis blocks, including split opening tags. */
export function wechatReplyText(text: string): string {
  return text
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
    .replace(/<(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?$/i, '')
    .trimStart();
}

export function createWechatReplyStream(): (token: string) => string {
  let raw = '';
  let emitted = '';
  return (token) => {
    raw += token;
    const visible = wechatReplyText(raw);
    const delta = visible.slice(emitted.length);
    emitted = visible;
    return delta;
  };
}
