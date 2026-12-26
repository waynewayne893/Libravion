import { useLayoutEffect, useRef } from 'react'
import type { ExecutionInput } from './executionVisibilityModel'
import {
  canStopActivityTask, selectActivityTasks, updateGlobalActivity,
  type ActivityTask, type GlobalActivity, type StopEvidence,
} from './globalActivityModel'
import type { RuntimeActivityState } from './runtime'
import type { ActivityStage, UnifiedSession } from './unifiedSession'

export type WorkbenchActivity = {
  bySession: ReadonlyMap<string, ActivityTask>
  canStop: (session: UnifiedSession) => boolean
  stillOwnsStop: (session: UnifiedSession) => boolean
}

type Observation = { revision: number; activity: GlobalActivity | null }

// Observe both host snapshots together. Navigation is not a task lifecycle
// event. Only commit the revision after React commits the corresponding UI.
export function useWorkbenchActivity(
  sessions: readonly UnifiedSession[], runtime: RuntimeActivityState, observedAt: number,
  evidence: (session: UnifiedSession) => StopEvidence | null,
  hasSavedResult?: (session: UnifiedSession, request: string) => boolean,
): WorkbenchActivity {
  const committed = useRef<Observation>({ revision: 0, activity: null })
  const { revision, activity } = committed.current
  // Unknown is sticky by design. A new stream frame alone cannot settle it.
  // A matching durable receipt is a reconciliation, not a second execution.
  const previous = new Map(activity?.tasks.map(task => [task.sessionKey, task]))
  const observed = sessions.map((session): UnifiedSession => {
    const prior = previous.get(session.key)
    const record = session.activity
    if (!prior?.current || prior.agentId !== session.agentId || prior.sourceId !== session.sourceId ||
        !prior.requestId || prior.requestId !== record?.requestId ||
        (prior.stage !== 'unknown' && prior.stage !== 'reconciling') ||
        record.stage !== 'completed' || !hasSavedResult?.(session, prior.requestId)) return session
    return { ...session, activity: { ...record, stage: 'reconciled' } }
  })
  const next = updateGlobalActivity(activity, { revision: revision + 1, sessions: observed, runtime, observedAt })
  const tasks = selectActivityTasks(next, { current: true })
  const bySession = new Map(tasks.map(task => [task.sessionKey, task]))
  // The host ledger owns history. Retain only the latest observation per
  // backend session, never another transcript or an accumulating event log.
  useLayoutEffect(() => {
    committed.current = { revision: revision + 1, activity: { ...next, tasks } }
    return () => { committed.current = { revision: revision + 1, activity: null } }
  })
  const canStop = (session: UnifiedSession) => {
    const task = bySession.get(session.key)
    return task?.revision === revision + 1 && canStopActivityTask(next, task, session, evidence(session))
  }
  return {
    bySession,
    canStop,
    stillOwnsStop: session => committed.current.activity?.revisions === next.revisions && canStop(session),
  }
}

export type ConversationExecution = {
  input: ExecutionInput
  stage: ActivityStage
  waitingApproval: boolean
  request: string | null
}

// Preview stages already come from accepted, request-scoped frames in
// usePreviewHost. Runtime metadata uses the bounded WS02 timeline. Neither
// source replaces the normal reply stream (the timeline compacts deltas).
export function conversationExecution(
  session: UnifiedSession | undefined, task: ActivityTask | undefined, runtime: RuntimeActivityState,
): ConversationExecution | null {
  if (!session || (!session.activity && !task)) return null
  const request = session.activity?.requestId ?? null
  const current = task?.current && task.sessionKey === session.key && task.requestId === request ? task : null
  const stage = current?.status === 'STOPPING' ? 'cancelling'
    : current?.status === 'STOPPED' ? 'cancelled'
    : current?.status === 'UNKNOWN' && session.activity?.stage !== 'submitting' ? 'unknown'
    : current?.stage ?? session.activity?.stage ?? 'unknown'
  const summary = { stage, waitingApproval: current?.status === 'WAITING_APPROVAL', request } as const
  const sessionId = Number(session.sourceId)
  const turn = runtime.sessionTurns[sessionId]
  if (session.agentId === 'codex' && request && turn?.requestId === request && runtime.runtimeId &&
      Number.isSafeInteger(sessionId) && sessionId > 0 && String(sessionId) === session.sourceId) {
    const scope = { sessionId, runtimeId: runtime.runtimeId, requestId: request,
      threadId: turn.threadId, turnId: turn.turnId }
    return { ...summary, input: { kind: 'runtime', scope, events: runtime.events } }
  }
  return { ...summary, input: { kind: 'session', session } }
}
