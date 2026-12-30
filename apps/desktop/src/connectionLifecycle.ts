// Pure lifecycle decisions for the persistent Codex runtime. Kept separate
// from React so the auto-connect and limited-reconnect conditions are unit
// tested without rendering the full Desktop.
import type { ConnectionPhase, RuntimeActivityState } from './runtime.ts'
import type { HarnessCapabilityState } from './harness.ts'
import { isLiveChatAdmitted } from './harness.ts'

export type AdapterSummary = { executable: string | null; warning: string | null; blocked: boolean }

export type CodexAutoConnectInput = {
  dataLoaded: boolean
  adapter: AdapterSummary | undefined
  capabilityState: HarnessCapabilityState
  stopBlocked: boolean
  phase: ConnectionPhase
  hasModels: boolean
  busy: boolean
}

/** Returns null only when the startup auto-connect may attempt once. */
export function codexAutoConnectBlock(input: CodexAutoConnectInput): string | null {
  if (!input.dataLoaded) return '工作区尚未读取'
  if (!input.adapter) return '运行环境预检尚未完成'
  if (!isLiveChatAdmitted(input.capabilityState)) return 'Harness 能力校验未通过或 chatOnly 未准入'
  if (input.adapter.blocked) return input.adapter.warning || '运行环境预检未通过'
  if (!input.adapter.executable) return '未找到 Codex 原生程序'
  if (input.stopBlocked) return '停止状态未知（Stop Unknown），禁止建立新连接'
  if (input.hasModels) return 'Codex 已有连接'
  if (input.busy) return '正在处理其他操作'
  if (input.phase !== 'disconnected') return `当前连接阶段为 ${input.phase}`
  return null
}

export type CodexAutoReconnectInput = {
  activityState: RuntimeActivityState
  adapter: AdapterSummary | undefined
  capabilityState: HarnessCapabilityState
  busy: boolean
  unresolved: boolean
  autoReconnectUsed: boolean
}

/**
 * One automatic reconnect is allowed only after an abnormal transport / process
 * exit where the old process exit was confirmed, there is no pending/unknown
 * turn, no active binding, and no security event (unauthorized tool / Stop
 * Unknown). It never resends a message; the caller connects only.
 */
export function codexAutoReconnectBlock(input: CodexAutoReconnectInput): string | null {
  const a = input.activityState
  if (input.autoReconnectUsed) return '本次连接已使用过自动重连'
  if (input.busy) return '有操作进行中'
  if (!isLiveChatAdmitted(input.capabilityState)) return 'Harness 能力未准入'
  if (!input.adapter || input.adapter.blocked || !input.adapter.executable) return '运行环境不可用'
  if (a.phase !== 'exited_abnormal') return '当前阶段不是异常断线'
  if (a.process.state !== 'exited' || a.process.treeConfirmed !== true) return '旧进程退出尚未确认'
  const reason = a.process.closeReason ?? ''
  if (reason !== 'exit' && reason !== 'transport') return '关闭原因不是可重连的异常断线'
  if (a.unauthorizedToolDetected) return '检测到未授权工具活动'
  if (a.stopState.stopUnknown?.active === true) return '停止状态未知（Stop Unknown）'
  if (a.activeTurnBinding !== null) return '仍有活动轮次'
  if (input.unresolved) return '存在未决轮次（pending/unknown）'
  if (Object.values(a.sessionTurns).some(turn => turn.status === 'running' || turn.status === 'unknown')) return '存在未决轮次'
  if (a.activeTurn.status === 'running' || a.activeTurn.status === 'unknown') return '存在未决轮次'
  return null
}
