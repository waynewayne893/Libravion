// Non-live Tier 1A host IPC client (`WP-S01-INT-01`).
//
// Strictly maps UI disclosure acceptances `{ disclosureVersion, acceptedBy, acceptedAt }`
// to host commands where `pin_sha256` and `summary_sha256` are derived exclusively
// by the Rust host. Frontend payloads never carry digests or unlock live execution.

import { invoke } from '@tauri-apps/api/core'
import {
  TIER1A_HOST_SNAPSHOT_FIELDS,
  type Tier1aDisclosureAcceptance,
  type Tier1aHostSnapshot,
} from './tier1aDisclosureModel'

export type Tier1aRebootRecoveryResult = {
  recoveredCount: number
  snapshot: Tier1aHostSnapshot
}

export interface Tier1aHostPort {
  status: (projectId: number | null) => Promise<Tier1aHostSnapshot>
  recordDisclosure: (
    acceptance: Tier1aDisclosureAcceptance,
    projectId: number | null,
  ) => Promise<Tier1aHostSnapshot>
  recoverReboot: (projectId: number | null) => Promise<Tier1aRebootRecoveryResult>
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
      // Forward strictly the three UI fields; host computes pin & summary digests.
      const payload: Tier1aDisclosureAcceptance = {
        disclosureVersion: acceptance.disclosureVersion,
        acceptedBy: acceptance.acceptedBy,
        acceptedAt: acceptance.acceptedAt,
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
