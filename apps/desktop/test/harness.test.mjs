import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildProfileCatalog,
  cancelBindingKey,
  canRequestCancel,
  createEmptyWorkspaceBinding,
  evaluateSecurityGates,
  isLiveChatAdmitted,
  isProfileAdmittedForLive,
  parseHarnessCapabilities,
  validateWorkspaceBinding,
} from '../src/harness.ts'
import {
  beginConnectAttempt,
  completeConnectAttempt,
  connectionPhaseLabel,
  createActivityState,
  eventCursor,
  filterEventsForSession,
  MAX_RETAINED_EVENTS,
  markCancelInvokeAccepted,
  reduceRuntimeEvent,
} from '../src/runtime.ts'

function makeEvent(seq, kind, overrides = {}) {
  return {
    version: 1,
    runtimeId: overrides.runtimeId ?? 'rt-1',
    seq,
    kind,
    sessionId: overrides.sessionId ?? null,
    requestId: overrides.requestId ?? null,
    threadId: overrides.threadId ?? null,
    turnId: overrides.turnId ?? null,
    data: overrides.data ?? null,
  }
}

const VALID_CAPABILITIES_V1 = {
  version: 1,
  profiles: [
    { profile: 'chatOnly', available: true },
    { profile: 'engineeringReadOnly', available: false },
    { profile: 'controlledWorkspaceWrite', available: false },
    { profile: 'controlledToolExecution', available: false },
  ],
  nativeApproval: false,
  fileAccess: false,
  tools: false,
  engineeringDispatch: false,
  cancelActiveTurn: true,
  strictMediumVerified: false,
}

test('parseHarnessCapabilities is fail-closed and distinguishes live, synthetic, and unadmitted tiers', () => {
  const ready = parseHarnessCapabilities(VALID_CAPABILITIES_V1)
  assert.equal(ready.status, 'ready')
  assert.equal(isLiveChatAdmitted(ready), true)
  assert.equal(isProfileAdmittedForLive(ready, 'chatOnly'), true)
  assert.equal(isProfileAdmittedForLive(ready, 'engineeringReadOnly'), false)
  assert.equal(isProfileAdmittedForLive(ready, 'controlledWorkspaceWrite'), false)
  assert.equal(isProfileAdmittedForLive(ready, 'controlledToolExecution'), false)

  const catalog = buildProfileCatalog(ready)
  assert.deepEqual(
    catalog.map(c => [c.profile, c.tier, c.liveAvailable]),
    [
      ['chatOnly', 'live', true],
      ['engineeringReadOnly', 'synthetic', false],
      ['controlledWorkspaceWrite', 'unadmitted', false],
      ['controlledToolExecution', 'unadmitted', false],
    ],
  )

  for (const invalid of [
    null,
    'bad',
    { ...VALID_CAPABILITIES_V1, version: 2 },
    { ...VALID_CAPABILITIES_V1, profiles: VALID_CAPABILITIES_V1.profiles.slice(1) },
    { ...VALID_CAPABILITIES_V1, cancelActiveTurn: 'yes' },
    {
      ...VALID_CAPABILITIES_V1,
      profiles: [...VALID_CAPABILITIES_V1.profiles, { profile: 'chatOnly', available: true }],
    },
  ]) {
    const blocked = parseHarnessCapabilities(invalid)
    assert.equal(blocked.status, 'blocked')
    assert.equal(isLiveChatAdmitted(blocked), false)
  }
})

