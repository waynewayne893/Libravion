import { AgentLogo } from './AgentLogo'
import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore,
  type ReactNode,
} from 'react'
import { antigravityWindows } from './antigravityQuota'
import { provider } from './providers/driver'
import { Gauge, RefreshCw, SlidersHorizontal, X } from 'lucide-react'
import {
  accountGeneration, commitCodexSnapshot, peekAgentAuth, peekCodexSnapshot, subscribeAgentAuth, subscribeCodexSnapshot,
} from './agentAccountStore'
import {
  codexFailureDetail, codexOrdinaryQuota, codexSpendCapped, formatClock, mergeCodexSnapshot,
  parseCodexSnapshot, type CodexAccountSnapshot,
} from './agentAccountModel'
import {
  AUTO_REFRESH_MS, LIVE_MS, QUOTA_AGENTS, codexQuota, currentAccount, mayAutoRefresh, measured,
  previewQuota, quotaAgent, quotaSummary, quotaWindows, readBlock, sameAccount,
  type QuotaAgent, type QuotaHost, type QuotaView,
} from './quotaModel'
import { peekAgentFocus, subscribeAgentFocus } from './agentFocusStore'
import { QuotaDetails } from './QuotaDetails'
import { pageScrollProps, useScrollSurface } from './useOverflowFocus'
import './quota.css'

type Snapshot = CodexAccountSnapshot
type Props = QuotaHost & { children?: ReactNode; light?: boolean; refreshAgy?: (runtime: string) => Promise<unknown>; acpBusy?: boolean }
const QuotaContext = createContext<QuotaView | null>(null)
const otherViews = ['open-agent-settings', 'open-settings', 'open-search', 'open-diagnostics',
  'open-resources', 'open-updates', 'open-identity', 'new-session']

/** The picker and the conversation share this read-only shortcut. */
export function QuotaButton({ agentId, modelId }: { agentId: QuotaAgent; modelId?: string }) {
  const codex = useContext(QuotaContext)
  if (!codex) return null
  const name = quotaAgent(agentId)?.name
  const isCodex = agentId === 'codex'
  const text = isCodex ? quotaSummary(codex, modelId) : '额度'
  const readAt = codex.receipt?.readAt
  const hint = isCodex ? [codex.status, readAt ? formatClock(readAt * 1000) : null, codex.title, text]
    .filter(Boolean).join(' · ') : '查看额度来源与查询方式'
  return (
    <button tabIndex={0} type="button" className="control-chip quota-shortcut" aria-haspopup="dialog"
      data-attention={isCodex && (codex.allowed === false || ['failed', 'expired'].includes(codex.state))}
      title={name + ' · ' + hint} aria-label={'打开额度中心，' + name + '，' + hint}
      onClick={event => {
        event?.currentTarget?.focus?.({ preventScroll: true })
        window.dispatchEvent(new CustomEvent('libravion:open-quota', { detail: agentId }))
      }}>
      <Gauge size={14} aria-hidden="true" /><span>{text}</span>
    </button>
  )
}

