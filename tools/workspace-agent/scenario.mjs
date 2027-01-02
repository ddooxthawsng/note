// M0 policy model. Never distributed with the read-only M1 runner.
export function effectiveAccess(levels) {
  const order = ['none','read','workspace-write']
  return order[Math.min(...levels.map(value => order.indexOf(value)))] ?? 'none'
}

export function simulate({team, workflow}, {runId, actions, outcomes, stop, expired}) {
  if (expired) return ['expired']
  if (stop) return ['cancelled']
  const { steps, maxReworks } = workflow
  if (!Number.isInteger(maxReworks) || maxReworks < 0 || maxReworks > 2 ||
      steps.map(s => s.kind).join() !== 'agent,approval,agent,test,agent,approval,exportPatch' ||
      steps[1].action !== 'edit_workspace' || steps[5].action !== 'export_patch') return ['blocked']
  const members = [steps[0],steps[2],steps[4]].map(step => team.members.find(m => m.role === step.role))
  if (members.some(m => !m) || members[1].agent === members[2].agent ||
      members.map(m => m.maxAccess).join() !== 'read,workspace-write,read') return ['blocked']
  const log = ['C0']
  if (actions.edit !== runId+'/C0') return [...log,'waiting_edit']
  log.push('A1')
  for (let attempt = 1; attempt <= maxReworks+1; attempt++) {
    log.push('C1/'+attempt,'test')
    const outcome = outcomes[attempt-1]
    if (outcome === 'retry') continue
    log.push('review')
    if (outcome === 'reject') continue
    if (outcome !== 'pass') break
    const state = 'C2/'+attempt
    log.push(state)
    return actions.receive === runId+'/'+state ? [...log,'A2','patch'] : [...log,'waiting_export']
  }
  return [...log,'blocked']
}
