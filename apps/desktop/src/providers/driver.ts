import { productByHost } from '../productAgents.ts'
import { Channel, invoke } from '@tauri-apps/api/core'
import type { WorkflowBinding } from '../workflow/contract'
import type { AccountAgentId } from '../agentAccountModel'
import type { AdapterSummary } from '../connectionLifecycle'
import type { CancelTurnBinding } from '../harness'
import type { Catalog } from '../models'
import type { PreviewStreamEvent } from '../nativePreviewModel'
import type { PreviewOperation } from '../previewHost'
import type { RuntimeEvent } from '../runtime'
import type { WindowsDshOperation } from '../DshLive'

export type Adapter = AdapterSummary & { macHost?: boolean; macB1Chat?: boolean }
type CodexTurn = {
  session: number
  runtimeId: string
  catalogEpoch: number
  requestId: string
  model: string
  effort?: string | null | undefined
  prompt: string
}
type Frame<T> = { provider: AccountAgentId; event: T }
type Action = { op: string; [name: string]: unknown }
type AuthOp = 'probe' | 'startLogin' | 'cancelLogin'

function request<T>(provider: AccountAgentId | null, action: Action): Promise<T> {
  return invoke<T>('provider_request', { request: { provider, action } })
}

// One typed envelope for both transports. The inner reducer still checks
// the WS02 runtime, sequence, session and request evidence independently.
function stream<R, E>(provider: AccountAgentId | null, action: Action, receive: (event: E) => void) {
  const events = new Channel<Frame<E>>()
  events.onmessage = frame => {
    if (provider && frame?.provider === provider && frame.event && typeof frame.event === 'object') {
      receive(frame.event)
    }
  }
  return invoke<R>('provider_stream', { request: { provider, action }, events })
}

export const provider = {
  access: () => request<{ noProvider?: boolean }>(null, { op: 'access' }),
  authStatus: () => request<unknown>(null, { op: 'authStatus' }),
  reconnectLost: <T>() => request<T>(null, { op: 'reconnectLost' }),
  openInstallGuide: (id: AccountAgentId) => request<boolean>(id, { op: 'openInstallGuide' }),
  authenticate: (id: AccountAgentId, op: AuthOp) => request<unknown>(id, { op }),
  codex: {
    discover: () => request<Adapter>('codex', { op: 'discover' }),
    account: () => request<unknown>('codex', { op: 'readAccount', request: { op: 'read' } }),
    connect: (receive: (event: RuntimeEvent) => void) =>
      stream<Catalog, RuntimeEvent>('codex', { op: 'connect' }, receive),
    disconnect: (runtimeId: string) => request<void>('codex', { op: 'disconnect', runtimeId }),
    send: (input: CodexTurn, workflow?: WorkflowBinding) =>
      request<void>('codex', { op: 'send', turn: { kind: 'appServer', input }, ...(workflow && { workflow }) }),
    cancel: (target: CancelTurnBinding) =>
      request<void>('codex', { op: 'cancel', binding: { kind: 'appServer', target } }),
    reconcile: (runtimeId: string, session: number) =>
      request<void>('codex', { op: 'reconcile', target: { kind: 'appServer', runtimeId, session } }),
  },
  acp<R>(operation: PreviewOperation, receive: (event: PreviewStreamEvent) => void) {
    if (!('agent' in operation)) return stream<R, PreviewStreamEvent>(null, operation, receive)
    const { agent, op, ...params } = operation
    const id = Object.hasOwn(productByHost, agent) ? productByHost[agent] : null
    if (!id) return Promise.reject(new Error('未识别的 Agent。'))
    if (id === 'grok-build' && !['connect', 'disconnect', 'reconcileExit', 'cancel', 'sessionLifecycle', 'renameLocalSession'].includes(op)) {
      return Promise.reject(new Error('Grok Build 暂不支持该操作。'))
    }
    if (operation.op === 'send') {
      const { workflow, agent: _agent, op: _op, ...turn } = operation
      return stream<R, PreviewStreamEvent>(id,
        { op, turn: { kind: 'acp', ...turn }, ...(workflow && { workflow }) }, receive)
    }
    const target = { kind: 'acp', ...params }
    const action = op === 'cancel' ? { op, binding: target }
      : op === 'reconcile' ? { op, target } : { op, ...params }
    return stream<R, PreviewStreamEvent>(id, action, receive)
  },
  windowsDsh<R, E>(operation: WindowsDshOperation, receive: (event: E) => void) {
    return stream<R, E>('deepseek-harness', { op: 'windowsDsh', request: operation }, receive)
  },
}
