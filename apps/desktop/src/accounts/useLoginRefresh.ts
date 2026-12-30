import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { provider } from '../providers/driver'
import { parseAgentAuthSnapshot, parseCodexSnapshot, codexLoginFailure, type AgentAuthSnapshot } from '../agentAccountModel'
import { accountGeneration, commitAgentAuth, commitCodexSnapshot, peekAgentAuth, peekCodexSnapshot } from '../agentAccountStore'
import type { ReconnectResult } from '../accountReconnect'

// A login explicitly started here can authorize ONE fresh catalog and account
// read. A historical status, another attempt, or a mere tab change never can.
export function useLoginRefresh(
  enabled: boolean,
  disconnected: boolean,
  auth: AgentAuthSnapshot | null,
  reconnect: (agent: 'codex', signal: AbortSignal) => Promise<ReconnectResult>,
) {
  const [ticket, setTicket] = useState<number | null>(null)
  const [notice, setNotice] = useState('')
  const reconnectNow = useRef(reconnect)
  useLayoutEffect(() => { reconnectNow.current = reconnect })
  const owner = useRef<AbortController | null>(null)
  const consumed = useRef(false)
  function clear() {
    owner.current?.abort()
    owner.current = null
    setTicket(null)
    setNotice('')
  }
  useLayoutEffect(() => {
    if (!enabled) clear()
    return () => { owner.current?.abort(); owner.current = null }
  }, [enabled])

  function accept(start: AgentAuthSnapshot) {
    if (!enabled || !start.codexAttempt || !start.revision || start.noProviderMode ||
        peekAgentAuth() !== start || !['waiting', 'succeeded'].includes(start.agents.codex?.flow.state ?? '')) return false
    clear()
    owner.current = new AbortController()
    consumed.current = false
    setTicket(start.codexAttempt)
    setNotice('正在核对官方登录，成功后将刷新模型与额度。')
    return true
  }

  const state = auth?.agents.codex?.flow.state
  useEffect(() => {
    const op = owner.current
    if (!op || !ticket || !enabled || consumed.current) return
    if (auth?.codexAttempt !== ticket || auth.noProviderMode || peekAgentAuth() !== auth) {
      clear()
      return
    }
    if (state === 'waiting') {
      let active = true
      let timer: ReturnType<typeof setTimeout>
      async function poll() {
        if (!op || op.signal.aborted || !active) return
        try {
          const next = parseAgentAuthSnapshot(await provider.authStatus())
          if (!active || op.signal.aborted || peekAgentAuth() !== auth) return
          if (!next?.revision || next.codexAttempt !== ticket || next.noProviderMode || !next.agents.codex) {
            clear()
            setNotice('登录状态已变化，请重新核对。')
            return
          }
          commitAgentAuth(next)
        } catch {
          if (active && !op.signal.aborted) setNotice('暂时无法核对登录状态，可继续等待或取消。')
        } finally {
          if (active && !op.signal.aborted) timer = setTimeout(poll, 1500)
        }
      }
      timer = setTimeout(poll, 1500)
      return () => { active = false; clearTimeout(timer) }
    }
    const read = auth.codexReadback
    if (state !== 'succeeded' || read?.connection !== 'connected' || read.account.type !== 'chatgpt' ||
        read.account.status !== 'signedIn' || read.account.failure || !read.readAt ||
        read.readAt * 1000 > Date.now() || Date.now() - read.readAt * 1000 > 60_000) {
      clear()
      setNotice(state === 'succeeded' ? '请手动重新连接并核对账号。' : codexLoginFailure(auth))
      return
    }
    // Native process exit can be delivered after the login receipt. Do not
    // take over a live, unknown or busy connection. Limit this wait.
    if (!disconnected) {
      const timer = setTimeout(() => {
        if (op.signal.aborted || consumed.current) return
        clear()
        setNotice('未能确认旧连接已退出，请核对活动状态。')
      }, 5000)
      return () => clearTimeout(timer)
    }
    consumed.current = true
    const generation = accountGeneration()
    const previous = peekCodexSnapshot()
    const valid = () => !op.signal.aborted && peekAgentAuth() === auth && accountGeneration() === generation
    setNotice('正在刷新模型与额度…')
    void (async () => {
      try {
        if (await reconnectNow.current('codex', op.signal) !== 'connected' || !valid()) throw Error()
        const started = Math.floor(Date.now() / 1000)
        const next = parseCodexSnapshot(await provider.codex.account())
        if (!valid() || previous !== peekCodexSnapshot() || next?.connection !== 'connected' ||
            !next.catalogEpoch || !next.readAt || next.readAt < started || next.readAt * 1000 > Date.now()) throw Error()
        commitCodexSnapshot(next)
        setNotice('')
      } catch {
        if (!op.signal.aborted) setNotice('未能完成刷新，请核对连接与账号。')
      } finally {
        if (!op.signal.aborted) {
          owner.current = null
          setTicket(null)
        }
      }
    })()
  }, [auth, state, ticket, enabled, disconnected])

  return { accept, clear, active: !!ticket, notice }
}

export type LoginRefresh = ReturnType<typeof useLoginRefresh>
