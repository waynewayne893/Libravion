import type { EventPage, Ref } from './contract.ts'

export const runStates = Object.freeze(['draft', 'active', 'paused', 'stopping', 'stopped', 'done', 'failed', 'unknown'])
export const nodeStates = Object.freeze(['pending', 'running', 'submitted', 'waiting', 'done', 'failed', 'blocked', 'unknown', 'stopped'])

// Sequence numbers are assigned by the ledger. A single save can have
// many events at the same millisecond, including changes to several nodes.
export function consecutive(events: readonly { seq: number }[]) {
  return Array.isArray(events) && events.every((e,i) => Number.isSafeInteger(e?.seq) &&
    e.seq > 0 && (!i || e.seq === events[i-1].seq + 1))
}

export function matchesPage(page: EventPage, projectId: number, flow: Ref, before: number) {
  return page?.projectId === projectId && page.flow?.id === flow.id && page.flow.revision === flow.revision &&
    page.before === before && page.events?.length === Math.min(128,before-1) &&
    consecutive(page.events) && page.events[0]?.seq === before-page.events.length
}
