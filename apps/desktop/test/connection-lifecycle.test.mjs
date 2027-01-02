import { test } from 'node:test'
import { RUNTIME_TURN_STATUSES, turnEventDisposition } from '../src/stateContract.ts'
import assert from 'node:assert/strict'
import {
  beginConnectAttempt,
  completeConnectAttempt,
  createActivityState,
  eventCursor,
  reduceRuntimeEvent,
} from '../src/runtime.ts'
import { codexAutoConnectBlock, codexAutoReconnectBlock } from '../src/connectionLifecycle.ts'

const adapter = { executable: 'C:/fixture/codex.exe', warning: null, blocked: false }
const capabilityReady = {
  status: 'ready',
  capabilities: {
    version: 1,
    profiles: [
      { profile: 'chatOnly', available: true },
      { profile: 'engineeringReadOnly', available: false },
    ],
    nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
    cancelActiveTurn: true, strictMediumVerified: false,
  },
}
const capabilityLoading = { status: 'loading' }
const capabilityBlocked = { status: 'blocked', capabilities: null, reason: 'blocked' }

function baseConnectInput(overrides = {}) {
  return {
    dataLoaded: true, adapter, capabilityState: capabilityReady, stopBlocked: false,
    phase: 'disconnected', hasModels: false, busy: false, ...overrides,
  }
}

function makeEvent(seq, kind, overrides = {}) {
  return {
    version: 1, runtimeId: 'rt-1', seq, kind, sessionId: null, requestId: null,
    threadId: null, turnId: null, data: null, ...overrides,
  }
}

function stateAfterAbnormalExit({ withTurn = false } = {}) {
  let state = beginConnectAttempt(createActivityState())
  const accept = eventCursor()
  let seq = 0
  const push = (kind, extra = {}) => {
    const ev = makeEvent(++seq, kind, extra)
    state = reduceRuntimeEvent(state, ev, accept(ev), 1000 + seq * 10)
  }
  push('runtime.connecting')
  push('process.started', { data: { pid: 4321 } })
  push('connection.initialized')
  push('runtime.ready')
  state = completeConnectAttempt(state, 'rt-1', 2000)
  if (withTurn) {
    push('turn.started', {
      sessionId: 1, requestId: 'req-1', threadId: 'thread-1', turnId: 'turn-1',
      data: {},
    })
  }
  push('runtime.closing', { data: { reason: 'exit' } })
  push('process.exit', { data: { pid: 4321, code: 1, forced: false, treeConfirmed: true } })
  push('runtime.disconnected')
  return state
}

function reconnectInput(activityState, overrides = {}) {
  return {
    activityState, adapter, capabilityState: capabilityReady, busy: false,
    unresolved: false, autoReconnectUsed: false, ...overrides,
  }
}

test('Codex auto-connect is attempted only when configured, admitted, idle and disconnected', () => {
  assert.equal(codexAutoConnectBlock(baseConnectInput()), null)
  assert.match(codexAutoConnectBlock(baseConnectInput({ dataLoaded: false })), /尚未读取/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ adapter: undefined })), /尚未完成/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ capabilityState: capabilityLoading })), /未准入/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ capabilityState: capabilityBlocked })), /未准入/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ adapter: { ...adapter, blocked: true, warning: 'blocked env' } })), /blocked env/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ adapter: { ...adapter, executable: null } })), /未找到 Codex/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ stopBlocked: true })), /Stop Unknown/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ hasModels: true })), /已有连接/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ busy: true })), /正在处理/)
  assert.match(codexAutoConnectBlock(baseConnectInput({ phase: 'exited_abnormal' })), /当前连接阶段/)
})

test('a Windows program awaiting native confirmation cannot start or reconnect silently', () => {
  const state = stateAfterAbnormalExit()
  for (const requiresRuntimeConfirmation of [true, null, 'false', 0]) {
    const pending = { ...adapter, requiresRuntimeConfirmation }
    assert.match(codexAutoConnectBlock(baseConnectInput({ adapter: pending })), /核对.*程序/)
    assert.match(codexAutoReconnectBlock(reconnectInput(state, { adapter: pending })), /核对.*程序/)
  }
  const ready = { ...adapter, requiresRuntimeConfirmation: false }
  assert.equal(codexAutoConnectBlock(baseConnectInput({ adapter: ready })), null)
  assert.equal(codexAutoReconnectBlock(reconnectInput(state, { adapter: ready })), null)
  assert.notEqual(codexAutoConnectBlock(baseConnectInput({ adapter: ready, stopBlocked: true })), null)
  assert.notEqual(codexAutoReconnectBlock(reconnectInput(state, { adapter: ready, unresolved: true })), null)
})

