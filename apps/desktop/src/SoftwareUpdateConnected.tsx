import { imagePreview, nativeMac } from './appearance'
import { Channel, invoke } from '@tauri-apps/api/core'
import {
  SoftwareUpdatePanel,
  UpdateAvailabilityNotice,
  type CheckResult,
  type InstallOutcome,
  type ExpectedPackage,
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
    expected: ExpectedPackage,
  ) => {
    const events = new Channel<UpdateEvent>()
    events.onmessage = onEvent
    return invoke<InstallOutcome>('updater_install', { channel, version, events, expected })
  },
  rollback: (version: string, onEvent: (event: UpdateEvent) => void) => {
    const events = new Channel<UpdateEvent>()
    events.onmessage = onEvent
    return invoke<InstallOutcome>('updater_rollback', { version, events })
  },
}

export function SoftwareUpdateConnected() {
  return <SoftwareUpdatePanel api={updateApi} mode="simple" macHost={nativeMac()} imagePreview={imagePreview()} />
}

export function SoftwareUpdateDiagnosticsConnected() {
  return <SoftwareUpdatePanel api={updateApi} mode="diagnostics" macHost={nativeMac()} imagePreview={imagePreview()} />
}

export function UpdateAvailabilityConnected() {
  return imagePreview() ? null : <UpdateAvailabilityNotice api={updateApi} />
}
