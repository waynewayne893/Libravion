import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronUp, Settings, SquareTerminal, UserRound } from 'lucide-react'
import { AgentLogo } from './AgentLogo'
import { GoogleAccount } from './GoogleAccount'
import type { GoogleIdentityControls } from './googleIdentity'
import { nativeMac } from './appearance'
import { presentAgentStatus, type AgentCapabilityManifest } from './agentCapability'
import { peekAgentAuth, peekCodexSnapshot, subscribeAgentAuth, subscribeCodexSnapshot } from './agentAccountStore'
import { agentStatusDetail, buildQuickStatuses, type QuickStatusInput } from './quickStatusModel'
import { formatStamp, isStale, LOGIN_STATE_LABELS } from './agentAccountModel'
import { FloatingPanel } from './floatingLayer'
import { composerPlatform } from './composerShortcutModel'
import type { PreviewSnapshot } from './nativePreviewModel'
import type { UnifiedSession } from './unifiedSession'
import type { PendingDecision } from './GlobalActivityDrawer'

export const AccountRuntimeContext = createContext<NonNullable<QuickStatusInput['accountHost']>>({ noProviderMode: null })

// The chip carries one graphic per Agent. The name inside the chip is read
// by assistive technology only, so the graphic is the only visible
// identifier — it has to be the same mark the picker and the account centre
// use, not a different symbol for the same Agent.
const primary = [
  { id: 'codex' },
  { id: 'deepseek-harness' },
  { id: 'antigravity' },
  { id: 'minimax-code' },
  { id: 'grok-build' },
] as const

