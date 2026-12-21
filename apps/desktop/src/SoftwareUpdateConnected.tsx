import { Channel, invoke } from '@tauri-apps/api/core'
import {
  SoftwareUpdatePanel,
  UpdateAvailabilityNotice,
  type CheckResult,
  type InstallOutcome,
  type SoftwareUpdateApi,
  type UpdateChannel,
  type UpdateEvent,
  type UpdaterStatus,
} from './SoftwareUpdate'

const updateApi: SoftwareUpdateApi = {
  status: () => invoke<UpdaterStatus>('updater_status'),
  setChannel: (channel: UpdateChannel) => invoke<UpdaterStatus>('updater_set_channel', { channel }),
  check: (channel: UpdateChannel) => invoke<CheckResult>('updater_check', { channel }),
  install: (
    channel: UpdateChannel,
    version: string,
    onEvent: (event: UpdateEvent) => void,
  ) => {
    const events = new Channel<UpdateEvent>()
    events.onmessage = onEvent
    return invoke<InstallOutcome>('updater_install', { channel, version, events })
  },
  rollback: (version: string, onEvent: (event: UpdateEvent) => void) => {
    const events = new Channel<UpdateEvent>()
    events.onmessage = onEvent
    return invoke<InstallOutcome>('updater_rollback', { version, events })
  },
}

export function SoftwareUpdateConnected() {
  return <SoftwareUpdatePanel api={updateApi} mode="simple" />
}

export function SoftwareUpdateDiagnosticsConnected() {
  return <SoftwareUpdatePanel api={updateApi} mode="diagnostics" />
}

export function UpdateAvailabilityConnected() {
  return <UpdateAvailabilityNotice api={updateApi} />
}
