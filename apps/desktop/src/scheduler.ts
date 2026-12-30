import { invoke } from '@tauri-apps/api/core'
import {
  parseAgentsResponse,
  parseEvaluateResponse,
  parsePolicyResponse,
  parsePoolsResponse,
  parseQuotaHistoryResponse,
  parseReservationsResponse,
  parseUsageResponse,
  type PolicySnapshot,
  type PoolSnapshot,
  type QuotaHistoryEntry,
  type ReservationRecord,
  type SchedulerAgentEntry,
  type SchedulerDecision,
  type SchedulerQuery,
  type UsageLedgerRecord,
} from './schedulerModel.ts'

export * from './schedulerModel.ts'

export async function queryScheduler(request: SchedulerQuery): Promise<unknown> {
  return invoke<unknown>('scheduler', { request })
}

export async function schedulerPools(): Promise<PoolSnapshot[]> {
  return parsePoolsResponse(await queryScheduler({ kind: 'pools' }))
}

export async function schedulerQuota(pool: string): Promise<QuotaHistoryEntry[]> {
  return parseQuotaHistoryResponse(await queryScheduler({ kind: 'quota', pool }))
}

export async function schedulerAgents(task: number): Promise<SchedulerAgentEntry[]> {
  return parseAgentsResponse(await queryScheduler({ kind: 'agents', task }))
}

export async function schedulerPolicy(): Promise<PolicySnapshot | null> {
  return parsePolicyResponse(await queryScheduler({ kind: 'policy' }))
}

export async function schedulerEvaluate(task: number): Promise<SchedulerDecision> {
  return parseEvaluateResponse(await queryScheduler({ kind: 'evaluate', task }))
}

export async function schedulerReservations(task: number): Promise<ReservationRecord[]> {
  return parseReservationsResponse(await queryScheduler({ kind: 'reservations', task }))
}

export async function schedulerUsage(task: number): Promise<UsageLedgerRecord[]> {
  return parseUsageResponse(await queryScheduler({ kind: 'usage', task }))
}
