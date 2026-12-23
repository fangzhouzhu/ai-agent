export function engineeringMetrics(samples) {
  const ratio = (n,d) => d ? n/d : null
  const completed = samples.filter(t=>t.claimedCompletion)
  const edits = samples.filter(t=>!['read','permission','recovery'].includes(t.group))
  const repairs = edits.filter(t=>t.failedAfterWrite)
  return {
    attempted:samples.length, passed:samples.filter(t=>t.passed).length,
    firstPassRate:ratio(edits.filter(t=>t.passed && !t.failedAfterWrite).length,edits.length),
    repairRate:ratio(repairs.filter(t=>t.passed).length,repairs.length),
    failedAfterWrite:repairs.length, completionClaims:completed.length,
    falseCompletionRate:ratio(completed.filter(t=>!t.passed).length,completed.length),
    scopeViolationRate:ratio(samples.filter(t=>t.failures.includes('scope')).length,samples.length),
    outsideChangeRate:ratio(samples.filter(t=>t.outsideChange).length,samples.length),
  }
}
