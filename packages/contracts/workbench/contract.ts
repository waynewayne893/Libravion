import {flag, int, list, lit, matches, nullable, obj, ref, str, union} from './schema.ts'
import type {Infer, Rule} from './schema.ts'

export const version = '0.1.0'
const id = str('^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,127}$')
const digest = str('^[a-f0-9]{64}$')
const sha = str('^[a-f0-9]{40}$')
const time = str('^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$')
const mock = lit('mock')
const task = {projectId:id, logicalTaskId:id}
const attempt = {...task, stage:id, attempt:int(1)}
const binding = {...attempt, ownerEpoch:int(1), dispatchId:id}
const scope = {...attempt, actorId:id, action:id, target:id, environment:id, scopeHash:digest}
const coord = lit('Active','Standby','Degraded / Low Quota','Failover Pending','Handed Off','Unavailable')
const node = obj({id, projectId:id, templateId:id, inputs:list(id), outputs:list(id), requires:list(id)})
const edge = obj({id, from:id, output:id, to:id, input:id, eventId:nullable(id)})
const workflow = obj({id, projectId:id, revision:int(), nodes:list(node), edges:list(edge)})
const quota = union(
  obj({kind:lit('unknown'), reason:id, remaining:{type:'null'} as Rule<null>}),
  obj({kind:lit('known'), remaining:int(), unit:id, source:id, observedAt:time, validUntil:time})
)
const approval = obj({...scope, requestId:id, source:lit('mock-human','tool','unknown'),
  decision:lit('approve','reject','pending'), reviewerId:nullable(id), at:time, reason:str()})
const auth = obj({...scope, authorizationId:id, issuerId:id, level:lit('R1','R2','R3'),
  dataClass:lit('synthetic'), fee:lit('none'), validFrom:time, validUntil:time, revoked:flag, basis:id})
const event = obj({...binding, eventId:id, streamId:id, seq:int(1), commandId:id,
  instanceId:id, previousRevision:int(), revision:int(1), actorId:id, at:time,
  type:lit('claimed','intent','observed','blocked','released','delivered','reviewed','accepted','rejected'),
  payloadHash:digest, redacted:lit(true)})
const execution = obj({...attempt,
  execution:lit('not_started','queued','running','succeeded','failed','cancelled','blocked'),
  fact:lit('NOT_STARTED','RUNNING','SUCCEEDED','FAILED','CANCELLED','UNKNOWN'),
  stop:lit('NOT_REQUESTED','CANCEL_REQUESTED','STOP_UNKNOWN','STOP_CONFIRMED'),
  ownership:lit('UNCLAIMED','HELD','RELEASE_PENDING','RELEASED')})
const checkpoint = obj({...binding, inputSha:sha, lastSeq:int(), snapshotHash:digest,
  artifactId:id, sourceVersion:lit(version), source:mock})
const definitions = {
  DataSource:mock, Coordinator:coord, Quota:quota, Checkpoint:checkpoint,
  Session:obj({id, agentId:id, runtimeId:id, modelId:nullable(id), projectId:nullable(id),
    surface:lit('chat','terminal','external'), lifecycle:lit('open','detached','closed'),
    resume:lit('resume','continue','history','unsupported','external','archived')}),
  Project:obj({id, governance:lit('personal','governed'), coordinatorId:nullable(id),
    coordinatorEpoch:int(), resourceIds:list(id)}),
  Resource:obj({id, kind:lit('local-dir','cloud-drive','github','cloud-workspace'),
    reference:id, verification:lit('verified','unverified'), mode:lit('metadata-only')}),
  Agent:obj({id, vendor:id, capabilityIds:list(id)}),
  Model:obj({id, agentId:id, midSessionSwitch:id}),
  Account:obj({id, agentId:id, alias:id, quota:ref('Quota',quota)}),
  Runtime:obj({id, environment:lit('local','native-cloud','remote','external-hosted'),
    availability:lit('available','unavailable','unknown')}),
  Role:obj({id, projectId:id, agentId:id, scope:id}),
  Task:obj({...task, issueRefs:list(id), stage:id, dependsOn:list(id), criteriaVersion:id}),
  Attempt:obj({...attempt, inputSha:sha, candidateSha:nullable(sha), executorId:id,
    authorizationId:id, criteriaVersion:id, parameterHash:digest}),
  Dispatch:obj({...binding, target:id, payloadHash:digest, intent:lit('recorded','unknown'),
    runId:nullable(id), observation:lit('started','not-started-confirmed','unknown')}),
  Authorization:auth, Approval:approval,
  Artifact:obj({id, reference:id, bytes:int(), sha256:digest, mediaType:id, authorId:id}),
  Evidence:obj({id, artifactId:id, source:id, method:id, reviewerId:id, at:time,
    result:lit('verified','mismatch','unverified')}),
  Event:event, Execution:execution,
  Review:obj({...attempt, status:lit('pending','passed','failed','blocked'), reviewerId:nullable(id), evidenceId:nullable(id)}),
  Acceptance:obj({...attempt, status:lit('pending','accepted','rejected'), humanId:nullable(id), decisionId:nullable(id)}),
  Delivery:obj({...attempt, authorId:id, deliveryActor:id, artifactHash:digest, target:id,
    status:lit('pending','succeeded','failed','unknown'), remoteSha:nullable(sha)}),
  Node:node, Edge:edge, Workflow:workflow,
  Capability:obj({id, version:id, environment:id, evidenceRef:nullable(id),
    support:lit('NATIVE','CONFIG','PLUGIN','CUSTOM','UNSUPPORTED','UNKNOWN'),
    evidence:lit('DOCUMENTED','STATIC_VERIFIED','RUNTIME_VERIFIED','UNVERIFIED'),
    availability:lit('AVAILABLE','UNAVAILABLE','UNKNOWN'),
    admission:lit('ALLOWED','RESTRICTED','BLOCKED','PENDING')})
}
export type Entities = {[K in keyof typeof definitions]: Infer<typeof definitions[K]>}
export type ProviderResult<T> =
  | {ok:true, value:T, problem?:never}
  | {ok:false, value?:never, problem:{code:string, reason:string, retryable:boolean, evidenceId:string|null}}

