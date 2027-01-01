import { isLegacyGrok } from '../productAgents.ts'
import { invoke } from '@tauri-apps/api/core'
import { prepareLayout, type LayoutReview, type ProposedLayout } from './layout.ts'
import { validPublication } from './publication.ts'
import { citationsMatch, validCitations, validLocalFiles, validMaterial, validSelection } from './material.ts'
import { conversationText } from '../conversationText.ts'
import { consecutive, matchesPage, nodeStates, runStates } from './events.ts'
import type { LibraryMethod, LibraryPage, MethodConsent, MethodInput, MethodParameter, MethodOrigin, MethodPattern } from './contract.ts'
import { methodTopics, type Topic, type MethodPreview, type OwnedMethod, type MethodPage } from './contract.ts'
import { agents, roleNames, type Agent, type Command, type Destination, type Definition, type DispatchPreview, type Flow,
  type Advice, type Domain, type EventPage, type InputReference, type InputSourceCheck, type WorkflowEvent, type NodeSpec, type Route, type BudgetChange, type ProjectBudget, type Proposal, type Ref, type Summary, type NotePage, type NotePick } from './contract.ts'
import { emptyDraft, isCollaboration, matchesShape, parameterPeer, parameterStep, type CollaborationTemplate } from './collaboration.ts'
import { kinds, layers, limits, policyFields, routable, sameDestination, validDestination, validNotes, validOutputs } from './model.ts'

export type Mutation = Extract<Command, { op: 'control' | 'node' | 'delegate' | 'takeOver' | 'isolate' | 'handoff' | 'publish' | 'followUp' }>

const ask = <T>(projectId: number, request: Command) => invoke<T>('workflow_request', { projectId, request })
const int = (n: number) => Number.isSafeInteger(n) && n >= 0
const text = (value: unknown) => typeof value === 'string'
const texts = (value: unknown) => Array.isArray(value) && value.every(text)
const agent = (value: Agent | null) => value === null || agents.includes(value) || isLegacyGrok(value)
const known = (values: string[], choices: string[]) => texts(values) && new Set(values).size === values.length &&
  values.every(value => choices.includes(value))
const actions = ['complete', 'accept', 'approve', 'revoke', 'reject', 'retry', 'rework', 'assign', 'correct', 'dispatch', 'reconcile', 'stop']

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid workflow response')
}

function checkSummary(row: Summary, projectId: number) {
  check(row && row.projectId === projectId && int(row.id) && row.id > 0 && int(row.revision) &&
    row.revision > 0 && text(row.name) && runStates.includes(row.state) && int(row.updatedAt) &&
    (row.unavailable === undefined || (row.unavailable === true && row.state === 'unknown')))
}

function checkedBudget(b: ProjectBudget, projectId: number): ProjectBudget {
  check(b && b.projectId === projectId && int(b.revision) &&
    (b.revision === 0 ? b.updatedAt === null && b.limits === null : b.updatedAt !== null && int(b.updatedAt) && b.updatedAt > 0) &&
    text(b.stamp) && /^[0-9a-f]{64}$/.test(b.stamp) && [b.usedAgentTurns, b.outstanding, b.unknown].every(int) &&
    b.outstanding <= b.usedAgentTurns && b.unknown <= b.outstanding)
  const l = b.limits
  check(l === null || l && int(l.maxAgentTurns) && l.maxAgentTurns <= 4294967295 && int(l.parallel) &&
    l.parallel >= 1 && l.parallel <= 4)
  const blocked = l && (b.usedAgentTurns >= l.maxAgentTurns || b.outstanding >= l.parallel)
  check(blocked ? text(b.blocked) && !!b.blocked.trim() && conversationText(b.blocked) === b.blocked : b.blocked === null)
  return b
}

export async function projectBudget(projectId: number) {
  return checkedBudget(await ask<ProjectBudget>(projectId, { op: 'projectBudget' }), projectId)
}

export async function setBudget(projectId: number, prior: ProjectBudget, change: BudgetChange) {
  checkedBudget(prior, projectId)
  const b = checkedBudget(await ask<ProjectBudget>(projectId, { op: 'setBudget', stamp: prior.stamp, change }), projectId)
  // The Rust host compares the prior stamp and returns the new limits in
  // the same transaction. Editing a ceiling never registers or settles work.
  check(b.revision === prior.revision + 1 && b.stamp !== prior.stamp &&
    b.updatedAt !== null && b.updatedAt >= (prior.updatedAt ?? 0) && b.usedAgentTurns === prior.usedAgentTurns &&
    b.outstanding === prior.outstanding && b.unknown === prior.unknown &&
    (change.kind === 'remove' ? b.limits === null :
      b.limits?.maxAgentTurns === change.maxAgentTurns && b.limits.parallel === change.parallel))
  return b
}

