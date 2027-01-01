import type { Flow, NodeRun, NodeSpec } from './contract.ts'
import { conversationText } from '../conversationText.ts'
import { lengthOf, limits } from './model.ts'

// Only a transient input to a form. No IPC, local storage or automatic decision.
export type ReviewIntent = { action: 'reject' | 'revoke'; reason: string; binding: string }

function binding(flow: Flow, node: NodeSpec, run: NodeRun) {
  return JSON.stringify([flow.projectId, flow.id, flow.revision, flow.state, node.id, node.kind, node.agent,
    run.state, run.attempt, run.sessionId, run.requestId, run.execution?.instanceId])
}

export function reviewIntent(flow: Flow | undefined, nodeId?: string, action?: string, text?: string): ReviewIntent | undefined {
  if (!flow || flow.unavailable || !nodeId || (action !== 'reject' && action !== 'revoke') || typeof text !== 'string') return
  const node = flow.definition.nodes.find(n => n.id === nodeId)
  const run = flow.nodes.find(n => n.id === nodeId)
  if (!node || !run || !run.allowed.includes(action) || (node.kind !== 'agent' && node.kind !== 'approval')) return
  if (action === 'revoke' ? run.state !== 'done' :
      run.state !== (node.kind === 'agent' ? 'submitted' : 'waiting')) return
  const reason = text.trim()
  const limit = action === 'reject' && node.kind === 'approval' ? limits.result : 512
  if (!reason || lengthOf(reason) > limit || conversationText(reason) !== reason || /[\p{Cc}\p{Cf}]/u.test(reason.replace(/[\r\n\t]/g, ''))) return
  return { action, reason, binding: binding(flow, node, run) }
}

export function currentIntent(intent: ReviewIntent | undefined, flow: Flow | undefined, selected?: string) {
  if (!intent) return
  const checked = reviewIntent(flow, selected, intent.action, intent.reason)
  return checked?.binding === intent.binding ? intent : undefined
}
