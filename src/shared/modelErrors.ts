export function lacksToolSupport(text: string): boolean {
  return /does not support tools|tools?.{0,30}(?:unsupported|not supported|not available)|(?:unsupported|not support).{0,20}(?:tools?|function calling)|不支持.{0,6}工具/i.test(text);
}

export function lacksModelCredit(text: string): boolean {
  return /subscription_sharing_usage_limit_exceeded|insufficient[_ ](?:balance|quota|credits?)|exceeded your current quota|more credits|credit balance is too low|billing_hard_limit_reached|余额不足|额度不足|欠费|HTTP[_ ]402/i.test(text);
}