function checkDefinition(def: Definition) {
  check(def && text(def.name) && text(def.goal) && def.policy &&
    policyFields.every(([key]) => int(def.policy[key])) && Array.isArray(def.nodes) &&
    def.nodes.length && def.nodes.length <= limits.nodes)
  check(def.policy.delegation === undefined || typeof def.policy.delegation === 'boolean')
  for (const node of def.nodes) {
    if (node?.energy !== undefined) {
      const x = node.energy
      const m = x?.candidate
      check(node.kind === 'agent' && x && ['routine','standard','complex'].includes(x.complexity) &&
        ['balanced','planning','economy'].includes(x.preference) && (m === undefined ||
          m && routable(m.agent) && typeof m.model === 'string' && m.model.trim() && m.model.length <= 1024 &&
          !/[\r\n]/.test(m.model) && conversationText(m.model) === m.model))
    }
    check(node && text(node.id) && /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(node.id) &&
      Object.hasOwn(kinds, node.kind) && agent(node.agent) && texts(node.dependsOn) &&
      validOutputs(node) && text(node.title) && text(node.goal) && text(node.context) && text(node.acceptance) &&
      int(node.priority) && validNotes(node.projectNotes) && (!node.projectNotes?.length || node.kind === 'agent') &&
      texts(node.links) && (node.role == null || Object.hasOwn(roleNames, node.role)) &&
      (node.fallback == null || agent(node.fallback)) && (node.blindPeer == null || text(node.blindPeer)))
  }
  check(layers(def.nodes))
}

function checkedRoutes(routes: Route[]) {
  check(Array.isArray(routes) && routes.length <= agents.length &&
    new Set(routes.map(r => r.agent)).size === routes.length)
  for (const r of routes) check(r && routable(r.agent) && r.protocol === (r.agent === 'codex' ? 'app-server' : 'acp') &&
    [r.active, r.unknown, r.replies, r.failures].every(int) && r.replies + r.failures <= 32 &&
    ((r.accepted === undefined && r.reviewed === undefined) || (r.accepted !== undefined && r.reviewed !== undefined &&
      int(r.accepted) && int(r.reviewed) && r.accepted <= r.reviewed && r.reviewed <= r.replies)) &&
    (r.meanMs === null || int(r.meanMs)) && typeof r.preferred === 'boolean' && (r.blocked === null || text(r.blocked)))
}

