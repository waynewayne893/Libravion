// Which agent the person is asking about.
//
// A chip in the composer, the account centre and the quota centre all open
// their own agent. Without a shared signal the last two fall back to Codex
// and show the wrong one — the account centre's "查看原因" never selects the
// agent it was pressed on.

export type AgentFocus = { agentId: string; nonce: number }

let current: AgentFocus | null = null
const listeners = new Set<() => void>()

export function focusAgent(agentId: unknown) {
  if (typeof agentId !== 'string' || !agentId.trim()) return
  current = { agentId, nonce: (current?.nonce ?? 0) + 1 }
  for (const listener of listeners) listener()
}

export function peekAgentFocus(): AgentFocus | null {
  return current
}

export function subscribeAgentFocus(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