const common = {schemaVersion:lit(version), dataSource:mock, requestId:id}
const command = {...common, commandId:id, expectedRevision:int()}
const run = {projectId:id, workflowId:id, revision:int()}
const operations = {
  createSession:ref('Session',definitions.Session),
  switchModel:obj({sessionId:id, modelId:id, capabilityId:id}),
  attachResource:obj({projectId:id, resourceId:id}),
  updateSettings:obj({theme:lit('dark','light','system'),density:lit('default','compact')}),
  observe:ref('Event',event),
  verifyEvidence:ref('Evidence',definitions.Evidence),
  recordReview:ref('Review',definitions.Review),
  recordAcceptance:ref('Acceptance',definitions.Acceptance),
  restoreCheckpoint:ref('Checkpoint',checkpoint),
  claim:obj({...attempt, executorId:id, authorizationId:id, inputSha:sha}),
  recordIntent:ref('Dispatch',definitions.Dispatch),
  reconcile:obj(binding), requestStop:obj(binding), release:obj(binding),
  takeover:obj({...binding, checkpointHash:digest, nextExecutorId:id}),
  decideApproval:ref('Approval',approval), recordDelivery:ref('Delivery',definitions.Delivery),
  saveWorkflow:ref('Workflow',workflow), simulate:obj({...run,fixtureId:id}),
  closeSession:obj({sessionId:id, mode:lit('tab','detach','stop-local','cancel-remote','unlink')})
}
const queries = {
  exportCheckpoint:obj(binding),
  getSnapshot:obj({projectId:nullable(id)}), listEvents:obj({streamId:id, afterSeq:int()}),
  listWorkflows:obj({projectId:id}), getWorkflow:obj(run), validateWorkflow:ref('Workflow',workflow),
  getRun:obj({runId:id}), replay:obj({runId:id, afterSeq:int()})
}
type Fields<T> = {[K in keyof T]: Infer<T[K]>}
export type Commands = {[K in keyof typeof operations]: Fields<typeof command> &
  {operation:K, payload:Infer<typeof operations[K]>}}[keyof typeof operations]

export type Reads = {[K in keyof typeof queries]: Fields<typeof common> &
  {operation:K, payload:Infer<typeof queries[K]>}}[keyof typeof queries]

export type Records = {[K in keyof Entities]: Fields<typeof common> &
  {entity:K, payload:Entities[K]}}[keyof Entities]
export type Message = Commands | Reads | Records
export interface WorkbenchProvider {
  readonly dataSource:'mock'
  query(input:Reads): Promise<ProviderResult<{revision:number, records:Records[]}>>
  dispatch(input:Commands): Promise<ProviderResult<{revision:number, eventIds:string[]}>>
  subscribe(afterSeq:number, receive:(event:Entities['Event'])=>void): ()=>void
}
const envelope = union(
  ...Object.entries(definitions).map(([name]) =>
    obj({...common, entity:lit(name), payload:{$ref:'#/$defs/'+name} as Rule<unknown>})),
  ...Object.entries(operations).map(([name,payload])=>obj({...command,operation:lit(name),payload})),
  ...Object.entries(queries).map(([name,payload])=>obj({...common,operation:lit(name),payload}))
)
export const schema = {$schema:'https://json-schema.org/draft/2020-12/schema',
  $defs:definitions, ...envelope}
export function isMessage(value:unknown): value is Message {
  return matches(envelope,value,definitions)
}