// The IPC type alone cannot bind a receipt to its project, workflow and node.
// Reject incomplete or unrelated responses instead of inferring a state.
function checked(flow: Flow, projectId: number, id?: number): Flow {
  checkSummary(flow, projectId)
  check(!flow.unavailable)
  check(id === undefined || flow.id === id)
  checkDefinition(flow.definition)
  check(flow.requirementsUnavailable === undefined ||
    flow.requirementsUnavailable === true && !flow.definition.nodes.some(n => n.energy))
  check(flow.budgetUnavailable === undefined || flow.budgetUnavailable === true && flow.projectBudget === undefined)
  check(flow.executionUnavailable === undefined || flow.executionUnavailable === true)
  check(flow.publicationsUnavailable === undefined || flow.publicationsUnavailable === true)
  if (flow.projectBudget !== undefined) check(checkedBudget(flow.projectBudget, projectId).limits)
  check(Array.isArray(flow.nodes) && flow.nodes.length === flow.definition.nodes.length &&
    int(flow.usedAgentTurns) && (flow.expiresAt === null || int(flow.expiresAt)) &&
    known(flow.controls, ['start', 'pause', 'resume', 'stop', 'delete']) && Array.isArray(flow.events))
  const remaining = new Set(flow.definition.nodes.map(node => node.id))
  for (const node of flow.nodes) {
    check(node && remaining.delete(node.id) && nodeStates.includes(node.state) &&
      text(node.detail) && int(node.attempt) && text(node.result) && texts(node.evidence) &&
      (node.requestId === null || text(node.requestId)) && (node.sessionId === null || text(node.sessionId)) &&
      known(node.allowed, actions) && (node.isolated === undefined || (node.state === 'unknown' && typeof node.isolated === 'boolean')))
    if (node.continuedFrom !== undefined) {
      const prior = node.continuedFrom
      check(prior && agent(prior.agent) && int(prior.attempt) && prior.attempt <= node.attempt &&
        (prior.state === 'waiting' ? prior.attempt === 0 : prior.state === 'failed' && prior.attempt > 0 && !!prior.agent) &&
        flow.definition.nodes.some(n => n.id === node.id && n.kind === 'human') &&
        !node.canTakeOver && !node.execution && !node.requestId && !node.sessionId)
    }
    if (flow.budgetUnavailable || flow.executionUnavailable || flow.projectBudget?.blocked) check(!node.allowed.includes('dispatch'))
    if (flow.executionUnavailable) check(node.execution === undefined && !node.allowed.includes('accept'))
    check(validPublication(flow, node))
    if (node.followUp !== undefined) {
      const opt = node.followUp
      const gate = flow.definition.nodes.find(n => n.id === node.id)
      const source = flow.definition.nodes.find(n => n.id === opt?.sourceId)
      check(opt && flow.state === 'active' && !flow.suspended && node.allowed.includes('approve') &&
        node.state === 'waiting' && node.attempt === 0 && gate?.kind === 'approval' &&
        source?.kind === 'agent' && gate.dependsOn.includes(source.id) &&
        flow.nodes.find(n => n.id === source.id)?.state === 'done' &&
        known(opt.auditors, [...agents]) && opt.auditors.every(a => routable(a) && a !== source.agent && a !== source.fallback))
    }
    if (node.localFiles !== undefined) {
      const spec = flow.definition.nodes.find(n => n.id === node.id)
      check(spec?.kind === 'human' && node.handoff === undefined && node.attempt > 0 && node.result.trim() &&
        !node.requestId && !node.sessionId && (node.state === 'done' || node.state === 'stopped') && validLocalFiles(node.localFiles))
    }
    if (node.citations !== undefined) {
      const spec = flow.definition.nodes.find(n => n.id === node.id)
      check(spec && node.handoff === undefined && node.attempt > 0 && node.result.trim() &&
        (node.state === 'done' || node.state === 'stopped') && citationsMatch(flow, spec, node.citations))
    }
    if (node.handoff !== undefined) {
      const h = node.handoff
      const spec = flow.definition.nodes.find(n => n.id === node.id)
      const source = flow.nodes.find(n => n.id === h?.sourceId)
      check(validSelection(h) && spec?.kind === 'human' && spec.dependsOn.length === 1 &&
        spec.dependsOn[0] === h.sourceId && flow.definition.nodes.find(n => n.id === h.sourceId)?.kind === 'agent' &&
        (node.state === 'done' || node.state === 'stopped') && source && h.sourceAttempt === source.attempt &&
        (['stopping','stopped'].includes(flow.state) || (source.state === 'done' && node.result.trim() &&
          source.result.includes(node.result) && validMaterial(h.material, source.result))))
    }
    if (node.decision !== undefined) {
      const d = node.decision
      const owner = flow.definition.nodes.find(n => n.id === node.id)?.kind
      check(d && typeof d === 'object' && (owner === 'agent' || owner === 'approval') &&
        (owner === 'approval' ? node.requestId === null && node.sessionId === null :
          !!node.requestId && !!node.sessionId && node.attempt > 0))
      if (d.kind === 'rejected' || d.kind === 'revoked') {
        const fromSubmission = d.kind === 'rejected' && owner === 'agent'
        check(node.state === 'failed' && node.attempt > 0 && typeof d.reason === 'string' && !!d.reason.trim() &&
          [...d.reason].length <= (fromSubmission || d.kind === 'revoked' ? 512 : 4000) &&
          d.reason === (fromSubmission ? node.detail : node.result) &&
          (!fromSubmission || node.result === '' && node.requestId && node.sessionId))
      } else {
        check(!('reason' in d) && (d.kind === 'pending'
          ? node.state === (owner === 'agent' ? 'submitted' : 'waiting')
          : node.state === 'done' && node.attempt > 0 && d.kind === (owner === 'agent' ? 'accepted' : 'approved')))
      }
    }
    if (node.execution !== undefined) {
      const x = node.execution
      const owner = flow.definition.nodes.find(n => n.id === node.id)
      if (x?.attemptOutcome !== undefined) {
        const outcome = x.attemptOutcome
        check((x.settledAt === null ? outcome === 'running' || outcome === 'unknown' :
          x.settledAt >= x.registeredAt && (outcome === 'done' || outcome === 'failed')) &&
          (node.state === 'running' || node.state === 'unknown' ? outcome === node.state :
            node.state === 'failed' || node.state === 'stopped' ? outcome === 'done' || outcome === 'failed' : outcome === 'done') &&
          (!node.decision || node.decision.kind === 'pending' || outcome === 'done'))
      }
      check(x && owner?.kind === 'agent' && owner.agent && node.requestId && node.sessionId &&
        x.protocol === (owner.agent === 'codex' ? 'app-server' : 'acp') &&
        (owner.agent === 'codex' ? x.catalogEpoch !== null && int(x.catalogEpoch) : x.catalogEpoch === null) &&
        typeof x.instanceId === 'string' && /^[0-9a-f]{64}$/.test(x.instanceId) &&
        [x.runtimeId, x.model, ...(x.effort === null ? [] : [x.effort])].every(v =>
          typeof v === 'string' && !!v.trim() && v.length <= 1024 && conversationText(v) === v) &&
        int(x.registeredAt) && (x.settledAt === null || int(x.settledAt)) &&
        (node.state === 'running' ? ['dispatched', 'running'].includes(x.phase) :
          node.state === 'done' ? x.phase === 'accepted' :
            ['submitted','unknown','stopped','failed'].includes(x.phase) && x.phase === node.state))
    }
    if (node.routes !== undefined) checkedRoutes(node.routes)
    if (node.rework !== undefined) check(Array.isArray(node.rework) && node.rework.every(r => text(r.source) &&
      texts(r.affected) && r.affected.includes(r.source) && r.affected.includes(node.id)))
    if (node.proposals !== undefined) check(Array.isArray(node.proposals) && node.proposals.every(p =>
      text(p.before) && /^[0-9a-f]{64}$/.test(p.digest) && p.child?.kind === 'agent' && p.child.agent === null &&
      p.child.role === 'executor' && p.child.dependsOn.length === 1 && p.child.dependsOn[0] === node.id &&
      [p.child.title, p.child.goal, p.child.acceptance].every(text)))
  }
  checkEvents(flow.events)
  const use = flow.methodUse
  if (use !== undefined) {
    const first = flow.events[0]
    check(use && typeof use.id === 'string' && /^[0-9a-f]{32}$/.test(use.id) && int(use.edition) && use.edition > 0 &&
      first && consecutive(flow.events) && (first.seq === 1 ?
        first.methodOrigin?.id === use.id && first.methodOrigin.edition === use.edition : flow.events.length === 128))
    check(use.structure === 'unavailable' ? Object.keys(use).length === 3 :
      (use.structure === 'matching' || use.structure === 'modified') && Object.keys(use).length === 4 &&
      (use.scope === null || ['software','empirical','research'].includes(use.scope)))
  }
  return flow
}