test('workspace binding validation enforces workspace_guard rules and stays declaration-only', () => {
  const valid = validateWorkspaceBinding({
    projectId: 1,
    repository: 'waynewayne893/Libravion',
    inputSha: '58a1eecdccda4e8ce7a75f1ea94cd03a3bbf225b',
    worktreeId: 'harness-ui-15',
    rootPath: 'D:/Libravion/worktrees/harness-ui-15/Libravion',
    cwdPath: 'D:\\Libravion\\worktrees\\harness-ui-15\\Libravion',
    allowPaths: ['apps/desktop/src'],
    denyPaths: ['secrets'],
    taskRef: '#15',
    updatedAt: 1000,
  })
  assert.equal(valid.valid, true)
  assert.equal(valid.backendEnforced, false)
  assert.equal(valid.provenanceVerified, false)
  assert.equal(valid.normalizedRoot, 'D:\\Libravion\\worktrees\\harness-ui-15\\Libravion')

  const fromEmpty = validateWorkspaceBinding({
    ...createEmptyWorkspaceBinding(1),
    repository: 'waynewayne893/Libravion',
    inputSha: '58a1eecdccda4e8ce7a75f1ea94cd03a3bbf225b',
    worktreeId: 'harness-ui-15',
    rootPath: 'D:\\Libravion\\worktrees\\harness-ui-15\\Libravion',
    cwdPath: 'D:\\Libravion\\worktrees\\harness-ui-15\\Libravion',
  })
  assert.equal(fromEmpty.valid, true)

  const invalidCases = [
    { inputSha: '58a1eecd' },
    { rootPath: '\\\\server\\share\\repo', cwdPath: '\\\\server\\share\\repo' },
    { rootPath: 'D:\\', cwdPath: 'D:\\' },
    { cwdPath: 'D:\\Libravion\\other' },
    { allowPaths: ['../escape'] },
    { allowPaths: ['.git/config'] },
    { allowPaths: ['src:ads'] },
    { allowPaths: [] },
    { denyPaths: ['bad*glob'] },
  ]
  for (const patch of invalidCases) {
    const check = validateWorkspaceBinding({
      projectId: 1,
      repository: 'waynewayne893/Libravion',
      inputSha: '58a1eecdccda4e8ce7a75f1ea94cd03a3bbf225b',
      worktreeId: 'wt-1',
      rootPath: 'D:\\Libravion\\worktrees\\wt-1',
      cwdPath: 'D:\\Libravion\\worktrees\\wt-1',
      allowPaths: ['src'],
      denyPaths: [],
      taskRef: '#15',
      updatedAt: 1000,
      ...patch,
    })
    assert.equal(check.valid, false)
    assert.ok(check.issues.length > 0)
  }
})

test('macOS worktree declarations preserve POSIX paths without granting file access', () => {
  const path = '/Users/test/示例 项目/Libravion'
  const draft = {
    ...createEmptyWorkspaceBinding(1), repository: 'org/repo', inputSha: 'b'.repeat(40), worktreeId: 'mac',
    rootPath: path + '/', cwdPath: path,
  }
  const check = validateWorkspaceBinding(draft, 'macos')
  assert.equal(check.valid, true)
  assert.equal(check.normalizedRoot, path)
  assert.equal(check.normalizedCwd, path)
  assert.equal(check.backendEnforced, false)
  assert.equal(check.provenanceVerified, false)
  assert.equal(validateWorkspaceBinding(draft).valid, false)
  for (const root of ['/', '//mnt/sh', '~/project', '/Users/x/../dest', '/Users/me/.Git/x',
    '/Users/me//x', '/Users/project\n', 'D:\\work\\project', '/Users/me/dir\\src']) {
    assert.equal(validateWorkspaceBinding({ ...draft, rootPath: root, cwdPath: root }, 'macos').valid, false)
  }
  assert.equal(validateWorkspaceBinding({ ...draft, cwdPath: path.toLowerCase() }, 'macos').valid, false)
  assert.equal(validateWorkspaceBinding({ ...draft, allowPaths: ['src\\nested'] }, 'macos').valid, false)
})

