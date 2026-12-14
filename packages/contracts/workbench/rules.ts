// Pure contract predicates for synthetic fixtures. Never a grant for real work.
import {isMessage} from './contract.ts'
import type {Entities as E, Message, ProviderResult} from './contract.ts'

type Attempt = Pick<E['Attempt'],'projectId'|'logicalTaskId'|'stage'|'attempt'>
const sameTask = (a:Attempt,b:Attempt) =>
  a.projectId === b.projectId && a.logicalTaskId === b.logicalTaskId
const sameAttempt = (a:Attempt,b:Attempt) =>
  sameTask(a,b) && a.stage === b.stage && a.attempt === b.attempt
const unique = (ids:string[]) => new Set(ids).size === ids.length

export function validateWorkflow(graph:E['Workflow']): string | null {
  if (!graph.nodes.length) return 'EMPTY_GRAPH'
  const nodes = new Map(graph.nodes.map(n=>[n.id,n]))
  if (nodes.size !== graph.nodes.length || !unique(graph.edges.map(e=>e.id))) return 'DUPLICATE_ID'
  const degree = new Map<string,number>()
  const successors = new Map<string,string[]>()
  for (const n of graph.nodes) {
    if (n.projectId !== graph.projectId) return 'CROSS_PROJECT'
    if (!unique(n.inputs) || !unique(n.outputs)) return 'DUPLICATE_PORT'
    degree.set(n.id,0)
    successors.set(n.id,[])
  }
  const connections = new Set<string>()
  for (const e of graph.edges) {
    const a=nodes.get(e.from), b=nodes.get(e.to)
    if (!a || !b) return 'DANGLING_EDGE'
    if (!a.outputs.includes(e.output) || !b.inputs.includes(e.input)) return 'PORT'
    const key=JSON.stringify([e.from,e.output,e.to,e.input])
    if (connections.has(key)) return 'DUPLICATE_EDGE'
    connections.add(key)
    successors.get(e.from)!.push(e.to)
    degree.set(e.to,degree.get(e.to)!+1)
  }
  const queue = [...nodes.keys()].filter(k=>degree.get(k)===0)
  for (const k of queue) {
    for (const target of successors.get(k)!) {
      const n=degree.get(target)!-1
      degree.set(target,n)
      if (!n) queue.push(target)
    }
  }
  return queue.length === nodes.size ? null : 'CYCLE'
}

function validTime(value:string):boolean {
  const day=value.slice(0,10), instant=Date.parse(value)
  return Number.isFinite(instant) && Number(value.slice(11,13))<24 &&
    new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day
}

