import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronUp, Code2, Rocket, Settings, Sparkles, SquareTerminal, UserRound, Waves } from 'lucide-react'
import type { GoogleIdentityControls } from './googleIdentity'
import { GoogleAccount } from './GoogleAccount'
import { presentAgentStatus, type AgentCapabilityManifest } from './agentCapability'
import { peekAgentAuth, peekCodexSnapshot, subscribeAgentAuth, subscribeCodexSnapshot } from './agentAccountStore'
import { buildQuickStatuses, type QuickStatusInput } from './quickStatusModel'
import { formatStamp, isStale } from './agentAccountModel'
import { FloatingPanel } from './floatingLayer'
import type { PreviewSnapshot } from './nativePreviewModel'
import type { UnifiedSession } from './unifiedSession'
import type { PendingDecision } from './GlobalActivityDrawer'

export const AccountRuntimeContext = createContext<NonNullable<QuickStatusInput['accountHost']>>({ noProviderMode: null })

// Product shortcuts use locally bundled, neutral glyphs.
const primary = [
  { id: 'codex', Icon: SquareTerminal },
  { id: 'deepseek-harness', Icon: Waves },
  { id: 'antigravity', Icon: Rocket },
  { id: 'minimax-code', Icon: Sparkles },
  { id: 'cursor-agent', Icon: Code2 },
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
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || !(event.ctrlKey || event.metaKey) ||
          event.altKey || event.shiftKey || event.key !== ',') return
      event.preventDefault()
      setOpen(null)
      setAnchor(null)
      onSettings()
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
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
        <button type="button" id="agent-dock-profile" ref={profileButton}
          className="alpha2-dock-profile-trigger" aria-label="账户与设置" title="账户与设置"
          aria-expanded={open === 'profile'}
          aria-controls={open === 'profile' ? 'agent-dock-profile-panel' : undefined}
          onClick={() => {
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
              <strong>本地模式</strong>
              <small>无需登录即可使用</small>
            </div>
            <button type="button" className="alpha2-dock-profile-settings" aria-label="设置" aria-keyshortcuts="Control+,"
              onClick={() => { profileButton.current?.focus(); setOpen(null); onSettings() }}>
              <Settings size={17} aria-hidden="true" />
              <span>设置</span>
              <kbd aria-hidden="true">Ctrl+,</kbd>
            </button>
            <div className="alpha2-dock-profile-account">
              <GoogleAccount controls={googleIdentity} disabled={previewSnapshot?.noProviderMode === true} />
            </div>
          </div>
        )}
      </div>
      <div className="alpha2-agent-strip">
        {primary.map(({ id, Icon }) => {
          const agent = manifests.find(item => item.agentId === id)
          if (!agent) return null
          const state = presentAgentStatus(agent)
          const summary = quickStatuses[id]
          const detail = summary
            ? `${summary.connectionLabel}，${summary.accountLabel === '已登录' ? '上次核对' : ''}${summary.accountLabel}，${summary.quotaLabel}，${summary.tasks.label}`
            : state.label
          const description = `${agent.displayName} 状态：${detail}`
          return (
            <button key={id} type="button" id={'agent-dock-' + id}
              className={'alpha2-agent-chip' + (open === id ? ' is-open' : '')}
              title={description}
              aria-label={description}
              aria-expanded={open === id} aria-controls={open === id ? 'agent-dock-details' : undefined}
              onClick={event => {
                if (open === id) {
                  setOpen(null)
                  setAnchor(null)
                } else {
                  setOpen(id)
                  setAnchor(event?.currentTarget ?? null)
                }
              }}>
              <Icon size={19} aria-hidden="true" />
              <span className={'status-dot ' + (summary?.connectionTone ?? state.tone)} aria-hidden="true" />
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
              <current.Icon size={22} aria-hidden="true" />
              <div><strong>{manifest.displayName}</strong><small>{quick.connectionLabel}</small></div>
            </div>
            {quick.connectionReason && <p className="alpha2-agent-popover-reason">{quick.connectionReason}</p>}
            <div className="alpha2-agent-popover-grid">
              <div><small>连接</small><span>{quick.connectionLabel}</span></div>
              <div><small>账号{quick.accountLabel === '已登录' && '（上次核对）'}</small><span>{quick.accountLabel}</span></div>
              <div><small>额度</small><span>{quick.quotaLabel}</span></div>
              <div><small>任务</small><span>{quick.tasks.label}</span></div>
            </div>
            <p className="alpha2-agent-quick-detail">{quick.accountDetail}</p>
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
              <button type="button" className="control-link" onClick={() => {
                setOpen(null)
                setAnchor(null)
                onAgentSettings()
              }}>管理 Agent 与账户</button>
              <button type="button" className="control-link" onClick={() => {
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