function checkEvents(events: WorkflowEvent[]) {
  check(Array.isArray(events))
  for (const event of events) {
    check(event && int(event.seq) && int(event.time) && text(event.label) && int(event.attempt) &&
      (event.nodeId === null || text(event.nodeId)) && agent(event.agent) && texts(event.evidence) &&
      (event.result === undefined || text(event.result)) &&
      (event.methodOrigin === undefined || event.seq === 1 && event.nodeId === null && event.state === 'draft' && validOrigin(event.methodOrigin)) &&
      (event.citations === undefined || event.state === 'done' && event.nodeId && event.attempt > 0 &&
        event.agent === null && event.handoff === undefined && validCitations(event.citations)) &&
      (event.localFiles === undefined || event.state === 'done' && event.nodeId && event.attempt > 0 &&
        event.agent === null && !event.requestId && !event.sessionId && event.handoff === undefined &&
        event.result?.trim() && validLocalFiles(event.localFiles)) &&
      (event.handoff === undefined || validSelection(event.handoff)) &&
      (event.rejectionReason === undefined || event.state === 'failed' && event.nodeId && event.attempt > 0 &&
        typeof event.rejectionReason === 'string' && !!event.rejectionReason.trim() &&
        event.label === (event.requestId ? '人工驳回 Agent 成果' : '人工驳回') &&
        (event.requestId ? event.sessionId && !event.result && [...event.rejectionReason].length <= 512 :
          event.result === event.rejectionReason && [...event.rejectionReason].length <= 4000)) &&
      (event.requestId == null || text(event.requestId)) && (event.sessionId == null || text(event.sessionId)) &&
      (nodeStates.includes(event.state) || runStates.includes(event.state)))
  }
}

// Keep the current flow and the old page separate. No page may replace a
// newer observation or confer an action, even when two saves share a time.
export async function earlierEvents(projectId: number, flow: Ref, before: number) {
  check(int(projectId) && projectId > 0 && validRef(flow) && int(before) && before > 1)
  const {id,revision} = flow
  const page = await ask<EventPage>(projectId, { op:'earlierEvents', flow:{id,revision}, before })
  check(matchesPage(page,projectId,{id,revision},before))
  checkEvents(page.events)
  return page
}

export async function list(projectId: number) {
  const rows = await ask<Summary[]>(projectId, { op: 'list' })
  check(Array.isArray(rows))
  for (const item of rows) checkSummary(item, projectId)
  check(new Set(rows.map(item => item.id)).size === rows.length)
  return rows
}

export async function read(projectId: number, id: number) {
  return checked(await ask<Flow>(projectId, { op: 'read', id }), projectId, id)
}

export async function propose(projectId: number, goal: string, review = false) {
  const proposal = await ask<Proposal>(projectId, { op: review ? 'proposeReview' : 'propose', goal })
  checkDefinition(proposal.definition)
  check(texts(proposal.reasons))
  if (proposal.parallelItems !== undefined) {
    const items = proposal.parallelItems
    const tasks = proposal.definition.nodes.filter(node => node.kind === 'agent')
    check(texts(items) && items.length >= 2 && items.length <= 6 &&
      tasks.length === items.length && proposal.definition.policy.parallel === 1 &&
      tasks.every((node, i) => node.id === items[i] && !node.blindPeer &&
        (i === 0 || node.dependsOn.includes(items[i - 1]!))))
  }
  const { definition, reasons, parallelItems } = proposal
  return parallelItems ? { definition, reasons, parallelItems } : { definition, reasons }
}

