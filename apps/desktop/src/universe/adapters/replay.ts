// Replay is a projection of one checked ledger. It never borrows controls,
// payloads, session handles or the current runtime signal from the live view.
import { conversationText } from '../../conversationText.ts'
import { isLegacyGrok, productForDisplay } from '../../productAgents.ts'
import { agents, type EventPage, type Flow, type Ref, type WorkflowEvent } from '../../workflow/contract.ts'
import { consecutive, matchesPage, nodeStates, runStates } from '../../workflow/events.ts'
import type { PlanetStatus, Space } from '../model.ts'
import { planetStatusFromNodeState } from './workflow.ts'
import type { WorkflowNodeProjection } from './workflowProjection.ts'

type Link = { planetId: string; nodeId: string | null; agent: string | null }
type Scope = { projectId: number; spaceId: string; flow: Ref }
export type ReplayCursor = Scope & { seq: number; layout: string }
export type ReplayEvent = Pick<WorkflowEvent,'seq' | 'nodeId' | 'label' | 'state' | 'agent' | 'attempt'> & {
  eventId: string; planetId: string | null; at: number
}
export type LedgerTimeline = Scope & {
  updatedAt: number; links: readonly Link[]; earlierBefore: number | null; events: readonly ReplayEvent[]
}

function entries(rows: readonly WorkflowEvent[], links: readonly Link[], updatedAt: number) {
  if (!consecutive(rows)) return null
  const result: ReplayEvent[] = []
  for (const {seq,nodeId,time,label,state,agent,attempt} of rows) {
    if (!Number.isSafeInteger(time) || time < 0 || time > updatedAt || typeof label !== 'string' ||
        !Number.isSafeInteger(attempt) || attempt < 0 ||
        (nodeId === null ? !runStates.includes(state) : !nodeStates.includes(state) || typeof nodeId !== 'string') ||
        (agent !== null && !agents.includes(agent) && !isLegacyGrok(agent))) return null
    const link = agent && nodeId && links.find(l => l.nodeId === nodeId && l.agent === productForDisplay(agent))
    result.push({seq,eventId:'event-'+seq,at:time,label:conversationText(label),state,agent,attempt,
      nodeId,planetId:link ? link.planetId : null})
  }
  return result
}

// projectFlow has already excluded ambiguous node bindings. A historical
// owner still appears in the ledger after reassignment, without a planet.
export function projectTimeline(flow: Flow, space: Space, nodes: Record<string, WorkflowNodeProjection>): LedgerTimeline | null {
  const {projectId,id,revision,updatedAt} = flow
  if (space.archived || flow.unavailable || space.projectId !== projectId || space.workflow?.projectId !== projectId ||
      space.workflow.flowId !== id || ![projectId,id,revision].every(n => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(updatedAt) || updatedAt < 0 || new Set(space.planets.map(p=>p.id)).size !== space.planets.length) return null
  const links = space.planets.map(p => {
    const node = nodes[p.id]
    return {planetId:p.id,nodeId:p.nodeId ?? null,agent:node?.agent && node.id === p.nodeId ? productForDisplay(node.agent) : null}
  })
  const events = entries(flow.events,links,updatedAt)
  if (!events) return null
  const first = events[0]?.seq ?? 1
  return {projectId,spaceId:space.id,flow:{id,revision},updatedAt,links,events,earlierBefore:first > 1 ? first : null}
}

export function replayCursor(timeline: LedgerTimeline, seq: number): ReplayCursor {
  const {projectId,spaceId,flow,links} = timeline
  return {projectId,spaceId,flow:{...flow},seq,layout:JSON.stringify(links)}
}

function matches(t: LedgerTimeline, cursor: ReplayCursor) {
  return cursor.projectId === t.projectId && cursor.spaceId === t.spaceId && cursor.flow.id === t.flow.id &&
    cursor.flow.revision === t.flow.revision && cursor.layout === JSON.stringify(t.links)
}

// Call with the current projection when the page arrives, not the one
// captured before the await. The anchor must still be the first event.
export function withEarlierEvents(t: LedgerTimeline, anchor: ReplayCursor, page: EventPage): LedgerTimeline | null {
  if (!matches(t,anchor) || anchor.seq !== t.earlierBefore || !matchesPage(page,t.projectId,t.flow,anchor.seq)) return null
  const earlier = entries(page.events,t.links,t.updatedAt)
  if (!earlier?.length) return null
  const first = earlier[0]!.seq
  return {...t,events:[...earlier,...t.events],earlierBefore:first > 1 ? first : null}
}

export function frameAt(t: LedgerTimeline, cursor: ReplayCursor) {
  if (!matches(t,cursor)) return null
  const planets: Record<string,PlanetStatus> = Object.fromEntries(t.links.map(l=>[l.planetId,l.nodeId ? 'unknown' : 'unlinked']))
  for (const event of t.events) {
    if (event.seq > cursor.seq) break
    // The ledger's running entry records a reservation. A historical
    // runtime observation cannot be reconstructed from a request ID.
    if (event.planetId) {
      planets[event.planetId] = event.state === 'running' ? 'unknown' : planetStatusFromNodeState(event.state)
    } else if (event.nodeId) {
      for (const link of t.links) if (link.nodeId === event.nodeId) planets[link.planetId] = 'unknown'
    }
    if (event.seq === cursor.seq) return {event,planets}
  }
  return null
}
