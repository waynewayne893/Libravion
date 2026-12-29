import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule } from './componentHarness.mjs'
import { describeRuntimeEvent } from '../src/runtime.ts'
import { evaluateSecurityGates } from '../src/harness.ts'

// The words the person in front of the app reads.
//
// The account center already holds its copy to a vocabulary of its own (no
// ACP, no PID, no Runtime ID). The surfaces that talk about a running task
// hold to the same rule: the person has to decide whether to keep working,
// so the copy says what is known, what is not and what to do next - not how
// the runtime is built.
//
// The disclosure document is not part of this: a compliance text has to be
// exact, so it keeps the words of the runtime.

const FORBIDDEN = [
  '子进程',
  '进程组',
  '进程树',
  '互锁',
  '后代进程',
  '进程待核对',
  '进程完整性',
  'installation_id',
  'Windows Job',
  'setsid',
  'Stop Unknown',
  'authorized=false',
  'strictMediumVerified',
  'harness_capabilities',
  'available=true',
  'available=false',
]

function assertPlain(copy, where) {
  for (const token of FORBIDDEN) {
    assert.ok(
      !copy.includes(token),
      where + ' reads like the runtime: "' + token + '" in ' + JSON.stringify(copy),
    )
  }
}

const { deriveCodexLiveStatus } = await loadDesktopModule('/src/ControlCenterNative.tsx')
after(closeComponentServer)

test('the runtime events the user reads do not speak the runtime vocabulary', () => {
  const kinds = [
    'runtime.connecting',
    'connection.failed',
    'process.started',
    'process.exited',
    'process.unknown',
    'runtime.disconnected',
  ]
  for (const kind of kinds) {
    const label = describeRuntimeEvent({ kind, seq: 1, at: 0, data: { pid: 4242 } }).label
    assertPlain(label, 'the event ' + kind)
  }
})

test('the control center does not read like the runtime when a task is unconfirmed', () => {
  const status = deriveCodexLiveStatus({
    capabilityState: { status: 'ready', capabilities: { profiles: {}, nativeApproval: false } },
    adapter: undefined,
    activityState: { phase: 'process_unknown', process: { state: 'unknown' }, stopState: { stopUnknown: null } },
    selectedProfile: 'chatOnly',
  })
  assertPlain(status.label, 'the control center label')
  assertPlain(status.detail, 'the control center detail')
})

test('the gate notices do not read like the runtime', () => {
  const notices = evaluateSecurityGates({
    capState: { status: 'blocked', reason: 'ACP 身份异常 · UNKNOWN · 未取得终态' },
    selectedProfile: 'controlledToolExecution',
    adapter: { executable: null, warning: null, blocked: true },
    runtime: {
      phase: 'process_unknown',
      process: { state: 'unknown' },
      stopState: { stopUnknown: { active: true, reason: '还没确认这次操作是否已经结束。' } },
      unauthorizedToolDetected: true,
    },
  })
  assert.ok(notices.length > 0, 'the gates have something to say')
  for (const notice of notices) {
    assertPlain(notice.title, 'the notice ' + notice.id)
    assertPlain(notice.detail, 'the notice ' + notice.id)
  }
})

test('the shared copy is plain', async () => {
  const copy = await loadDesktopModule('/src/userCopy.ts')
  for (const [name, value] of Object.entries(copy)) {
    if (typeof value === 'string') assertPlain(value, 'the shared copy ' + name)
  }
})