test('cross-connection events stay chronologically ordered and evict oldest connections first', () => {
  let state = createActivityState()

  // Older runtime has lexicographically LARGER id ('ffff9999') than newer runtime ('00001111').
  const c1 = eventCursor()
  state = beginConnectAttempt(state)
  for (let seq = 1; seq <= 4; seq++) {
    const ev = makeEvent(seq, seq === 1 ? 'runtime.connecting' : 'runtime.ready', {
      runtimeId: 'ffff9999',
    })
    state = reduceRuntimeEvent(state, ev, c1(ev), 1000 + seq, { maxEvents: 5 })
  }

  const c2 = eventCursor()
  state = beginConnectAttempt(state)
  for (let seq = 1; seq <= 4; seq++) {
    const ev = makeEvent(seq, seq === 1 ? 'runtime.connecting' : 'runtime.ready', {
      runtimeId: '00001111',
    })
    state = reduceRuntimeEvent(state, ev, c2(ev), 2000 + seq, { maxEvents: 5 })
  }

  assert.equal(state.droppedEventCount, 3)
  assert.deepEqual(
    state.events.map(e => `${e.runtimeId}:${e.seq}`),
    ['ffff9999:4', '00001111:1', '00001111:2', '00001111:3', '00001111:4'],
  )

  // Replaying an evicted old event must NOT re-insert it.
  const evictedReplay = makeEvent(1, 'runtime.connecting', { runtimeId: 'ffff9999' })
  state = reduceRuntimeEvent(state, evictedReplay, 'next', 3000, { maxEvents: 5 })
  assert.equal(state.events.length, 5)
  assert.equal(state.events[0].runtimeId, 'ffff9999')
  assert.equal(state.events[0].seq, 4)

  // Also test default MAX_RETAINED_EVENTS retention across two connections.
  let largeState = createActivityState()
  const cOld = eventCursor()
  largeState = beginConnectAttempt(largeState)
  for (let seq = 1; seq <= 100; seq++) {
    const ev = makeEvent(seq, 'runtime.ready', { runtimeId: 'zzzz-old' })
    largeState = reduceRuntimeEvent(largeState, ev, cOld(ev), 4000 + seq)
  }
  const cNew = eventCursor()
  largeState = beginConnectAttempt(largeState)
  for (let seq = 1; seq <= 100; seq++) {
    const ev = makeEvent(seq, 'runtime.ready', { runtimeId: '0000-new' })
    largeState = reduceRuntimeEvent(largeState, ev, cNew(ev), 5000 + seq)
  }
  assert.equal(largeState.events.length, MAX_RETAINED_EVENTS)
  assert.equal(largeState.droppedEventCount, 40)
  assert.equal(largeState.events.filter(e => e.runtimeId === '0000-new').length, 100)
  assert.equal(largeState.events.filter(e => e.runtimeId === 'zzzz-old').length, 60)
  assert.equal(largeState.events[largeState.events.length - 1].runtimeId, '0000-new')
})

test('preserves empty association and unknown event kinds without attributing to active session', () => {
  const accept = eventCursor()
  let state = beginConnectAttempt(createActivityState())
  const feed = [
    makeEvent(1, 'runtime.ready', { sessionId: null }),
    makeEvent(2, 'future.custom.signal', { sessionId: null, data: { source: 'provider' } }),
    makeEvent(3, 'turn.started', {
      sessionId: 7,
      requestId: 'req-7',
      threadId: 'thr-7',
      turnId: 'turn-7',
    }),
  ]
  for (const ev of feed) {
    state = reduceRuntimeEvent(state, ev, accept(ev), 1000 + ev.seq)
  }

  const sessionOnly = filterEventsForSession(state.events, 7, 'session')
  assert.deepEqual(sessionOnly.map(e => e.kind), ['turn.started'])

  const unassociated = filterEventsForSession(state.events, 7, 'unassociated')
  assert.deepEqual(unassociated.map(e => e.kind), ['runtime.ready', 'future.custom.signal'])
  assert.equal(unassociated[1].isUnknownKind, true)
  assert.match(unassociated[1].label, /未知事件/)
})

