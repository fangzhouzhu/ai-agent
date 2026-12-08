/** Remove transport metadata before selecting or displaying conversation text. */
export function stripOpenClawConversationMetadata(content: string): string {
  return content
    .replace(/(?:^|\n)[ \t]*OpenClaw runtime context:(?:\r?\n)[\s\S]*?(?:^|\n)[ \t]*End OpenClaw runtime context\.[ \t]*(?=\r?\n|$)/gm, '')
    .replace(/<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>[\s\S]*?<<<END_OPENCLAW_INTERNAL_CONTEXT>>>/g, '')
    .replace(/^(?:\[[^\]]+\]\s+)?Conversation info \(untrusted metadata\):\s*```json[\s\S]*?```\s*/i, '')
    .trim();
}