// Validate the exact handover edges before offering a one-click change
// to dependency order. The default plan has one producer. Only the explicit
// itemized request may add turns and one selection gate per extra item.
export async function proposeProductivity(projectId: number, goal: string, domain: Domain | null, splitItems = false): Promise<Proposal> {
  const p = await ask<Proposal & { domain: Domain }>(projectId, {
    op: 'proposeProductivity', goal, domain, ...(splitItems ? { splitItems:true } : {}),
  })
  check(p && texts(p.reasons) && ['software', 'empirical', 'research'].includes(p.domain) && (!domain || p.domain === domain))
  checkDefinition(p.definition)
  const { policy, nodes } = p.definition
  const count = nodes.filter(n => n.role === 'executor').length
  check(p.definition.goal === goal && (splitItems ? count >= 2 && count <= 4 : count === 1) &&
    policy.maxAgentTurns === count + 3 && policy.parallel === 1 && !policy.delegation &&
    nodes.every(n => !n.agent && !n.fallback && !n.blindPeer && !n.context && !n.links.length && !n.projectNotes?.length && !n.energy))
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((v,i) => v === b[i])
  let index = 0
  function expect(id: string, kind: NodeSpec['kind'], inputs: string[], role?: NodeSpec['role']) {
    const n = nodes[index++]
    check(n && n.id === id && n.kind === kind && n.role === role && same(n.dependsOn, inputs))
  }
  const permission = nodes[1]?.id === 'permission'
  expect('scope','human',[])
  if (permission) expect('permission','approval',['scope'])
  expect('plan','agent',permission ? ['scope','permission'] : ['scope'],'planner')
  expect('brief','human',['plan'])
  const producers: string[] = [], selections: string[] = []
  for (let i = 0; i < count; i++) {
    const suffix = splitItems ? '-' + (i + 1) : ''
    const job = 'produce' + suffix, share = 'share' + suffix
    expect(job,'agent',i ? ['brief',selections[i-1]!] : ['brief'],'executor')
    expect(share,'human',[job])
    producers.push(job)
    selections.push(share)
  }
  expect('review','agent',selections,'auditor')
  expect('verify','human',[...producers,'review'])
  expect('deliver','agent',['verify'],'coordinator')
  expect('accept','approval',[...producers,'review','verify','deliver'])
  check(index === nodes.length)
  const draft = { definition:p.definition, reasons:p.reasons }
  if (p.parallelItems === undefined) return draft
  check(splitItems && !permission && p.domain !== 'software' && texts(p.parallelItems) && same(p.parallelItems,producers))
  return { ...draft, parallelItems:producers, parallelSources:selections }
}

function plainDefinition(definition: Definition) {
  return { ...definition, nodes: definition.nodes.map(({ energy: _, ...node }) => node) }
}

export async function advise(projectId: number, definition: Definition) {
  const a = await ask<Advice>(projectId, { op: 'advise', definition: plainDefinition(definition) })
  const expected = definition.nodes.filter(n => n.kind === 'agent')
  check(a && a.projectId === projectId && typeof a.suspended === 'boolean' &&
    Array.isArray(a.tasks) && a.tasks.length === expected.length)
  checkedBudget(a.projectBudget, projectId)
  a.tasks.forEach((row, i) => {
    check(row?.nodeId === expected[i]!.id)
    checkedRoutes(row.routes)
  })
  return a
}

export async function captureTemplate(projectId: number, flow: Flow) {
  check(flow.projectId === projectId && flow.state === 'done')
  const ref = { id:flow.id, revision:flow.revision }
  const packet = await ask<{projectId:number; flow:Ref; template:unknown}>(projectId, { op:'captureTemplate', flow:ref })
  check(packet?.projectId === projectId && packet.flow?.id === ref.id && packet.flow.revision === ref.revision &&
    isCollaboration(packet.template) && matchesShape(packet.template,flow.definition))
  return packet.template
}

// The template round trip checks the anonymous shape. Personalize only
// reviewed Agent text. Native advise validates the resulting Definition
// without persisting a flow, reserving turns or changing any assignment.
export async function proposeLayout(projectId: number, layout: ProposedLayout, review: LayoutReview): Promise<Proposal> {
  check(int(projectId) && projectId > 0)
  const { template, tasks, goal, hasParallel } = prepareLayout(layout,review)
  const draft = await proposeTemplate(projectId,template,goal)
  const definition = { ...draft.definition, nodes:draft.definition.nodes.map((n,i) =>
    i < tasks.length ? { ...n, ...tasks[i] } : n) }
  check(emptyDraft(template,goal,definition))
  await advise(projectId,definition)
  return { definition, reasons:[
    '根据已核对的布局建立草稿。保留任务名称、角色、目标与验收要求。请重新选择 Agent、模型与轮次。起始为零轮。',
    '依赖与门禁转为人工审批，只传递审批意见和证据。每条交接或交付连线单独选取原文。所有任务交由本人最终验收。',
    ...(hasParallel ? ['并行连线不传递内容。并发上限允许同时派发，实际仍取决于依赖、会话和额度。'] : []),
  ] }
}

export async function proposeTemplate(projectId: number, template: CollaborationTemplate, goal:string): Promise<Proposal> {
  check(isCollaboration(template) && goal.trim() && Array.from(goal).length <= limits.goal)
  const p = await ask<Proposal & {projectId:number}>(projectId, { op:'proposeTemplate',template,goal })
  check(p?.projectId === projectId && texts(p.reasons))
  checkDefinition(p.definition)
  check(emptyDraft(template,goal,p.definition))
  return { definition:p.definition, reasons:p.reasons }
}

