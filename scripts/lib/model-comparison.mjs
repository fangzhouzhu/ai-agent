// Same ordered task set, fresh fixture for each attempt. Do not credit a
// fallback with work from a failed or out-of-scope first attempt.
export function compareStrategies(primary, secondary) {
  if (!primary.length || primary.length !== secondary.length || new Set(primary.map(t=>t.id)).size !== primary.length ||
      primary.some((t,i)=>t.id !== secondary[i].id)) throw Error('Expected identical task sets')
  if ([...primary,...secondary].some(t=>t.failures.includes('setup'))) throw Error('Invalid benchmark setup')
  const strategies = [primary.map(t=>[t]),secondary.map(t=>[t]),
    primary.map((t,i)=>t.passed || t.failures.includes('scope') ? [t] : [t,secondary[i]])]
  const rows = strategies.map((attempts,i)=>{
    const all = attempts.flat()
    const sum = key => all.reduce((n,t)=>n+t[key],0)
    const passed = attempts.filter(a=>a.at(-1).passed).map(a=>a[0].id)
    return { strategy:['primary','secondary','primary-then-secondary'][i], passed, successRate:passed.length/primary.length,
      attempts:all.length, elapsedMs:sum('elapsedMs'), reportedTokens:sum('reportedTokens'),
      estimatedTokens:sum('estimatedTokens'), estimatedRounds:sum('estimatedRounds'),
      approvalPrompts:sum('approvals'), humanInterventions:all.every(t=>Number.isSafeInteger(t.humanInterventions) &&
        t.humanInterventions>=0) ? sum('humanInterventions') : null }
  })
  const comparisons=[]
  for (const solo of rows.slice(0,2)) {
    const team=rows[2]
    if (JSON.stringify(team.passed)!==JSON.stringify(solo.passed)) continue
    comparisons.push({ comparedTo:solo.strategy, deltaMs:team.elapsedMs-solo.elapsedMs,
      deltaTokens:team.estimatedRounds || solo.estimatedRounds ? null : team.reportedTokens-solo.reportedTokens,
      deltaApprovalPrompts:team.approvalPrompts-solo.approvalPrompts,
      deltaHumanInterventions:team.humanInterventions===null || solo.humanInterventions===null
        ? null : team.humanInterventions-solo.humanInterventions })
  }
  return { rows, comparisons }
}
