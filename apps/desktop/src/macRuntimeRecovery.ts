import { AGENT_STATUS_WORDS as STATUS } from './agentStatusWords.ts'
import { previewLinkProblem } from './accountReconnect.ts'
import type { PreviewAgentState } from './nativePreviewModel'

type Recovery = {
  label: string
  detail: string
  disconnect?: string
  record?: { ticket: string; label: string }
}

/** A failed handshake is independent of a live child and of billing permission.
 * Only show a recovery action which the hosting process can still perform. */
export function macRecovery(state?: PreviewAgentState): Recovery | null {
  const status = state?.macLifecycle
  const unknown = {
    label: '退出状态未知',
    detail: '无法核对原进程或退出记录。请保留现场，稍后重新核对。再次连接和更新已暂停。',
  }
  if (!status) {
    // Stale snapshots from earlier hosts had only a blocking reason.
    if (typeof state?.reason === 'string' && state.reason.startsWith('无法确认 ACP 进程已退出')) return unknown
    return null
  }
  const ticket = typeof status.ticket === 'string' && /^[a-f0-9]{64}$/.test(status.ticket) ? status.ticket : ''
  switch (status.phase) {
    case 'idle':
    case 'failed':
      return null
    case 'connected': {
      // The lifecycle observation and the last process count can straddle
      // an exit. Preserve the explicit recovery path until the next snapshot.
      if ('bindingRevision' in status && state?.connected !== true) return unknown
      const problem = previewLinkProblem(state)
      return problem ? { label: STATUS.pending, detail: problem, disconnect: '断开并核对' } : null
    }
    case 'connecting':
      return { label: '正在连接', detail: '正在核对进程和协议，请等待本次连接结束。' }
    case 'owned':
      return {
        label: '进程仍在运行',
        detail: '尚无可用连接。应用仍持有原进程，可以断开并核对退出。',
        disconnect: '断开并核对',
      }
    case 'unconfirmed':
      return {
        label: '退出待核对',
        detail: '无法确认原进程及其辅助进程已退出。可先刷新状态，或再次请求原连接断开。',
        disconnect: '断开并核对',
      }
    case 'settled':
      return {
        label: '等待确认断开',
        detail: '已观察到原进程退出，进程组已清空。请确认断开以完成核对。',
        disconnect: '确认断开',
      }
    case 'orphan':
      return {
        label: '原进程仍可见',
        detail: '当前窗口没有原进程的控制权。请先在原应用中断开，无法断开时请保存工作并重启 Mac。',
      }
    case 'witness':
      return ticket ? {
        label: '旧版退出待核对',
        detail: '旧版记录没有进程身份。先记录当前现场，再保存工作并重启 Mac。记录现场不会停止进程或清除记录。',
        record: { ticket, label: '记录当前现场' },
      } : unknown
    case 'reboot':
      return {
        label: '等待重启 Mac',
        detail: '请保存工作并重启 Mac，随后回到此处核对退出记录。仅重新打开应用无法完成核对。',
      }
    case 'ready':
      return ticket ? {
        label: '已核对系统重启',
        detail: '记录与重启前一致。归档旧记录后仍需手动连接，不会自动重试或发送消息。',
        record: { ticket, label: '归档已核对记录' },
      } : unknown
    default:
      return unknown
  }
}

export function macConnectionWarning(state?: PreviewAgentState) {
  const recovery = macRecovery(state)
  if (recovery) return { label: recovery.label, reason: recovery.label + '。请在「Agent 与账户」核对本机运行时。' }
  // Windows Job Objects share the runtime/transport evidence but have no
  // Mac lifecycle. Suppress a stale reading without offering Mac controls.
  if (!state?.macLifecycle) {
    const issue = previewLinkProblem(state)
    return issue ? { label: STATUS.pending, reason: issue } : null
  }
  return state.macLifecycle.phase === 'failed'
    ? { label: '连接失败', reason: '上次连接失败。请在「Agent 与账户」查看原因。' } : null
}

export function macConnectionIssue(state?: PreviewAgentState): string {
  return macConnectionWarning(state)?.reason ?? ''
}

// Display-only. Permission is always rechecked in the native confirmation
// command and again before launch. No inferred model or account eligibility.
export function macProgramChange(state?: PreviewAgentState, verified?: string | null) {
  const saved = state?.macLifecycle
  if (!state || !saved?.authorized || !['idle', 'failed'].includes(saved.phase) ||
      state.connected || state.connecting || state.safeToStart || macRecovery(state)) return null
  const release = (v: unknown) => typeof v === 'string' && /^\d{1,4}(?:\.\d{1,4}){1,3}$/.test(v) ? v : null
  const before = release(saved.approvedVersion)
  const current = release(verified)
  const pending = state.reason === '程序版本或摘要已变化，请在「Agent 与账户」重新核验并授权。'
  if (pending) {
    const label = before && current && before !== current
      ? '上次授权 ' + before + '，本机已核验 ' + current + '。'
      : '本机程序已变化，原运行授权已失效。'
    return { label: '需要重新授权', detail: label + '请核对原生窗口中的程序和使用范围。确认后再连接，取消会保留原记录。', renew: true }
  }
  // Raw OS and protocol errors may contain paths, private addresses or keys.
  return {
    label: '程序核验未通过',
    detail: '未确认原程序的版本、签名或安装位置。请检查官方安装并重新检测。原授权不会自动转移。',
    renew: false,
  }
}