export async function save(projectId: number, prior: Ref | null, definition: Definition, origin?: MethodOrigin) {
  if (origin) check(prior === null && validOrigin(origin))
  const requirements = definition.nodes.flatMap(n => n.energy ? [{ nodeId: n.id, ...n.energy }] : [])
  const flow = checked(await ask<Flow>(projectId, { op: 'save', prior, definition: plainDefinition(definition),
    ...(origin ? { origin } : {}), ...(requirements.length ? { requirements } : {}) }), projectId, prior?.id)
  if (origin) check(sameOrigin(flow.events[0]?.methodOrigin, origin))
  check(!flow.requirementsUnavailable && flow.definition.nodes.filter(n => n.energy).length === requirements.length &&
    requirements.every(req => {
      const row = flow.definition.nodes.find(n => n.id === req.nodeId)?.energy
      return row?.complexity === req.complexity && row.preference === req.preference &&
        row.candidate?.agent === req.candidate?.agent && row.candidate?.model === req.candidate?.model
    }))
  check(flow.state === 'draft' && (!prior || flow.revision > prior.revision))
  return flow
}

export async function change(projectId: number, request: Mutation) {
  const result = await ask<Flow | null>(projectId, request)
  if (request.op === 'control' && request.action === 'delete') {
    check(result === null)
    return null
  }
  check(result && result.revision >= request.flow.revision)
  const updated = checked(result, projectId, request.flow.id)
  if (request.op === 'takeOver' && !['stopping','stopped'].includes(updated.state)) {
    const run = updated.nodes.find(n => n.id === request.nodeId)
    check(updated.revision === request.flow.revision + 1 && ['paused','failed'].includes(updated.state) &&
      updated.definition.nodes.some(n => n.id === request.nodeId && n.kind === 'human') &&
      run?.state === 'pending' && run.continuedFrom && !run.result && !run.sessionId && !run.requestId &&
      !run.decision && !run.execution && !run.canTakeOver && !run.handoff && !run.citations?.length && !run.localFiles?.length && !run.evidence.length)
  }
  return updated
}

// Only the saved node identifies the inputs. The display's list is a
// cross-check, never a caller-selected set of records to read.
export async function inputSources(projectId: number, flow: Ref, nodeId: string, expected: readonly InputReference[]) {
  const positive = (n: number) => int(n) && n > 0
  const node = (s: string) => text(s) && /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(s)
  const entry = (s: string) => text(s) && /^[a-f0-9]{32}$/.test(s)
  check(positive(projectId) && validRef(flow) && node(nodeId) && expected.length > 0 && expected.length <= 8)
  const {id,revision} = flow
  const refs = expected.map(({id,version,mode}) => ({id,version,mode}))
  check(refs.every(r=>entry(r.id) && positive(r.version) && ['full','extract'].includes(r.mode)) &&
    new Set(refs.map(r=>r.id)).size === refs.length)
  const result = await ask<InputSourceCheck>(projectId,{op:'inputSources',flow:{id,revision},nodeId})
  check(result?.projectId === projectId && Object.keys(result).length === 5 && result.nodeId === nodeId &&
    result.flow?.id === id && result.flow.revision === revision && Object.keys(result.flow).length === 2 &&
    positive(result.checkedAt) && Array.isArray(result.items) && result.items.length === refs.length)
  const versions = new Map(refs.map(r => [r.id,r.version]))
  const origins = new Map<string,string>()
  for (const [i,item] of result.items.entries()) {
    const ref = refs[i]!
    check(item && Object.keys(item).length === 4 && item.id === ref.id && item.version === ref.version &&
      item.mode === ref.mode && Array.isArray(item.sources) && item.sources.length <= 24)
    const seen = new Set<string>()
    for (const s of item.sources) {
      check(s && Object.keys(s).length === 5 && entry(s.entryId) && positive(s.version) &&
        !seen.has(s.entryId) && (!versions.has(s.entryId) || versions.get(s.entryId) === s.version) &&
        (s.entryId !== ref.id || item.sources.length === 1) && positive(s.flowId) && s.flowId !== id &&
        node(s.nodeId) && positive(s.attempt) && s.attempt <= 4)
      seen.add(s.entryId)
      versions.set(s.entryId,s.version)
      const origin = JSON.stringify([s.flowId,s.nodeId,s.attempt])
      check(!origins.has(s.entryId) || origins.get(s.entryId) === origin)
      origins.set(s.entryId,origin)
    }
  }
  return result
}

export async function readNotes(projectId: number, item: NotePick) {
  check(validNotes([item]))
  const result = await ask<{ projectId: number; item: NotePick; text: string }>(projectId, { op: 'readNote', item })
  check(result && result.projectId === projectId && validNotes([result.item]) &&
    result.item.id === item.id && result.item.version === item.version && result.item.mode === item.mode &&
    result.item.stamp === item.stamp && text(result.text) && result.text.trim() &&
    result.text.length <= 24576 && conversationText(result.text) === result.text)
  return result.text
}