function semanticError(m:Message): string|null {
  const p=m.payload
  if (typeof p==='object') {
    for (const key of ['at','validFrom','validUntil','observedAt']) {
      const value=(p as Record<string, unknown>)[key]
      if (typeof value==='string' && !validTime(value)) return 'TIMESTAMP'
    }
    if ('validFrom' in p && Date.parse(p.validFrom)>=Date.parse(p.validUntil)) return 'AUTH_WINDOW'
    if ('runId' in p && 'observation' in p && p.observation==='started' && !p.runId) return 'RUN_UNBOUND'
  }
  if ('operation' in m) {
    // Command and record payloads share the very same invariants.
    const base = {schemaVersion:m.schemaVersion,dataSource:m.dataSource,requestId:m.requestId}
    switch(m.operation) {
      case 'recordReview': return semanticError({...base,entity:'Review',payload:m.payload})
      case 'recordAcceptance': return semanticError({...base,entity:'Acceptance',payload:m.payload})
      case 'recordDelivery': return semanticError({...base,entity:'Delivery',payload:m.payload})
      case 'observe': return semanticError({...base,entity:'Event',payload:m.payload})
      case 'recordIntent':
        return m.payload.intent==='recorded' && m.payload.observation==='unknown' && m.payload.runId===null
          ? null : 'INTENT'
      case 'decideApproval':
        if (m.payload.source!=='mock-human' || !m.payload.reviewerId || m.payload.decision==='pending')
          return 'APPROVAL_SOURCE'
    }
    if (m.operation==='saveWorkflow' && m.expectedRevision!==m.payload.revision) return 'REVISION'
    if (m.operation==='saveWorkflow' || m.operation==='validateWorkflow') return validateWorkflow(m.payload)
    return null
  }
  switch(m.entity) {
    case 'Workflow': return validateWorkflow(m.payload)
    case 'Project': return unique(m.payload.resourceIds) ? null : 'DUPLICATE_RESOURCE'
    case 'Task': return m.payload.dependsOn.includes(m.payload.logicalTaskId) ? 'SELF_DEPENDENCY' : null
    case 'Event': return m.payload.revision===m.payload.previousRevision+1 ? null : 'REVISION'
    case 'Review': return m.payload.status==='passed' && (!m.payload.reviewerId || !m.payload.evidenceId)
      ? 'REVIEW_UNBOUND' : null
    case 'Acceptance': return m.payload.status!=='pending' && (!m.payload.humanId || !m.payload.decisionId)
      ? 'DECISION_UNBOUND' : null
    case 'Delivery': return m.payload.status==='succeeded' && !m.payload.remoteSha ? 'REF_UNVERIFIED' : null
    default: return null
  }
}

export function decode(json:string):ProviderResult<Message> {
  const fail=(code:string):ProviderResult<Message> =>
    ({ok:false,problem:{code, reason:code, retryable:false, evidenceId:null}})
  let m:unknown
  try { m=JSON.parse(json) } catch { return fail('JSON') }
  if (!isMessage(m)) return fail('SCHEMA')
  const error=semanticError(m)
  return error ? fail(error) : {ok:true,value:m}
}

// Context comes from the owner of the synthetic state, never from the request itself.
export function approvalMatches(a:E['Authorization'], p:E['Approval'], expected:{
  requestId:string, authorizationId:string, issuerId:string, reviewerId:string,
  scopeHash:string, now:string
}): boolean {
  const from=Date.parse(a.validFrom), until=Date.parse(a.validUntil)
  const at=Date.parse(p.at), now=Date.parse(expected.now)
  return [a.validFrom,a.validUntil,p.at,expected.now].every(validTime) && a.revoked===false && p.source==='mock-human' && p.decision==='approve' &&
    a.issuerId===expected.issuerId && p.reviewerId===expected.reviewerId &&
    a.authorizationId===expected.authorizationId && p.requestId===expected.requestId &&
    a.scopeHash===expected.scopeHash && p.scopeHash===a.scopeHash && sameAttempt(a,p) &&
    p.actorId===a.actorId && p.environment===a.environment && p.action===a.action &&
    p.target===a.target && from<=at && at<=now && now<until
}

export function quotaUsable(q:E['Quota'], unit:string, now:string, needed:number): boolean {
  return q.kind==='known' && q.unit===unit && [q.observedAt,q.validUntil,now].every(validTime) && Number.isSafeInteger(needed) && needed>0 &&
    q.remaining>=needed && Date.parse(q.observedAt)<=Date.parse(now) && Date.parse(now)<Date.parse(q.validUntil)
}
export function claimConflict(candidate:Attempt, current:readonly E['Execution'][]):boolean {
  return current.some(r=>sameTask(candidate,r) && (r.ownership==='HELD' ||
    r.ownership==='RELEASE_PENDING' || r.fact==='UNKNOWN' || r.fact==='RUNNING' ||
    r.stop==='STOP_UNKNOWN' || r.stop==='CANCEL_REQUESTED'))
}