// No timers read the provider on mount. Opt-in lasts for this visible detail
// view and this account revision. Closing or switching removes the timer.
function AutoRefresh({ readAt, refresh }: { readAt: number | null; refresh: () => void }) {
  const [enabled, setEnabled] = useState(false)
  const action = useRef(refresh)
  useLayoutEffect(() => { action.current = refresh })
  useEffect(() => {
    if (!enabled) return
    let active = true
    const timer = setInterval(() => {
      if (active && document.visibilityState === 'visible') action.current()
    }, AUTO_REFRESH_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [enabled, readAt])
  return (
    <label className="quota-auto">
      <input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />
      本次查看每 10 分钟刷新
    </label>
  )
}

/** Wake at the next actual reset, even if it falls between normal clock ticks. */
function useClock(snapshot: Snapshot | null, agy: Parameters<typeof antigravityWindows>[0]) {
  const [tick, advance] = useState(0)
  useEffect(() => {
    const now = Date.now()
    const boundaries = [
      (snapshot?.readAt ?? 0) * 1000 + LIVE_MS, (snapshot?.readAt ?? 0) * 1000 + 15 * 60_000 + 1,
      ...(snapshot?.quota.buckets ?? []).flatMap(quotaWindows).map(w => (w.resetsAt ?? 0) * 1000),
      (agy?.quota?.sampledAt ?? 0) * 1000 + LIVE_MS,
      ...(antigravityWindows(agy) ?? []).map(reading => reading.reset ?? 0),
    ]
    const delay = boundaries.reduce((ms, time) => time > now ? Math.min(ms, time - now) : ms, 30_000)
    const update = () => advance(value => value + 1)
    const timer = setTimeout(update, delay)
    document.addEventListener?.('visibilitychange', update)
    window.addEventListener('focus', update)
    return () => {
      clearTimeout(timer)
      document.removeEventListener?.('visibilitychange', update)
      window.removeEventListener('focus', update)
    }
  }, [tick, snapshot, agy])
  return Date.now()
}

export function QuotaCenter({ children, light, ...nativeHost }: Props) {
  const auth = useSyncExternalStore(subscribeAgentAuth, peekAgentAuth)
  const snapshot = useSyncExternalStore(subscribeCodexSnapshot, peekCodexSnapshot)
  const agy = nativeHost.previewSnapshot?.agents?.antigravity
  const nowMs = useClock(snapshot, agy)
  const [selected, setSelected] = useState<QuotaAgent | null>(null)
  // The chip that opened this centre names the agent. Without it the centre
  // falls back to Codex and answers about the wrong one.
  const focus = useSyncExternalStore(subscribeAgentFocus, peekAgentFocus)
  useEffect(() => {
    const agent = quotaAgent(focus?.agentId)
    if (agent) setSelected(agent.id)
  }, [focus?.nonce])
  const [lastGood, setLastGood] = useState<Snapshot | null>(null)
  const [live, setLive] = useState<Snapshot | null>(null)
  const [recovered, setRecovered] = useState<Snapshot | null>(null)
  const [failure, setFailure] = useState<{ snapshot: Snapshot | null; message: string } | null>(null)
  const [refusal, setRefusal] = useState<{ epoch: number; offline: boolean } | null>(null)
  const [reading, setReading] = useState(false)
  const [agyReading, setAgyReading] = useState(false)
  const [agyError, setAgyError] = useState('')
  const agyRequest = useRef<symbol | null>(null)
  const agyRuntime = agy?.runtime
  useLayoutEffect(() => {
    setAgyError('')
    setAgyReading(false)
    return () => { agyRequest.current = null }
  }, [agyRuntime, selected, nativeHost.noProviderMode, agy?.connected, agy?.blocked])
  async function refreshAgy() {
    if (agyRequest.current || nativeHost.acpBusy || !nativeHost.refreshAgy || !agyRuntime ||
        previewQuota('antigravity', nativeHost, auth, Date.now()).readBlock) return
    const token = Symbol()
    agyRequest.current = token
    setAgyReading(true)
    setAgyError('')
    try {
      if (!await nativeHost.refreshAgy(agyRuntime) && agyRequest.current === token) setAgyError('读取失败，请核对连接。')
    } catch {
      if (agyRequest.current === token) setAgyError('读取失败，请核对连接。')
    } finally {
      if (agyRequest.current === token) {
        agyRequest.current = null
        setAgyReading(false)
      }
    }
  }
  const inFlight = useRef(false)
  // An exited connection can be detected by the account RPC before its
  // runtime event reaches React. Revoke old figures and all refresh actions.
  const runtime = nativeHost.codexRuntime
  const refused = !!refusal && runtime?.epoch === refusal.epoch && !snapshot
  const host: QuotaHost = !refused ? nativeHost : refusal.offline
    ? { ...nativeHost, noProviderMode: true }
    : { ...nativeHost, codexRuntime: { ...runtime, connected: false } }
  const active = currentAccount(host, auth, snapshot, nowMs)
  const blocked = readBlock(host, auth)
  const error = failure && failure.snapshot === snapshot ? failure.message : ''
  const codex = codexQuota({ host, auth, snapshot, previous: lastGood, live, recovered, error, nowMs })

  // Do not carry successful figures across a disconnect, login or a clock
  // reversal. A failed quota read may retain a separately labelled last read
  // only on an identical, host-verified account and catalog.
  useLayoutEffect(() => {
    setLastGood(previous => active?.quota.failure?.kind === 'quotaChanged' ? null :
      measured(active) ? active : sameAccount(previous, active) ? previous : null)
    setLive(previous => previous === active ? previous : null)
    setRecovered(previous => previous === active ? previous : null)
    setFailure(previous => previous?.snapshot === snapshot && !blocked ? previous : null)
  }, [active, snapshot, blocked])

  useEffect(() => {
    const open = (event: Event) => setSelected(quotaAgent((event as CustomEvent<unknown>).detail)?.id ?? 'codex')
    const close = () => setSelected(null)
    window.addEventListener('libravion:open-quota', open)
    otherViews.forEach(name => window.addEventListener('libravion:' + name, close))
    return () => {
      window.removeEventListener('libravion:open-quota', open)
      otherViews.forEach(name => window.removeEventListener('libravion:' + name, close))
    }
  }, [])

  const epoch = host.codexRuntime?.epoch
  const scope = useRef<symbol | null>(null)
  useLayoutEffect(() => {
    if (selected === 'codex' && !blocked) scope.current = Symbol()
    return () => { scope.current = null }
  }, [selected, blocked, epoch, auth, snapshot])

  const handler = useRef<symbol | null>(null)
  const render = Symbol()
  useLayoutEffect(() => {
    handler.current = render
    return () => { handler.current = null }
  })

  async function refresh(automatic = false) {
    const request = scope.current
    if (!request || handler.current !== render || inFlight.current || document.visibilityState === 'hidden' ||
        peekAgentAuth() !== auth || peekCodexSnapshot() !== snapshot || readBlock(host, auth)) return
    const start = Date.now()
    if (automatic && !mayAutoRefresh(host, auth, snapshot, start)) return
    inFlight.current = true
    setReading(true)
    const accountAtStart = accountGeneration()
    const valid = () => request === scope.current && accountAtStart === accountGeneration() && snapshot === peekCodexSnapshot() && auth === peekAgentAuth()
    const fail = (message: string) => {
      if (valid()) setFailure({ snapshot, message })
    }
    try {
      const raw: unknown = await provider.codex.account()
      if (!valid()) return
      const next = parseCodexSnapshot(raw)
      if (!next) return fail('未收到完整的账户与额度数据，请重试。')
      if ((next.connection === 'noProvider' || next.connection === 'notConnected') && epoch) {
        setRefusal({ epoch, offline: next.connection === 'noProvider' })
        commitCodexSnapshot(null)
        return
      }
      if (next.connection !== 'connected') return fail(codexFailureDetail(next.account.failure))
      const now = Date.now()
      if (next.catalogEpoch !== epoch || !next.readAt || next.readAt * 1000 > now ||
          next.readAt < Math.floor(start / 1000) || mergeCodexSnapshot(snapshot, next) !== next) {
        return fail('连接或读取时间已改变，请重新核对。')
      }
      setFailure(null)
      setRefusal(null)
      setLive(measured(next) ? next : null)
      const wasLimited = lastGood && (lastGood.quota.ordinaryUsageAllowed === false || codexSpendCapped(lastGood.quota))
      setRecovered(wasLimited && sameAccount(lastGood, next) && codexOrdinaryQuota(next, now) ? next : null)
      commitCodexSnapshot(next)
    } catch {
      fail('暂时无法更新额度，请检查连接后重试。')
    } finally {
      inFlight.current = false
      if (handler.current) setReading(false)
    }
  }

  const agent = quotaAgent(selected)
  const sources = agent ? QUOTA_AGENTS.map(item => ({
    ...item,
    view: item.id === 'codex' ? codex : previewQuota(item.id, host, auth, nowMs),
  })) : []
  const view = sources.find(item => item.id === selected)?.view ?? codex
  const dialog = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const open = !!agent
  // The body of the dialog scrolls, and everything in it is a button, so the
  // keyboard can only reach it when the body itself takes the focus.
  const quotaScrolls = useScrollSurface(scroll, open)
  useLayoutEffect(() => {
    const node = dialog.current
    if (!open || !node) return
    node.showModal()
    node.querySelector?.<HTMLButtonElement>('[aria-pressed="true"]')?.focus?.({ preventScroll: true })
    return () => { if (node.open) node.close() }
  }, [open])
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0 }, [selected])

  return (
    <QuotaContext.Provider value={codex}>
      {children}
      {agent && (
        <dialog ref={dialog} className="quota-dialog" aria-labelledby="quota-center-title" aria-modal={true}
          style={{ colorScheme: light ? 'light' : 'dark' }}
          onCancel={event => { event.preventDefault(); setSelected(null) }}
          onClick={event => { if (event.target === event.currentTarget) setSelected(null) }}
          onKeyDown={event => {
            if (event.key === 'Escape' || event.metaKey || event.ctrlKey) event.stopPropagation()
          }}>
          <header className="quota-header">
            <Gauge size={19} aria-hidden="true" />
            <h2 id="quota-center-title">额度中心</h2>
            <button tabIndex={0} type="button" className="quota-action" aria-label="管理 Agent"
              onClick={() => window.dispatchEvent(new CustomEvent('libravion:open-agent-settings', { detail: selected }))}>
              <SlidersHorizontal size={14} aria-hidden="true" />管理 Agent
            </button>
            <button tabIndex={0} type="button" className="quota-close" aria-label="关闭额度中心" onClick={() => setSelected(null)}>
              <X size={17} aria-hidden="true" />
            </button>
          </header>
          <div className="quota-body" ref={scroll} role="region" {...pageScrollProps(quotaScrolls, '额度明细')}>
            <nav className="quota-agents" aria-label="选择额度来源">
              {sources.map((item, index) => (
                <button tabIndex={0} type="button" key={item.id} data-agent={item.id}
                  aria-pressed={item.id === selected} aria-controls="quota-details"
                  aria-label={item.name} aria-describedby={'quota-source-' + item.id}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229 ||
                        event.ctrlKey || event.metaKey || event.altKey) return
                    const total = sources.length
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? total - 1
                      : ['ArrowRight', 'ArrowDown'].includes(event.key) ? (index + 1) % total
                        : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? (index + total - 1) % total : null
                    if (next === null) return
                    event.preventDefault()
                    setSelected(sources[next]!.id)
                    const buttons = event.currentTarget.parentElement?.querySelectorAll('button')
                    buttons?.[next]?.focus()
                  }}
                  onClick={() => setSelected(item.id)}>
                  <span className="quota-badge" aria-hidden="true"><AgentLogo id={item.id} /></span>
                  <span className="quota-name">{item.name}
                    <small id={'quota-source-' + item.id}>
                      {item.view.allowed === false ? item.view.title :
                        item.view.receipt && item.view.allowed ? quotaSummary(item.view) : item.view.status}
                    </small>
                  </span>
                </button>
              ))}
            </nav>
            <section className="quota-detail" id="quota-details" aria-label={agent.name + ' 额度'}>
              <div className="quota-toolbar">
                <h3>{agent.name}</h3>
                <span className="quota-connection">{view.connection}</span>
                {selected === 'antigravity' && !view.readBlock && nativeHost.refreshAgy && (
                  <button tabIndex={0} type="button" className="quota-action quota-refresh" aria-label="刷新 Antigravity 额度"
                    disabled={agyReading || !!nativeHost.acpBusy} onClick={() => void refreshAgy()}>
                    <RefreshCw size={14} aria-hidden="true" />{agyReading ? '刷新中…' : '刷新额度'}
                  </button>
                )}
                {selected === 'codex' && (!blocked || host.codexBusy && view.receipt) && (
                  <button tabIndex={0} type="button" className="quota-action quota-refresh" aria-label="刷新 Codex 额度"
                    disabled={!!blocked || reading} title={blocked ?? '只读核对账户与额度'}
                    onClick={() => void refresh()}>
                    <RefreshCw size={14} aria-hidden="true" />{reading ? '刷新中…' : '刷新额度'}
                  </button>
                )}
              </div>
              {selected === 'antigravity' && agyError ? <p role="alert">{agyError}</p> :
                <QuotaDetails view={view} nowMs={nowMs}
                  reading={selected === 'codex' ? reading : selected === 'antigravity' && agyReading} />}
              {selected === 'antigravity' && agyRuntime && !view.readBlock && !agyError && nativeHost.refreshAgy &&
                <AutoRefresh key={'agy/' + agyRuntime} readAt={null} refresh={() => void refreshAgy()} />}
              {selected === 'codex' && !error && mayAutoRefresh(host, auth, active, nowMs) && (
                <AutoRefresh key={epoch + '/' + active?.accountRevision + '/' + active?.account.planType}
                  readAt={active?.readAt ?? null}
                  refresh={() => void refresh(true)} />
              )}
            </section>
          </div>
        </dialog>
      )}
    </QuotaContext.Provider>
  )
}