test('Codex auto-reconnect is allowed once after confirmed abnormal exit with no pending turn', () => {
  const state = stateAfterAbnormalExit()
  assert.equal(state.phase, 'exited_abnormal')
  assert.equal(state.process.state, 'exited')
  assert.equal(state.process.treeConfirmed, true)
  assert.equal(codexAutoReconnectBlock(reconnectInput(state)), null)

  assert.match(codexAutoReconnectBlock(reconnectInput(state, { autoReconnectUsed: true })), /已使用过/)
  assert.match(codexAutoReconnectBlock(reconnectInput(state, { busy: true })), /操作进行中/)
  assert.match(codexAutoReconnectBlock(reconnectInput(state, { capabilityState: capabilityBlocked })), /未准入/)
  assert.match(codexAutoReconnectBlock(reconnectInput(state, { adapter: { ...adapter, blocked: true } })), /运行环境不可用/)
  assert.match(codexAutoReconnectBlock(reconnectInput({ ...state, phase: 'exited_user' })), /不是异常断线/)
  assert.match(codexAutoReconnectBlock(reconnectInput({ ...state, process: { ...state.process, state: 'running' } })), /退出尚未确认/)
  assert.match(codexAutoReconnectBlock(reconnectInput({ ...state, process: { ...state.process, treeConfirmed: false } })), /退出尚未确认/)
  assert.match(codexAutoReconnectBlock(reconnectInput({ ...state, process: { ...state.process, closeReason: 'unexpected-request' } })), /关闭原因/)
  assert.match(codexAutoReconnectBlock(reconnectInput(state, { unresolved: true })), /未决轮次/)
  assert.match(codexAutoReconnectBlock(reconnectInput({ ...state, unauthorizedToolDetected: true })), /未授权工具/)
  assert.match(codexAutoReconnectBlock(reconnectInput({
    ...state,
    stopState: { ...state.stopState, stopUnknown: { seq: 1, at: 1, active: true, reason: 'unknown' } },
  })), /Stop Unknown/)
  assert.match(codexAutoReconnectBlock(reconnectInput({
    ...state,
    activeTurnBinding: { runtimeId: 'rt-1', sessionId: 1, requestId: 'r', threadId: 't', turnId: 'turn' },
  })), /活动轮次/)
  assert.match(codexAutoReconnectBlock(reconnectInput({
    ...state,
    sessionTurns: { 1: { ...state.activeTurn, status: 'running' } },
  })), /未决轮次/)
  assert.match(codexAutoReconnectBlock(reconnectInput({
    ...state,
    sessionTurns: { 1: { ...state.activeTurn, status: 'unknown' } },
  })), /未决轮次/)
})

test('a crash during a Codex turn is never auto-reconnected or auto-resent', () => {
  const crashed = stateAfterAbnormalExit({ withTurn: true })
  assert.equal(crashed.phase, 'exited_abnormal')
  assert.equal(crashed.sessionTurns[1]?.status, 'running')
  assert.match(codexAutoReconnectBlock(reconnectInput(crashed)), /未决轮次/)
  assert.notEqual(
    codexAutoReconnectBlock(reconnectInput({ ...crashed, sessionTurns: {} })),
    null,
    'activeTurn must still block while a session turn is running',
  )
  assert.notEqual(
    codexAutoReconnectBlock(reconnectInput({ ...crashed, sessionTurns: {}, activeTurn: { ...crashed.activeTurn, status: 'unknown' } })),
    null,
  )
})

test('Codex recovery respects unresolved states in the active or any older session', () => {
  const state = stateAfterAbnormalExit()
  for (const status of [...RUNTIME_TURN_STATUSES, 'future']) {
    const turn = { ...state.activeTurn, requestId: 'old', status }
    // Check our retry policy against the same terminal-state rules the host UI uses.
    const settled = RUNTIME_TURN_STATUSES.includes(status) &&
      turnEventDisposition(turn, { kind: 'session.checking', requestId: 'fresh' }) === 'apply'
    for (const patch of [{ activeTurn: turn }, { sessionTurns: { 4: turn, 9: state.activeTurn } }]) {
      const result = codexAutoReconnectBlock(reconnectInput({ ...state, ...patch }))
      assert.equal(result === null, settled, status)
    }
  }
})

test('a confirmed process exit cannot replace missing events or an overdue stop receipt', () => {
  const state = stateAfterAbnormalExit()
  assert.match(codexAutoReconnectBlock(reconnectInput({ ...state, hasGap: true })), /事件/)
  for (const evidence of [
    { cancelInvokeAcceptedAt: 100 },
    { cancelRequested: { seq: 2, at: 100 } },
    { providerAcknowledged: { seq: 3, at: 101 } },
  ]) {
    const stopState = { ...state.stopState, ...evidence }
    assert.match(codexAutoReconnectBlock(reconnectInput({ ...state, stopState })), /停止/)
    const confirmed = { ...stopState, stopConfirmed: { seq: 5, at: 105, preemptedByCompletion: false } }
    assert.equal(codexAutoReconnectBlock(reconnectInput({ ...state, stopState: confirmed })), null)
  }
})