export function takeoverAllowed(old:E['Execution'], next:E['Attempt'], proof:{
  reconciled:boolean, downstreamStopped:boolean, neverStarted:boolean,
  checkpointHash:string, readbackHash:string, newGrantValid:boolean, previousEpoch:number, nextEpoch:number
}):boolean {
  const stopped=(old.fact==='FAILED' || old.fact==='CANCELLED' || old.fact==='SUCCEEDED') &&
    old.stop==='STOP_CONFIRMED' && proof.downstreamStopped
  const idle=old.fact==='NOT_STARTED' && old.stop==='NOT_REQUESTED' && proof.neverStarted
  return sameTask(old,next) && old.stage===next.stage && next.attempt===old.attempt+1 &&
    old.ownership==='RELEASED' && (stopped || idle) && proof.reconciled && proof.newGrantValid &&
    /^[a-f0-9]{64}$/.test(proof.checkpointHash) && proof.readbackHash===proof.checkpointHash &&
    Number.isSafeInteger(proof.previousEpoch) && proof.previousEpoch>0 &&
    Number.isSafeInteger(proof.nextEpoch) && proof.nextEpoch>proof.previousEpoch
}

export function deliveryPlan(d:E['Delivery']) {
  if (d.status==='unknown' || (d.status==='succeeded' && !d.remoteSha)) return 'RECONCILE'
  return d.status==='succeeded' ? 'VERIFY_REF' : 'AWAIT_DELIVERY_GRANT'
}
export function commandDisposition(previousHash:string | null, incomingHash:string) {
  if (!/^[a-f0-9]{64}$/.test(incomingHash)) return 'CONFLICT'
  if (previousHash===null) return 'CHECK_POLICY'
  return previousHash===incomingHash ? 'REUSE' : 'CONFLICT'
}

export function classifyEvent(current:E['Event'], incoming:E['Event']) {
  if (!sameTask(current,incoming) || incoming.streamId!==current.streamId) return 'CONFLICT'
  if (incoming.eventId===current.eventId) {
    const keys=Object.keys(current) as (keyof E['Event'])[]
    return keys.every(k=>incoming[k]===current[k]) ? 'DUPLICATE' : 'CONFLICT'
  }
  if (incoming.ownerEpoch<current.ownerEpoch ||
      (incoming.stage===current.stage && incoming.attempt<current.attempt)) return 'HISTORY'
  if (!sameAttempt(current,incoming) || incoming.ownerEpoch!==current.ownerEpoch ||
      incoming.instanceId!==current.instanceId || incoming.dispatchId!==current.dispatchId) return 'CONFLICT'
  if (incoming.seq<=current.seq) return 'CONFLICT'
  if (incoming.seq!==current.seq+1) return 'GAP'
  if (incoming.previousRevision!==current.revision || incoming.revision!==current.revision+1) return 'CONFLICT'
  return 'NEXT'
}

export function canComplete(ex:E['Execution'], review:E['Review'], acceptance:E['Acceptance'],
                            executorId:string, evidenceVerified:boolean, delivered:boolean):boolean {
  return sameAttempt(ex,review) && sameAttempt(ex,acceptance) &&
    ex.fact==='SUCCEEDED' && ex.execution==='succeeded' && ex.stop==='STOP_CONFIRMED' &&
    ex.ownership==='RELEASED' && review.status==='passed' && !!review.reviewerId &&
    review.reviewerId!==executorId && !!review.evidenceId && evidenceVerified &&
    acceptance.status==='accepted' && !!acceptance.humanId && !!acceptance.decisionId && delivered
}

export function checkpointMatches(cp:E['Checkpoint'], expected:E['Checkpoint']):boolean {
  return sameAttempt(cp,expected) && cp.ownerEpoch===expected.ownerEpoch &&
    cp.dispatchId===expected.dispatchId && cp.inputSha===expected.inputSha &&
    cp.sourceVersion===expected.sourceVersion && cp.source==='mock' && expected.source==='mock' &&
    cp.artifactId===expected.artifactId && cp.snapshotHash===expected.snapshotHash &&
    cp.lastSeq===expected.lastSeq
}