const fingerprint = (s:string) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const publicMethod = (s:string) => typeof s === 'string' && !!s.trim() && s.length <= 2048 && conversationText(s) === s
const sameRef = (a:Ref,b:Ref) => a?.id === b.id && a.revision === b.revision

function validOrigin(o: MethodOrigin) {
  return !!o && Object.keys(o).length === 3 && typeof o.id === 'string' && /^[0-9a-f]{32}$/.test(o.id) &&
    int(o.edition) && o.edition > 0 && fingerprint(o.stamp)
}
const sameOrigin = (a: MethodOrigin | undefined, b: MethodOrigin) =>
  !!a && validOrigin(a) && a.id === b.id && a.edition === b.edition && a.stamp === b.stamp
const validRef = (v: Ref) => v && int(v.id) && v.id > 0 && int(v.revision) && v.revision > 0

function validPattern(p: MethodPattern) {
  return !!p && Object.keys(p).length === 3 && int(p.edition) && p.edition > 0 &&
    isCollaboration(p.template) && Array.isArray(p.outputs) && p.outputs.length === p.template.collaboration.steps.length &&
    p.outputs.every((outputs,i) => validOutputs({ outputs, kind:p.template.collaboration.steps[i]!.task.kind }))
}

export async function methodLibrary(projectId: number, offset = 0) {
  const page = await ask<LibraryPage>(projectId, { op:'methods', action:{ kind:'library', offset } })
  check(page?.projectId === projectId && page.offset === offset && typeof page.more === 'boolean' &&
    Array.isArray(page.items) && page.items.length <= 12 && (!page.more || page.items.length === 12) &&
    new Set(page.items.map(v => v.origin?.id)).size === page.items.length)
  for (const item of page.items) {
    check(item && Object.keys(item).every(k => ['origin','scope','pattern','body','source','history'].includes(k)) &&
      validPattern(item.pattern) && validOrigin(item.origin) && item.pattern.edition === item.origin.edition &&
      (item.scope === null || ['software','empirical','research'].includes(item.scope)) &&
      (item.source === undefined || validRef(item.source) && Object.keys(item.source).length === 2) &&
      publicMethod(item.body) && Array.isArray(item.history) && item.history.length <= 5 &&
      item.history.every(v => validRef(v) && Object.keys(v).length === 3 && runStates.includes(v.state)))
  }
  return page
}

export async function applyMethod(projectId: number, item: LibraryMethod, goal: string, acceptance: string,
  input: MethodInput | null, parameters: MethodParameter[] = []): Promise<Proposal> {
  const { origin, pattern } = item
  const local = new Map<number, MethodParameter>()
  check(validPattern(pattern) && validOrigin(origin) && origin.edition === pattern.edition &&
    Array.isArray(parameters) && parameters.length <= pattern.outputs.length &&
    (input === null || !parameters.length && typeof input?.text === 'string' && Object.keys(input).length === 2))
  const field = (value: string | undefined, limit: number) => value === undefined ||
    typeof value === 'string' && !!value.trim() && [...value].length <= limit && conversationText(value) === value
  const fields: MethodParameter[] = input === null ? parameters : [input]
  for (const param of fields) {
    check(param && Object.keys(param).every(k => ['step','text','acceptance'].includes(k)) && int(param.step) &&
      !local.has(param.step) && (parameterStep(pattern.template,param.step) ||
        parameterPeer(pattern.template,param.step) !== undefined) &&
      (param.text !== undefined || param.acceptance !== undefined) &&
      field(param.text, limits.context) && field(param.acceptance, limits.acceptance))
    local.set(param.step, param)
  }
  for (const [index, parameter] of local) {
    const peer = parameterPeer(pattern.template,index)
    if (peer === undefined) continue
    const other = local.get(peer)
    check(other && other.text === parameter.text && other.acceptance === parameter.acceptance)
  }
  const p = await ask<Proposal & { projectId:number }>(projectId, {
    op:'methods', action:{ kind:'apply', origin, goal, acceptance, input, ...(parameters.length ? {parameters} : {}) },
  })
  check(p?.projectId === projectId && sameOrigin(p.origin, origin) && texts(p.reasons))
  const d = p.definition
  checkDefinition(d)
  check(d.nodes.every((n, i) => {
    const param = local.get(i)
    return n.context === (param?.text ?? '') && (param?.acceptance === undefined || param.acceptance === n.acceptance) &&
      JSON.stringify(n.outputs ?? []) === JSON.stringify(pattern.outputs[i])
  }))
  const gate = d.nodes.find(n => n.kind === 'approval' && !d.nodes.some(other => other.dependsOn.includes(n.id)))
  check(gate?.acceptance === acceptance && (input === null || int(input.step) && input.step < d.nodes.length) &&
    emptyDraft(pattern.template, goal, { ...d, nodes: d.nodes.map(n => ({...n, context:''})) }))
  return { origin, definition:d, reasons:p.reasons }
}

