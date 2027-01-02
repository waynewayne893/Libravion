// The actions a pod offers on the canvas.
//
// A selected pod carries a small bar: the session of the instance, and the
// handover to the next one. The host owns the session and the space owns
// the handover; both arrive through this context, so the pod itself stays
// a picture of the space and never acts on its own.

import { createContext, useContext, type ReactNode } from 'react'
import type { Agent } from '../workflow/contract.ts'

// The session of an instance, as far as the host allows it to be opened.
export type PodSession = {
  id: string
  // Undefined means the host knows the session but cannot open it here.
  open?: (() => void) | undefined
}

export type PodActions = {
  live: boolean
  // The session of an instance, or null when there is none.
  session: (planetId: string) => PodSession | null
  // Opens the unique pending Human gate of an accepted receipt, if any.
  review: (planetId: string) => (() => void) | undefined
  // Opens explicit human takeover recovery when the node supports canTakeOver.
  takeOver?: ((planetId: string) => (() => void) | undefined) | undefined
  // Focuses the Inspector for bound inline rejection when allowed.
  reject?: ((planetId: string) => (() => void) | undefined) | undefined
  // Creates the next instance of the chain and links it to the given one.
  handoff: (planetId: string, agent: Agent) => void
}

const PodActionsContext = createContext<PodActions | null>(null)

export function PodActionsProvider({
  value,
  children,
}: {
  value: PodActions
  children: ReactNode
}) {
  return <PodActionsContext.Provider value={value}>{children}</PodActionsContext.Provider>
}

// The actions of the surface, or null outside a space.
export function usePodActions(): PodActions | null {
  return useContext(PodActionsContext)
}