export function AgentBottomDock({
  manifests,
  onSettings,
  onAgentSettings,
  googleIdentity,
  previewSnapshot,
  sessions,
  pendingDecisions,
}: {
  manifests: readonly AgentCapabilityManifest[]
  onSettings: () => void
  onAgentSettings: () => void
  googleIdentity?: GoogleIdentityControls | undefined
  previewSnapshot?: PreviewSnapshot | null
  sessions?: readonly UnifiedSession[]
  pendingDecisions?: readonly PendingDecision[]
}) {
  const [open, setOpen] = useState<AgentCapabilityManifest['agentId'] | 'profile' | null>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const macShortcuts = composerPlatform(globalThis.navigator?.platform) === 'macos'
  const profileButton = useRef<HTMLButtonElement>(null)
  const profileGroup = useRef<HTMLDivElement>(null)
  const snapshot = useSyncExternalStore(subscribeCodexSnapshot, peekCodexSnapshot)
  const authSnapshot = useSyncExternalStore(subscribeAgentAuth, peekAgentAuth)
  const accountHost = useContext(AccountRuntimeContext)
  const [nowMs, setNowMs] = useState(Date.now)
  useEffect(() => {
    if (!snapshot && !authSnapshot) return
    setNowMs(Date.now())
    const timer = setInterval(() => setNowMs(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [snapshot, authSnapshot])
  const quickStatuses = useMemo(() => buildQuickStatuses({
    accountHost,
    manifests,
    snapshot,
    preview: previewSnapshot ?? null,
    auth: authSnapshot,
    sessions,
    pendingDecisions,
    nowMs,
  }), [manifests, snapshot, previewSnapshot, authSnapshot, sessions, pendingDecisions, accountHost, nowMs])
  const current = primary.find(item => item.id === open)
  const manifest = manifests.find(item => item.agentId === current?.id)
  const status = manifest && presentAgentStatus(manifest)
  const quick = current ? quickStatuses[current.id] : undefined

  useEffect(() => {
    const openSettings = () => {
      setOpen(null)
      setAnchor(null)
      onSettings()
    }
    const handleShortcut = (event: KeyboardEvent) => {
      if ((nativeMac() && !event.metaKey) || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat ||
          !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key !== ',') return
      event.preventDefault()
      openSettings()
    }
    const closeDock = () => {
      setOpen(null)
      setAnchor(null)
    }
    window.addEventListener('keydown', handleShortcut)
    const closeOn = ['libravion:open-agent-settings', 'libravion:open-search', 'libravion:open-quota',
      'libravion:open-identity', 'libravion:open-updates', 'libravion:open-resources', 'libravion:new-session']
    for (const event of closeOn) window.addEventListener(event, closeDock)
    window.addEventListener('libravion:open-settings', openSettings)
    return () => {
      window.removeEventListener('keydown', handleShortcut)
      for (const event of closeOn) window.removeEventListener(event, closeDock)
      window.removeEventListener('libravion:open-settings', openSettings)
    }
  }, [onSettings])

  useEffect(() => {
    if (open !== 'profile') return
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !profileGroup.current?.contains(event.target)) setOpen(null)
    }
    window.addEventListener('pointerdown', dismissOutside)
    return () => window.removeEventListener('pointerdown', dismissOutside)
  }, [open])

  return (
    <footer className="alpha2-agent-dock" aria-label="Agent 快捷栏"
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return
        event.stopPropagation()
        if (open === 'profile') profileButton.current?.focus()
        else document.getElementById('agent-dock-' + open)?.focus()
        setOpen(null)
        setAnchor(null)
      }}>
      <div ref={profileGroup} className="alpha2-dock-profile" onBlur={event => {
        // WebView2 can report a null destination during accessibility-driven focus.
        // Only dismiss on a confirmed outside target; pointer and Escape still work.
        if (open === 'profile' && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(null)
      }}>
        <button tabIndex={0} type="button" id="agent-dock-profile" ref={profileButton}
          className="alpha2-dock-profile-trigger" aria-label="账户与设置" title="账户与设置"
          aria-expanded={open === 'profile'}
          aria-controls={open === 'profile' ? 'agent-dock-profile-panel' : undefined}
          onClick={event => {
            // A pointer click need not focus a button in macOS WebKit.
            event?.currentTarget?.focus?.({ preventScroll: true })
            setAnchor(null)
            setOpen(previous => previous === 'profile' ? null : 'profile')
          }}>
          <UserRound className="alpha2-dock-profile-avatar" size={18} aria-hidden="true" />
          <span>账户与设置</span>
          <ChevronUp className="alpha2-dock-profile-chevron" size={14} aria-hidden="true" />
        </button>
        {open === 'profile' && (
          <div id="agent-dock-profile-panel" className="alpha2-agent-popover alpha2-dock-profile-panel"
            role="group" aria-label="Libravion 账户与设置">
            <div className="alpha2-dock-profile-summary">
              {googleIdentity?.view?.status !== 'signed_in' && <strong>本地模式</strong>}
              {googleIdentity?.view && googleIdentity.view.status !== 'not_configured'
                ? <GoogleAccount controls={googleIdentity} disabled={accountHost.noProviderMode === true} />
                : <small>无需登录即可使用</small>}
            </div>
            <button tabIndex={0} type="button" className="alpha2-dock-profile-settings" aria-label="设置" aria-keyshortcuts={macShortcuts ? 'Meta+,' : 'Control+,'}
              onClick={() => { profileButton.current?.focus(); setOpen(null); onSettings() }}>
              <Settings size={17} aria-hidden="true" />
              <span>设置</span>
              <kbd aria-hidden="true">{macShortcuts ? '⌘,' : 'Ctrl+,'}</kbd>
            </button>
            <button tabIndex={0} className="alpha2-dock-profile-settings" type="button" onClick={() => {
              setOpen(null)
              window.dispatchEvent(new Event('libravion:open-identity'))
            }}><UserRound size={17} aria-hidden="true"/><span>Libravion 主账户</span></button>
            <button tabIndex={0} className="alpha2-dock-profile-settings" type="button" onClick={() => {
              setOpen(null)
              onAgentSettings()
            }}><SquareTerminal size={17} aria-hidden="true"/><span>Agent 与账户</span></button>
          </div>
        )}
      </div>
      <div className="alpha2-agent-strip">
        {primary.map(({ id }) => {
          const agent = manifests.find(item => item.agentId === id)
          if (!agent) return null
          const state = presentAgentStatus(agent)
          const summary = quickStatuses[id]
          const detail = summary
            ? agentStatusDetail(summary)
            : state.label
          const description = `${agent.displayName} 状态：${detail}`
          return (
            <button tabIndex={0} key={id} type="button" id={'agent-dock-' + id}
              className={'alpha2-agent-chip' + (open === id ? ' is-open' : '')}
              title={description}
              aria-label={description}
              aria-expanded={open === id} aria-controls={open === id ? 'agent-dock-details' : undefined}
              onClick={event => {
                event?.currentTarget?.focus?.({ preventScroll: true })
                if (open === id) {
                  setOpen(null)
                  setAnchor(null)
                } else {
                  setOpen(id)
                  setAnchor(event?.currentTarget ?? null)
                }
              }}>
              <AgentLogo id={id} />
              <span className="dock-agent-label">{agent.displayName}</span>
              {(summary?.connectionTone ?? state.tone) === 'is-ready' &&
                <span className="status-dot is-ready" aria-hidden="true" />}
            </button>
          )
        })}
      </div>
      <FloatingPanel
        anchor={anchor}
        open={Boolean(manifest && status && current)}
        onDismiss={() => {
          setOpen(null)
          setAnchor(null)
        }}
        className="alpha2-agent-popover"
        role="group"
        ariaLabel={(manifest?.displayName ?? 'Agent') + ' 状态'}
        id="agent-dock-details"
      >
        {manifest && status && current && quick && (
          <>
            <div className="alpha2-agent-popover-head">
              <AgentLogo id={manifest.agentId} />
              <strong>{manifest.displayName}</strong>
            </div>
            {quick.connectionReason && <p className="alpha2-agent-popover-reason">{quick.connectionReason}</p>}
            <div className="alpha2-agent-popover-grid">
              <div><small>连接</small><span>{quick.connectionLabel}</span></div>
              <div><small>账号{quick.accountLabel === LOGIN_STATE_LABELS.signed_in && '（上次核对）'}</small><span>{quick.accountLabel}</span></div>
              <div><small>额度</small><span>{quick.quotaLabel}</span></div>
              <div><small>任务</small><span>{quick.tasks.label}</span></div>
            </div>
            {quick.accountDetail &&
              ![LOGIN_STATE_LABELS.unconfirmed, LOGIN_STATE_LABELS.not_integrated].includes(quick.accountLabel) &&
              <p className="alpha2-agent-quick-detail">{quick.accountDetail}</p>}
            {quick.readAt != null && (
              <p className="alpha2-agent-quick-detail">
                上次读取 · {formatStamp(quick.readAt * 1000)}
                {isStale(quick.readAt, Date.now()) && ' · 时间已过期或无法确认，请重新核对'}
              </p>
            )}
            {quick.quotaLines.length > 0 && (
              <ul className="alpha2-agent-quick-lines">
                {quick.quotaLines.map((line, index) => <li key={index}>{line}</li>)}
              </ul>
            )}
            <div className="alpha2-agent-popover-foot">
              <button tabIndex={0} type="button" className="control-link" onClick={() => {
                setOpen(null)
                setAnchor(null)
                onAgentSettings()
              }}>管理 Agent 与账户</button>
              <button tabIndex={0} type="button" className="control-link" onClick={() => {
                setOpen(null)
                window.dispatchEvent(new CustomEvent('libravion:open-quota', { detail: manifest.agentId }))
              }}>额度详情</button>
              <button tabIndex={0} type="button" className="control-link" onClick={() => {
                document.getElementById('agent-dock-' + manifest.agentId)?.focus()
                setOpen(null)
                setAnchor(null)
              }}>关闭</button>
            </div>
          </>
        )}
      </FloatingPanel>
    </footer>
  )
}
