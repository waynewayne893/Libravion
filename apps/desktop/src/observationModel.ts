import { emptyObservation, type Observation } from './observation'
import type { AttemptLookup, GoalSummary, TaskInspect } from './continuity'
import type {
  PolicySnapshot,
  PoolSnapshot,
  QuotaHistoryEntry,
  ReservationRecord,
  SchedulerAgentEntry,
  SchedulerDecision,
  UsageLedgerRecord,
} from './scheduler'

export type ContinuityObservationBook = {
  goals: Observation<GoalSummary[]>
  inspect: Observation<TaskInspect | null>
  lookup: Observation<AttemptLookup | null>
}

export type SchedulerObservationBook = {
  pools: Observation<PoolSnapshot[]>
  quota: Observation<QuotaHistoryEntry[]>
  agents: Observation<SchedulerAgentEntry[]>
  policy: Observation<PolicySnapshot | null>
  decision: Observation<SchedulerDecision | null>
  reservations: Observation<ReservationRecord[]>
  usage: Observation<UsageLedgerRecord[]>
}

export type ControlCenterObservationBook = SchedulerObservationBook & {
  inspect: Observation<TaskInspect | null>
}

export function emptyContinuityObservationBook(): ContinuityObservationBook {
  return {
    goals: emptyObservation<GoalSummary[]>(),
    inspect: emptyObservation<TaskInspect | null>(),
    lookup: emptyObservation<AttemptLookup | null>(),
  }
}

export function emptySchedulerObservationBook(): SchedulerObservationBook {
  return {
    pools: emptyObservation<PoolSnapshot[]>(),
    quota: emptyObservation<QuotaHistoryEntry[]>(),
    agents: emptyObservation<SchedulerAgentEntry[]>(),
    policy: emptyObservation<PolicySnapshot | null>(),
    decision: emptyObservation<SchedulerDecision | null>(),
    reservations: emptyObservation<ReservationRecord[]>(),
    usage: emptyObservation<UsageLedgerRecord[]>(),
  }
}