test('separates all 6 cancellation/stop states, allows late text.delta, and isolates stop from turn outcome', () => {
  const cap = parseHarnessCapabilities(VALID_CAPABILITIES_V1)
  const accept = eventCursor()
  let state = beginConnectAttempt(createActivityState())

  const startedEvents = [
    makeEvent(1, 'runtime.connecting'),
    makeEvent(2, 'process.started', {
      data: {
        pid: 9001,
        contained: true,
        host: { pid: 8000, created: '100', integrity: 'Medium', rid: 0x2000, elevated: false },
        child: { pid: 9001, created: '200', integrity: 'Medium', rid: 0x2000, elevated: false },
      },
    }),
    makeEvent(3, 'runtime.ready'),
    makeEvent(4, 'turn.started', {
      sessionId: 1,
      requestId: 'req-cancel',
      threadId: 'thr-1',
      turnId: 'turn-1',
    }),
  ]
  for (const ev of startedEvents) {
    state = reduceRuntimeEvent(state, ev, accept(ev), 1000 + ev.seq)
  }
  state = completeConnectAttempt(state, 'rt-1', 1010)

  assert.equal(state.process.contained, true)
  assert.equal(state.process.host?.integrity, 'Medium')
  assert.equal(state.process.child?.elevated, false)

  const binding = state.activeTurnBinding
  assert.ok(binding)
  assert.equal(
    canRequestCancel({
      capState: cap,
      runtimeId: 'rt-1',
      activeBinding: binding,
      turnActive: true,
      sentCancelKey: null,
    }),
    true,
  )
  // Single-shot: once sent, same binding cannot trigger cancel again.
  assert.equal(
    canRequestCancel({
      capState: cap,
      runtimeId: 'rt-1',
      activeBinding: binding,
      turnActive: true,
      sentCancelKey: cancelBindingKey(binding),
    }),
    false,
  )

  state = markCancelInvokeAccepted(state, binding, 1020)
  const cancelFlow = [
    makeEvent(5, 'cancel.requested', {
      sessionId: 1,
      requestId: 'req-cancel',
      threadId: 'thr-1',
      turnId: 'turn-1',
    }),
    makeEvent(6, 'cancel.acknowledged', {
      sessionId: 1,
      requestId: 'req-cancel',
      threadId: 'thr-1',
      turnId: 'turn-1',
    }),
    // Late text.delta after cancel.acknowledged must still be counted.
    makeEvent(7, 'text.delta', {
      sessionId: 1,
      requestId: 'req-cancel',
      threadId: 'thr-1',
      turnId: 'turn-1',
      data: { itemId: 'msg-1', text: 'tail' },
    }),
    makeEvent(8, 'turn.terminated', {
      sessionId: 1,
      requestId: 'req-cancel',
      threadId: 'thr-1',
      turnId: 'turn-1',
      data: { status: 'completed' },
    }),
    makeEvent(9, 'turn.unknown', {
      sessionId: 1,
      requestId: 'req-cancel',
      threadId: 'thr-1',
      turnId: 'turn-1',
    }),
    makeEvent(10, 'runtime.closing', { data: { reason: 'cancel' } }),
    makeEvent(11, 'process.exit', {
      data: { pid: 9001, code: 0, forced: false, treeConfirmed: true },
    }),
    makeEvent(12, 'stop.confirmed'),
    makeEvent(13, 'runtime.disconnected'),
  ]
  for (const ev of cancelFlow) {
    state = reduceRuntimeEvent(state, ev, accept(ev), 1020 + ev.seq)
  }

  assert.equal(state.sessionTurns[1].deltaCount, 1)
  assert.equal(state.stopState.cancelRequested?.seq, 5)
  assert.equal(state.stopState.providerAcknowledged?.seq, 6)
  assert.equal(state.stopState.turnTerminated?.status, 'completed')
  assert.equal(state.stopState.processExited?.treeConfirmed, true)
  assert.equal(state.stopState.stopConfirmed?.seq, 12)
  assert.equal(state.stopState.stopConfirmed?.preemptedByCompletion, true)
  assert.equal(state.stopState.stopUnknown, null)
  // Stop confirmed does NOT override missing reply / turn.unknown local outcome!
  assert.equal(state.sessionTurns[1].status, 'unknown')
  assert.equal(state.phase, 'exited_cancel')
  assert.equal(connectionPhaseLabel(state.phase), '已因取消关闭')
})

