import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { invalidateCodexAccount, peekAgentAuth } from '../agentAccountStore'
import { codexAutoConnectBlock, codexAutoReconnectBlock } from '../connectionLifecycle'
import { parseHarnessCapabilities, type HarnessCapabilityState } from '../harness'
import type { RuntimeActivityState } from '../runtime'
import { provider, type Adapter } from './driver'

/** One desktop owns discovery and automatic retry policy across all views. */
export function useProviderAccess() {
  const [adapter, setAdapter] = useState<Adapter>()
  const [capabilityState, setCapabilityState] = useState<HarnessCapabilityState>({ status: 'loading' })
  const [autoConnectNote, setAutoConnectNote] = useState('')
  const [noProviderMode, setNoProviderMode] = useState<boolean | null>(null)
  const startup = useRef({ attempted: false, reconnected: false, connecting: false })
  const selection = useRef(0)
  useEffect(() => {
    let current = true
    const revision = ++selection.current
    void invoke<unknown>('harness_capabilities').then(raw => {
      if (current) setCapabilityState(parseHarnessCapabilities(raw))
    }).catch(() => {
      if (current) setCapabilityState({ status: 'blocked', capabilities: null, reason: '未能核对权限，已关闭连接和发送。' })
    })
    void provider.codex.discover().then(value => {
      if (current && revision === selection.current) setAdapter(value)
    }).catch(() => {
      if (current && revision === selection.current)
        setAdapter({ executable: null, warning: '无法核对运行环境，请重新检查。', blocked: true })
    })
    void provider.access().then(mode => {
      if (!current) return
      if (typeof mode?.noProvider !== 'boolean') throw new Error()
      setNoProviderMode(mode.noProvider)
    }).catch(() => {
      if (current) setAutoConnectNote('未能核对本机连接权限，请重新打开应用。')
    })
    return () => { current = false; selection.current++ }
  }, [])

  function manualConnection(retry: 'allow' | 'block') {
    if (adapter && adapter.macHost !== true) selection.current++
    startup.current.attempted = true
    startup.current.reconnected = retry === 'block'
  }
  async function refreshWindowsProgram(signal: AbortSignal, candidate: boolean) {
    if (signal.aborted || noProviderMode !== false || !adapter || adapter.macHost === true || startup.current.connecting) return
    // A new program requires an explicit connect even if the previous
    // runtime was eligible for an automatic retry.
    manualConnection('block')
    const revision = selection.current
    let next: Adapter
    try {
      next = await provider.codex.discover()
      if (next.macHost !== false || typeof next.blocked !== 'boolean' ||
          !(next.executable === null || typeof next.executable === 'string') ||
          (!next.blocked && candidate !== Boolean(next.executable))) throw new Error()
    } catch {
      next = { macHost: false, executable: null, blocked: true, warning: '未能核对 Codex 程序，请重新检测安装。' }
    }
    if (signal.aborted || revision !== selection.current) return
    if (next.blocked || !next.executable || next.requiresRuntimeConfirmation ||
        next.executable !== adapter.executable) invalidateCodexAccount()
    setAdapter(next)
    setAutoConnectNote(next.blocked ? next.warning || '请检查 Codex 安装。' : '')
    if (next.blocked) throw new Error()
  }
  return { adapter, setAdapter, capabilityState, noProviderMode, autoConnectNote, setAutoConnectNote,
    startup, selection, manualConnection, refreshWindowsProgram }
}

export type ProviderAccess = ReturnType<typeof useProviderAccess>

type Connection = {
  loaded: boolean
  busy: boolean
  working: { current: boolean }
  hasModels: boolean
  activityState: RuntimeActivityState
  unresolved: boolean
  stopBlocked: boolean
  run: (label: string, work: () => Promise<void>) => Promise<boolean>
  connect: () => Promise<void>
}

export function useAutomaticConnection(access: ProviderAccess, host: Connection) {
  const { startup, adapter, capabilityState, noProviderMode, setAutoConnectNote } = access
  const { loaded, busy, working, hasModels, activityState, unresolved, stopBlocked, run, connect } = host
  useEffect(() => {
    const state = startup.current
    if (state.attempted || noProviderMode === null) return
    if (noProviderMode) {
      state.attempted = true
      setAutoConnectNote('无 Provider GUI 测试模式：已禁止 Codex 自动初始化')
      return
    }
    if (!loaded || !adapter || capabilityState.status === 'loading' ||
        busy || working.current || hasModels || activityState.phase !== 'disconnected') return
    state.attempted = true
    const blocker = codexAutoConnectBlock({
      dataLoaded: loaded, adapter, capabilityState, stopBlocked, phase: activityState.phase, hasModels, busy,
    })
    if (blocker) {
      setAutoConnectNote(`Codex 未自动初始化：${blocker}`)
      return
    }
    state.reconnected = false
    void run('正在自动连接 Codex', connect)
  }, [loaded, adapter, capabilityState, busy, hasModels, activityState.phase, stopBlocked, noProviderMode])

  useEffect(() => {
    const state = startup.current
    if (noProviderMode !== false || state.reconnected || state.connecting ||
        ['waiting', 'cancelling'].includes(peekAgentAuth()?.agents.codex?.flow.state ?? '')) return
    const blocker = codexAutoReconnectBlock({
      activityState, adapter, capabilityState, busy: busy || working.current,
      unresolved, autoReconnectUsed: state.reconnected,
    })
    if (blocker) return
    state.reconnected = state.connecting = state.attempted = true
    setAutoConnectNote('旧进程已退出，正在重连 Codex。不会重发消息。')
    void run('正在重新连接 Codex', connect).finally(() => { state.connecting = false })
  }, [activityState, adapter, capabilityState, busy, unresolved, noProviderMode])
}