export async function methodPreview(projectId:number, flow:Ref) {
  const p = await ask<MethodPreview>(projectId,{op:'methods',action:{kind:'prepare',flow}})
  check(p?.projectId === projectId && sameRef(p.flow,flow) && fingerprint(p.stamp) &&
    (p.pattern === undefined || validPattern(p.pattern)) &&
    Array.isArray(p.items) && p.items.length && known(p.items.map(v=>v.id),[...methodTopics]) &&
    p.items.every(v=>publicMethod(v.text)))
  return p
}

export async function shareMethod(projectId:number, p:MethodPreview, selected:Topic[], constellation?:MethodConsent) {
  if (constellation) check(p.pattern && p.pattern.edition === constellation.edition)
  check(p.projectId === projectId && selected.length && known(selected,p.items.map(v=>v.id)))
  const result = await ask<{projectId:number;flow:Ref;id:string;selected:Topic[];constellation?:boolean}>(projectId,
    {op:'methods',action:{kind:'share',flow:p.flow,stamp:p.stamp,selected,...(constellation ? { constellation } : {})}})
  check(constellation ? result?.constellation === true : result?.constellation == null || result.constellation === false)
  check(result?.projectId === projectId && sameRef(result.flow,p.flow) && /^[a-f0-9]{32}$/.test(result.id) &&
    JSON.stringify(result.selected) === JSON.stringify(selected))
}

export async function ownedMethods(projectId:number, offset:number) {
  const p=await ask<MethodPage>(projectId,{op:'methods',action:{kind:'owned',offset}})
  check(p?.projectId === projectId && p.offset === offset && typeof p.more === 'boolean' &&
    Array.isArray(p.items) && p.items.length <= 12 && (!p.more || p.items.length === 12) &&
    p.items.every(v=>v && /^[0-9a-f]{32}$/.test(v.id) && fingerprint(v.stamp) &&
      int(v.flow?.id) && v.flow.id>0 && int(v.flow.revision) && v.flow.revision>0 &&
      typeof v.active === 'boolean' && publicMethod(v.body)) && new Set(p.items.map(v=>v.id)).size === p.items.length)
  return p
}

export async function withdrawMethod(projectId:number, item:OwnedMethod) {
  const p=await ask<{projectId:number;withdrawn:string}>(projectId,
    {op:'methods',action:{kind:'withdraw',id:item.id,stamp:item.stamp}})
  check(p?.projectId === projectId && p.withdrawn === item.id)
}

export async function projectNotes(projectId: number, query: string, offset: number, methods = false) {
  const page = await ask<NotePage>(projectId, methods ? {op:'methods', action:{kind:'browse',query,offset}} :
    { op: 'projectNotes', query, offset })
  check(page && page.projectId === projectId && page.offset === offset && typeof page.more === 'boolean' &&
    Array.isArray(page.items) && page.items.length <= 12 && (!page.more || page.items.length === 12))
  for (const item of page.items) {
    check(item && (methods ? item.updatedAt === undefined && item.category === '协作方法' &&
      item.source === '本机其他项目 · 已脱敏' && item.version === 1 && item.body === item.extract &&
      Object.keys(item).length === 7 : item.updatedAt !== undefined && int(item.updatedAt)) && validNotes([{ id: item.id, version: item.version, stamp: item.stamp, mode: 'full' }]) &&
      [item.category, item.source, item.body, item.extract].every(value =>
        typeof value === 'string' && value.trim().length && value.length <= 8192 && conversationText(value) === value))
  }
  check(new Set(page.items.map(item => item.id)).size === page.items.length)
  return page
}

export async function preview(projectId: number, flow: Ref, nodeId: string, sessionId: string, agent: Agent, target?: Destination) {
  check(validDestination(agent, target))
  const { runtimeId, model, effort, catalogEpoch } = target
  const destination = { runtimeId, model, effort, catalogEpoch }
  const result = await ask<DispatchPreview>(projectId, { op: 'preview', flow, nodeId, sessionId, target: destination })
  check(result && result.sessionId === sessionId && result.agent === agent &&
    (result.target === undefined || (result.target && sameDestination(result.target, destination))) &&
    text(result.digest) && /^[0-9a-f]{64}$/.test(result.digest) && text(result.prompt) && result.prompt.trim() &&
    (result.reviewInputs === undefined || result.reviewInputs === true) &&
    (result.sharedAgentInput === undefined || (result.reviewInputs === true && typeof result.sharedAgentInput === 'boolean')) &&
    conversationText(result.prompt) === result.prompt)
  if (result.projectBudget !== undefined) check(checkedBudget(result.projectBudget, projectId).limits && !result.projectBudget.blocked)
  return { ...result, target: destination }
}

// Only the host's short public messages may be shown. Transport errors may
// contain a command, a path or a raw response body.
export function problem(error: unknown, fallback: string) {
  return typeof error === 'string' && /^[\u3400-\u9fff][^\n\r<>]{0,180}$/.test(error)
    ? error : fallback
}