test('stop.unknown blocks gates until deferred stop.confirmed arrives', () => {
  const cap = parseHarnessCapabilities(VALID_CAPABILITIES_V1)
  const accept = eventCursor()
  let state = beginConnectAttempt(createActivityState())
  for (const ev of [
    makeEvent(1, 'runtime.ready'),
    makeEvent(2, 'process.unknown'),
    makeEvent(3, 'stop.unknown'),
  ]) {
    state = reduceRuntimeEvent(state, ev, accept(ev), 2000 + ev.seq)
  }
  assert.equal(state.stopState.stopUnknown?.active, true)
  const gates = evaluateSecurityGates({
    capState: cap,
    selectedProfile: 'chatOnly',
    adapter: { executable: 'C:\\codex.exe', warning: null, blocked: false },
    runtime: state,
  })
  assert.equal(gates.some(g => g.id === 'stop-unknown' && g.severity === 'block'), true)
  assert.equal(gates.some(g => g.id === 'process-unknown' && g.severity === 'block'), true)

  const confirmEv = makeEvent(4, 'stop.confirmed')
  state = reduceRuntimeEvent(state, confirmEv, accept(confirmEv), 2010)
  assert.equal(state.stopState.stopConfirmed?.seq, 4)
  assert.equal(state.stopState.stopUnknown?.active, false)
})

test('tracks approvals by (runtimeId, requestSeq) and unauthorized tool activity gates', () => {
  const cap = parseHarnessCapabilities(VALID_CAPABILITIES_V1)
  const accept1 = eventCursor()
  let state = beginConnectAttempt(createActivityState())
  for (const ev of [
    makeEvent(1, 'runtime.ready', { runtimeId: 'rt-live' }),
    makeEvent(2, 'approval.requested', {
      runtimeId: 'rt-live',
      sessionId: 1,
      data: { action: 'command', available: false },
    }),
    makeEvent(3, 'approval.resolved', {
      runtimeId: 'rt-live',
      sessionId: 1,
      data: { requestSeq: 2, decision: 'denied', reason: 'disabled' },
    }),
    makeEvent(4, 'tool.started', {
      runtimeId: 'rt-live',
      sessionId: 1,
      data: {
        source: 'provider',
        kind: 'command',
        status: 'inProgress',
        changeCount: null,
        testStatus: null,
        authorized: false,
      },
    }),
  ]) {
    state = reduceRuntimeEvent(state, ev, accept1(ev), 3000 + ev.seq)
  }

  const accept2 = eventCursor()
  state = beginConnectAttempt(state)
  for (const ev of [
    makeEvent(1, 'engineering.requested', {
      runtimeId: 'rt-fix',
      sessionId: 2,
      data: { action: 'read', source: 'fixture' },
    }),
    makeEvent(2, 'approval.requested', {
      runtimeId: 'rt-fix',
      sessionId: 2,
      data: { action: 'read', source: 'fixture', expires: 32000 },
    }),
    makeEvent(3, 'approval.resolved', {
      runtimeId: 'rt-fix',
      sessionId: 2,
      data: { requestSeq: 2, decision: 'allowed', source: 'fixture' },
    }),
    makeEvent(4, 'file.read', {
      runtimeId: 'rt-fix',
      sessionId: 2,
      data: { bytes: 128, source: 'fixture' },
    }),
    makeEvent(5, 'evidence.linked', {
      runtimeId: 'rt-fix',
      sessionId: 2,
      data: { requestSeq: 2, source: 'fixture', sha256: 'ab'.repeat(32) },
    }),
  ]) {
    state = reduceRuntimeEvent(state, ev, accept2(ev), 4000 + ev.seq)
  }

  assert.equal(state.approvals.length, 2)
  assert.equal(state.approvals[0].source, 'live')
  assert.equal(state.approvals[0].decision, 'denied')
  assert.equal(state.approvals[0].reason, 'disabled')
  assert.equal(state.approvals[0].localDecisionOnly, true)
  assert.equal(state.approvals[0].evidenceSha256, null)

  assert.equal(state.approvals[1].source, 'fixture')
  assert.equal(state.approvals[1].decision, 'allowed')
  assert.equal(state.approvals[1].expires, 32000)
  assert.equal(state.approvals[1].evidenceSha256, 'ab'.repeat(32))

  assert.equal(state.engineeringActivities.length, 4)
  assert.equal(state.engineeringActivities[0].testStatus, null)
  assert.equal(state.engineeringActivities[0].authorized, false)

  // Verify security gate triggers on unauthorized tool activity.
  const accept3 = eventCursor()
  let blockedState = beginConnectAttempt(createActivityState())
  const badTool = makeEvent(1, 'tool.started', {
    runtimeId: 'rt-bad',
    data: { source: 'provider', kind: 'fileChange', status: 'inProgress', changeCount: 2, testStatus: null, authorized: false },
  })
  blockedState = reduceRuntimeEvent(blockedState, badTool, accept3(badTool), 5000)
  const gates = evaluateSecurityGates({
    capState: cap,
    selectedProfile: 'engineeringReadOnly',
    adapter: { executable: 'C:\\codex.exe', warning: null, blocked: false },
    runtime: blockedState,
  })
  assert.equal(gates.some(g => g.id === 'profile-unadmitted'), true)
  assert.equal(gates.some(g => g.id === 'unauthorized-tool'), true)
})

