// Non-live Tier 1A host IPC client (`WP-S01-INT-01` / `ACCEPTANCE-FIX-001`).
//
// F-03: Computes the SHA-256 digest of the actual rendered disclosure text
// (`TIER1A_DISCLOSURE_VERSION`, statement, SG-01..10, RR-A1..6, TD-01..06) and
// sends `{ disclosureVersion, acceptedBy, acceptedAt, contentSha256 }` to the
// macOS host's separate offline UI acknowledgement store. Never sends
// `pinSha256`/`summarySha256` and never unlocks live execution.

import { invoke } from '@tauri-apps/api/core'
import {
  TIER1A_DEFERRED_DEBT,
  TIER1A_DISCLOSURE_VERSION,
  TIER1A_HOST_SNAPSHOT_FIELDS,
  TIER1A_MANDATORY_SAFEGUARDS,
  TIER1A_NON_CONTAINMENT_STATEMENT,
  TIER1A_RESIDUAL_RISKS,
  type Tier1aDisclosureAcceptance,
  type Tier1aHostSnapshot,
} from './tier1aDisclosureModel'

export type Tier1aDisclosureAcceptPayload = Tier1aDisclosureAcceptance & {
  contentSha256: string
}

export type Tier1aRebootRecoveryResult = {
  recoveredCount: number
  snapshot: Tier1aHostSnapshot
}

export interface Tier1aHostPort {
  status: (projectId: number | null) => Promise<Tier1aHostSnapshot>
  recordDisclosure: (
    acceptance: Tier1aDisclosureAcceptPayload,
    projectId: number | null,
  ) => Promise<Tier1aHostSnapshot>
  recoverReboot: (projectId: number | null) => Promise<Tier1aRebootRecoveryResult>
}

/** Deterministic canonical text matching `tier1a_disclosure_canonical.txt`. */
export function canonicalTier1aDisclosureContent(): string {
  return [
    TIER1A_DISCLOSURE_VERSION,
    TIER1A_NON_CONTAINMENT_STATEMENT,
    ...TIER1A_MANDATORY_SAFEGUARDS.map(item => `${item.id}\t${item.title}\t${item.detail}`),
    ...TIER1A_RESIDUAL_RISKS.map(item => `${item.id}\t${item.title}\t${item.detail}`),
    ...TIER1A_DEFERRED_DEBT.map(item => `${item.id}\t${item.title}\t${item.detail}`),
  ].join('\n')
}

export async function computeTier1aDisclosureContentSha256(): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalTier1aDisclosureContent())
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error('当前环境缺少 SHA-256 计算能力，无法提交披露确认')
  }
  const digest = await subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value))
}

/** Validates all 11 contract fields emitted by `tier1a_ipc::Tier1aHostSnapshot`. */
export function parseTier1aHostSnapshot(value: unknown): Tier1aHostSnapshot {
  if (!value || typeof value !== 'object') {
    throw new Error('Tier 1A 宿主快照格式无效')
  }
  const raw = value as Record<string, unknown>
  for (const field of TIER1A_HOST_SNAPSHOT_FIELDS) {
    if (!(field in raw)) {
      throw new Error(`Tier 1A 宿主快照缺少字段：${field}`)
    }
  }
  if (
    typeof raw.admissionStatus !== 'string' ||
    typeof raw.liveLaunchAllowed !== 'boolean' ||
    typeof raw.disclosureVersion !== 'string' ||
    typeof raw.disclosureAccepted !== 'boolean' ||
    !isNullableFiniteNumber(raw.boundProjectId) ||
    !isNullableString(raw.boundVolumeUuid) ||
    !isNullableFiniteNumber(raw.boundInode) ||
    !isNullableString(raw.latestLease) ||
    !isNullableString(raw.latestVerdict) ||
    typeof raw.rebootRecoveryRequired !== 'boolean' ||
    typeof raw.knownResidualBlocked !== 'boolean'
  ) {
    throw new Error('Tier 1A 宿主快照字段类型无效')
  }
  return {
    admissionStatus: raw.admissionStatus,
    liveLaunchAllowed: raw.liveLaunchAllowed,
    disclosureVersion: raw.disclosureVersion,
    disclosureAccepted: raw.disclosureAccepted,
    boundProjectId: raw.boundProjectId,
    boundVolumeUuid: raw.boundVolumeUuid,
    boundInode: raw.boundInode,
    latestLease: raw.latestLease,
    latestVerdict: raw.latestVerdict,
    rebootRecoveryRequired: raw.rebootRecoveryRequired,
    knownResidualBlocked: raw.knownResidualBlocked,
  }
}

export function createTauriTier1aHostPort(): Tier1aHostPort {
  return {
    async status(projectId) {
      const value = await invoke<unknown>('tier1a_host_status', { projectId })
      return parseTier1aHostSnapshot(value)
    },
    async recordDisclosure(acceptance, projectId) {
      // Forward strictly the four UI acknowledgement fields (never pin/summary).
      const payload: Tier1aDisclosureAcceptPayload = {
        disclosureVersion: acceptance.disclosureVersion,
        acceptedBy: acceptance.acceptedBy,
        acceptedAt: acceptance.acceptedAt,
        contentSha256: acceptance.contentSha256,
      }
      const value = await invoke<unknown>('tier1a_record_disclosure', {
        acceptance: payload,
        projectId,
      })
      return parseTier1aHostSnapshot(value)
    },
    async recoverReboot(projectId) {
      const value = await invoke<unknown>('tier1a_recover_reboot', { projectId })
      if (!value || typeof value !== 'object') {
        throw new Error('重启恢复结果格式无效')
      }
      const raw = value as { recoveredCount?: unknown; snapshot?: unknown }
      if (typeof raw.recoveredCount !== 'number' || !Number.isFinite(raw.recoveredCount)) {
        throw new Error('重启恢复计数无效')
      }
      return {
        recoveredCount: raw.recoveredCount,
        snapshot: parseTier1aHostSnapshot(raw.snapshot),
      }
    },
  }
}

export const defaultTier1aHostPort: Tier1aHostPort = createTauriTier1aHostPort()
