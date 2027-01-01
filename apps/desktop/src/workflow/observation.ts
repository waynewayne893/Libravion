// A read-only projection of an already checked host response. The project
// supplies choices in memory. Nothing here selects a session or writes a plan.
import type { Flow, NodeRun, NodeSpec, WorkflowPanelProps } from './contract.ts'
import { canTakeOver, needsNewSession } from './model.ts'
import { publicationView, validPublication } from './publication.ts'
import { currentSlot, quotaSummary, recommend, status } from './energy.ts'
import { conversationText } from '../conversationText.ts'

type Panel = Pick<WorkflowPanelProps, 'projectId' | 'sessions' | 'energy'>

// Mirror dispatch::render_from. Only immediate Agent children include this
// result in their prompts. Assignments may change before a send is reviewed.
export function directRecipients(flow: Flow, sourceId: string) {
  return flow.definition.nodes.flatMap(n => n.kind === 'agent' && n.dependsOn.includes(sourceId)
    ? [{ id:n.id, title:n.title, agent:n.agent }]
    : [])
}

export function nodeChoice(n: NodeSpec) {
  const { id, title, kind, agent, role, fallback, blindPeer, goal, acceptance, energy, priority } = n
  return { id, title, kind, agent, role, fallback, blindPeer, goal, acceptance, energy, priority,
    dependsOn: [...n.dependsOn], outputs: n.outputs?.slice() }
}

export function projectState(flow: Flow) {
  const { id, projectId, revision, state, updatedAt, expiresAt, suspended, usedAgentTurns } = flow
  const seq = flow.events.reduce((latest, e) => Math.max(latest, e.seq), 0)
  const use = flow.methodUse
  return { id, projectId, revision, state, updatedAt, expiresAt, suspended, usedAgentTurns,
    ...(use && {methodUse:{edition:use.edition,structure:use.structure,
      ...(use.structure !== 'unavailable' && {scope:use.scope})}}),
    ...(seq > 0 && { lastEvent: seq }), total: flow.nodes.length,
    completed: flow.nodes.filter(run => run.state === 'done').length }
}

export function requestLock(run: NodeRun) {
  if (run.state !== 'unknown' || !run.requestId) return
  return { requestId: run.requestId, attempt: run.attempt, reason: conversationText(run.detail),
    since: run.execution?.registeredAt, isolated: run.isolated }
}

export function canPublish(flow: Flow, spec: NodeSpec, run: NodeRun) {
  return !flow.unavailable && !flow.executionUnavailable && !flow.publicationsUnavailable && !flow.suspended &&
    validPublication(flow, run) &&
    flow.state === 'done' && spec.kind === 'agent' && !!spec.agent && spec.id === run.id && run.state === 'done' &&
    run.attempt > 0 && !!run.requestId?.trim() && !!run.sessionId?.trim() &&
    (!run.decision || run.decision.kind === 'accepted') &&
    (!run.execution?.attemptOutcome || run.execution.attemptOutcome === 'done') &&
    !!run.result.trim() && conversationText(run.result) === run.result
}

function taskEnergy(flow: Flow, spec: NodeSpec, run: NodeRun, panel: Panel | undefined, now: number) {
  const frame = panel?.energy
  if (!panel || !frame || !Number.isFinite(now) || frame.projectId !== flow.projectId ||
      panel.projectId !== flow.projectId || spec.kind !== 'agent') return
  const matching = frame.slots.filter(s => s.agent === spec.agent).map(s => currentSlot(s,now))
  // Expired readings veto the recommendation before they are removed from
  // display. The public slots carry neither runtime ids nor catalog epochs.
  const { ranked } = recommend(flow, spec, run, panel.sessions, frame, now)
  const candidates = ranked.map(({ agent, model, checked, matches }) => ({ agent, model, checked, matches }))
  const slots = matching.length === 1 ? matching.map(({ agent, ready, models, resume, stoppable, samples }) => ({
    agent, ready, models: [...models], resume, stoppable,
    samples: samples.filter(sample => status(sample, now) !== 'stale').map(
      ({ group, sampledAt, expires, allowed, windows }) => ({ group, sampledAt, expires, allowed,
        windows: windows.map(({ name, remaining, reset }) => ({ name, remaining, reset })) })),
  })) : []
  if (!slots.length && !candidates.length && !run.execution) return
  const quota = !flow.executionUnavailable && matching.length === 1 ? quotaSummary(matching[0],run,now) : undefined
  return { evaluatedAt: now, model: run.execution?.model, quota, slots, candidates, suggestion: candidates[0] }
}

// The space chooses its visual layout. A task has only direct dependencies
// and the exact input file references the human attached. Prompt contents,
// file excerpts, project notes and connection details are never copied here.
export function observeTask(flow: Flow, nodeId: string, panel?: Panel, now = Date.now()) {
  if (flow.unavailable || (panel && panel.projectId !== flow.projectId) ||
      (flow.projectBudget && flow.projectBudget.projectId !== flow.projectId)) return
  const spec = flow.definition.nodes.find(n => n.id === nodeId)
  const run = flow.nodes.find(n => n.id === nodeId)
  if (!spec || !run) return
  const budget = !flow.budgetUnavailable ? flow.projectBudget : undefined
  const selected = run.handoff
  const decision = run.decision
  return {
    choice: nodeChoice(spec),
    fields: {
      ...publicationView(flow, spec, run),
      needsNewSession: needsNewSession(flow.definition.nodes,spec),
      canTakeOver: canTakeOver(flow,spec,run),
      inputReferences: (spec.projectNotes ?? []).map(({id,version,mode}) => ({id,version,mode})),
      followUp: run.followUp, routes: run.routes, requirement: flow.requirementsUnavailable ? undefined : spec.energy,
      decision, rejectionReason: decision?.kind === 'rejected' ? decision.reason : undefined,
      lock: requestLock(run), budget, energy: taskEnergy(flow, spec, run, panel, now),
      recipients: directRecipients(flow, spec.id), dependsOn: [...spec.dependsOn], outputs: spec.outputs?.slice(),
      ...(spec.kind === 'human' && run.localFiles?.length && run.state === 'done' && !['stopped','stopping'].includes(flow.state) && {
        localFileCount: run.localFiles.length,
      }),
      ...(run.citations && run.state === 'done' && !['stopped','stopping'].includes(flow.state) && {
        citationSources: run.citations.map(({ sourceId, sourceAttempt }) => ({ sourceId, sourceAttempt })),
      }),
      ...(selected && { delivery: { sourceId: selected.sourceId, sourceAttempt: selected.sourceAttempt,
        files: selected.material.files.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })) } }),
    },
    // 'publish' only opens the excerpt picker. The host rechecks the source
    // and selected text through its own operation, never through op: node.
    allowed: canPublish(flow, spec, run) ? [...run.allowed, 'publish'] : [...run.allowed],
  }
}