test('Desktop.tsx, ActivityPanel.tsx, and HarnessPanels.tsx wire Harness contracts without mock approvals', () => {
  const desktop = readFileSync(new URL('../src/Desktop.tsx', import.meta.url), 'utf8')
  const panel = readFileSync(new URL('../src/ActivityPanel.tsx', import.meta.url), 'utf8')
  const harnessPanels = readFileSync(new URL('../src/HarnessPanels.tsx', import.meta.url), 'utf8')

  const access = readFileSync(new URL('../src/providers/useProviderAccess.ts', import.meta.url), 'utf8')
  assert.match(desktop, /const access = useProviderAccess\(\)/)
  assert.match(access, /invoke<unknown>\('harness_capabilities'\)/)
  assert.match(access, /setCapabilityState\(parseHarnessCapabilities\(raw\)\)/)
  assert.match(desktop, /provider\.codex\.cancel\(binding\)/)
  const driver = readFileSync(new URL('../src/providers/driver.ts', import.meta.url), 'utf8')
  assert.match(driver, /request<void>\('codex', \{ op: 'cancel', binding: \{ kind: 'appServer', target \} \}\)/)
  assert.match(desktop, /WorkspaceIdentityCard/)
  // Alpha.2 pins the execution profile to the admitted chat-only profile and
  // moves the gate notices into developer diagnostics. No profile switcher and
  // no always-on gate banner may return to the default interface.
  assert.match(desktop, /useState<ExecutionProfileId>\('chatOnly'\)/)
  assert.match(desktop, /evaluateSecurityGates/)
  assert.doesNotMatch(desktop, /ExecutionProfilePanel/)
  assert.doesNotMatch(desktop, /SecurityGatesBanner/)
  assert.match(panel, /StopLifecycleCard/)
  assert.match(panel, /ApprovalSection/)
  assert.match(panel, /EngineeringActivitySection/)
  assert.match(panel, /无会话关联/)
  for (const label of [
    'Cancel Requested',
    'Provider Acknowledged',
    'Turn Terminated',
    'Process Exited',
    'Stop Confirmed',
    'Stop Unknown',
  ]) {
    assert.ok(harnessPanels.includes(label), `missing label: ${label}`)
  }
  assert.doesNotMatch(harnessPanels, /同意审批|批准执行|Approve/)
})
