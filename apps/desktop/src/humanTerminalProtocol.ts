import { invoke } from '@tauri-apps/api/core'

export type TerminalInput =
  | { kind: 'line'; text: string }
  | { kind: 'key'; key: 'eof' | 'backspace' | 'clearLine' }
  | { kind: 'interrupt' }
  | { kind: 'resize'; cols: number; rows: number }

export type Cursor = { request: string; revision: number }
export type TerminalAction =
  | { op: 'status'; cursor: Cursor | null }
  | { op: 'open'; bound: number }
  | { op: 'input'; request: string; serial: number; input: TerminalInput }
  | { op: 'stop' | 'recover'; request: string }
export type TerminalPort = (project: number, action: TerminalAction) => Promise<unknown>

export const terminalPort: TerminalPort = (project, action) =>
  invoke('human_terminal_request', { project, action })

type PlainPhase = 'offline' | 'restricted' | 'elsewhere' | 'unbound'
type Observed = { exitCode: number | null; signal: number | null; groupEmpty: boolean | null }
export type Session = {
  phase: 'running' | 'stopping' | 'unknown'
  request: string
  text: string
  cursor: Cursor | null
  serial: number
  cols: number
  rows: number
  observed: Observed
  canRecover: boolean
  stale: boolean
  forkSeen: boolean
  residualSeen: boolean
}
export type View =
  | { phase: PlainPhase }
  | { phase: 'ready'; bound: number; cwd: string }
  | Session

function within(n: unknown, min: number, max = Number.MAX_SAFE_INTEGER): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max
}

function invalid(): never { throw new Error('invalid terminal state') }

export function parseStatus(value: unknown, project: number, prior: View | null): View {
  if (!value || typeof value !== 'object') return invalid()
  const v = value as Record<string, unknown>
  if (v.project !== project || !within(project, 1)) return invalid()
  const phase = v.phase
  if (phase === 'offline' || phase === 'restricted' || phase === 'elsewhere' || phase === 'unbound')
    return { phase }
  if (phase === 'ready' && within(v.bound, 0) && typeof v.cwd === 'string' &&
      v.cwd.startsWith('/') && v.cwd.length <= 1024) return { phase, bound: v.bound, cwd: v.cwd }
  if (phase !== 'running' && phase !== 'stopping' && phase !== 'unknown') return invalid()
  const request = v.request
  if (typeof request !== 'string' || !/^[a-f0-9]{32}$/.test(request)) return invalid()
  const old = prior && 'request' in prior && prior.request === request ? prior : null
  if (old && ((old.phase !== 'running' && phase === 'running') ||
      (old.phase === 'unknown' && phase !== 'unknown'))) return invalid()
  if (!v.observed || typeof v.observed !== 'object') return invalid()
  const { exitCode, signal, groupEmpty } = v.observed as Record<string, unknown>
  if ((exitCode !== null && !within(exitCode, 0, 255)) || (signal !== null && !within(signal, 1, 127)) ||
      (signal !== null && exitCode !== null) || (groupEmpty !== null && typeof groupEmpty !== 'boolean') ||
      (groupEmpty !== null && signal === null && exitCode === null) ||
      (phase === 'running' && (exitCode !== null || signal !== null || v.stale))) return invalid()
  const observed = { exitCode, signal, groupEmpty }
  const stale = v.stale === true
  const forkSeen = v.forkSeen === true
  const residualSeen = v.residualSeen === true
  const canRecover = phase === 'unknown' && v.canRecover === true && !stale
  if (v.revision === undefined && phase !== 'running') {
    return { phase, request, observed, stale, forkSeen, residualSeen, canRecover, text: '', cursor: null, serial: 0, cols: 0, rows: 0 }
  }
  const { revision, serial, cols, rows } = v
  if (!within(revision, 0) || !within(serial, 1, 0xffffffff) ||
      !within(cols, 40, 240) || !within(rows, 10, 90) ||
      (old && (serial < old.serial || revision < (old.cursor?.revision ?? 0)))) return invalid()
  const text = v.text === null && old?.cursor?.revision === revision ? old.text : v.text
  if (typeof text !== 'string' || text.length > 131_072 || stale) return invalid()
  return { phase, request, forkSeen, residualSeen, cursor: { request, revision }, text, serial, cols, rows, observed, canRecover: false, stale }
}

export function terminalError(code: unknown) {
  switch (code) {
    case 'cancelled': return '已取消，没有发送。'
    case 'invalidInput': return '仅支持一行普通文本，最多 2,048 字节。请移除凭据或不可见字符。'
    case 'busy': return '有操作尚未完成。请先核对活动状态，再刷新终端。'
    case 'stale': return '目录、项目或终端已变化。请检查本地文件夹并刷新。'
    case 'restricted': return '本版本尚未开放 Mac 终端。'
    case 'offline': return '离线工作区不会启动终端。'
    case 'shell': return '无法核验系统自带的 /bin/bash，已阻止启动。'
    case 'pty': return '系统未能分配终端，尚未启动。'
    case 'unverified': return '未确认系统已重启，旧会话仍待核对。'
    default: return '结果未知，未自动重试。请刷新并确认上次操作的结果，再决定下一步。'
  }
}

export function safeInput(text: string) {
  return !/[\x00-\x1f\x7f-\x9f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(text) &&
    new TextEncoder().encode(text).length <= 2048
}

export function initialSize(pixelWidth: number, pixelHeight: number, fontSize = 13, lineHeight = 20) {
  return { kind: 'resize' as const,
    cols: Math.max(40, Math.min(240, Math.floor((pixelWidth - 24) / (fontSize * 0.603)))),
    rows: Math.max(10, Math.min(90, Math.floor((pixelHeight - 24) / lineHeight))) }
}
