import type { Flow, NodeRun, NodeSpec } from './contract.ts'
import { conversationText } from '../conversationText.ts'

// The v11 project store owns withdrawal. This validates a display snapshot,
// never a delete token, a permission for a provider or evidence of dispatch.
const limit = 24
const counts = (n: number) => Number.isSafeInteger(n) && n >= 0
const fields = ['projectId', 'visibility', 'sourceState', 'count', 'withdrawnCount',
  'supersededCount', 'items', 'truncated', 'canWithdraw']
const itemFields = ['entryId', 'version', 'state']

export function validPublication(flow: Flow, run: NodeRun) {
  const p = run.publicationSummary
  if (flow.publicationsUnavailable) return p === undefined && run.publicationCount === undefined
  if (p === undefined && run.publicationCount === undefined) return true
  if (flow.definition.nodes.find(n => n.id === run.id)?.kind !== 'agent') return false
  if (p === undefined) return !!run.publicationCount && counts(run.publicationCount) // earlier hosts
  if (!p || Object.keys(p).some(k => !fields.includes(k)) || !run.sessionId || !run.requestId ||
      run.attempt < 1 || p.projectId !== flow.projectId || p.visibility !== 'project' ||
      p.sourceState !== (flow.state === 'done' && run.state === 'done' ? 'accepted' : 'invalidated') ||
      ![p.count, p.withdrawnCount, p.supersededCount].every(counts) ||
      p.canWithdraw !== (p.count > 0) || run.publicationCount !== (p.count || undefined)) return false

  const total = p.count + p.withdrawnCount + p.supersededCount
  if (!counts(total) || total === 0 || p.truncated !== (total > limit) || !Array.isArray(p.items) ||
      p.items.length !== Math.min(limit, total)) return false
  const left = { current: p.count, withdrawn: p.withdrawnCount, superseded: p.supersededCount }
  const ids = new Set<string>()
  for (const item of p.items) {
    if (!item || Object.keys(item).some(k => !itemFields.includes(k)) ||
        typeof item.entryId !== 'string' || !/^[0-9a-f]{32}$/.test(item.entryId) || ids.has(item.entryId) ||
        !counts(item.version) || !item.version || typeof item.state !== 'string' ||
        !Object.hasOwn(left, item.state) || --left[item.state] < 0) return false
    ids.add(item.entryId)
  }
  return true
}

export function publicationView(flow: Flow, spec: NodeSpec, run: NodeRun) {
  const reported = validPublication(flow, run)
  const p = reported ? run.publicationSummary : undefined
  const sole = p?.sourceState === 'accepted' && p.count === 1 ? p.items.find(i => i.state === 'current') : undefined
  return {
    publicationCount: reported ? run.publicationCount : undefined,
    publicationSummary: p && {
      ...p, items: p.items.map(({ entryId, version, state }) => ({ entryId, version, state })),
    },
    // The inspector has a slot for one source. Never choose between
    // multiple excerpts or pass a stamp, replacement text or private body.
    publication: sole && {
      count: 1, entryId: sole.entryId, version: sole.version,
      flowId: flow.id, nodeId: spec.id, attempt: run.attempt,
      source: conversationText(spec.title) + ' · 第 ' + run.attempt + ' 次',
    },
  }
}
