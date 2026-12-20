import { useEffect, useRef, useState } from 'react'
import { ChevronUp, Rocket, Settings, SquareTerminal, UserRound, Waves } from 'lucide-react'
import { presentAgentStatus, type AgentCapabilityManifest } from './agentCapability'

// Product shortcuts use locally bundled, neutral glyphs.
const primary = [
  { id: 'codex', Icon: SquareTerminal },
  { id: 'deepseek-harness', Icon: Waves },
  { id: 'antigravity', Icon: Rocket },
] as const

export function AgentBottomDock({ manifests, onSettings, onAgentSettings }: {
  manifests: readonly AgentCapabilityManifest[]
  onSettings: () => void
  onAgentSettings: () => void
}) {
  const [open, setOpen] = useState<AgentCapabilityManifest['agentId'] | 'profile' | null>(null)
  const profileButton = useRef<HTMLButtonElement>(null)
  const profileGroup = useRef<HTMLDivElement>(null)
  const current = primary.find(item => item.id === open)
  const manifest = manifests.find(item => item.agentId === current?.id)
  const status = manifest && presentAgentStatus(manifest)

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || !event.ctrlKey ||
          event.altKey || event.shiftKey || event.metaKey || event.key !== ',') return
      event.preventDefault()
      setOpen(null)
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
          onClick={() => setOpen(previous => previous === 'profile' ? null : 'profile')}>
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
              <strong>Google 账号</strong>
              <small>Google 登录尚未配置</small>
            </div>
          </div>
        )}
      </div>
      <div className="alpha2-agent-strip">
        {primary.map(({ id, Icon }) => {
          const agent = manifests.find(item => item.agentId === id)
          if (!agent) return null
          const state = presentAgentStatus(agent)
          return (
            <button key={id} type="button" id={'agent-dock-' + id}
              className={'alpha2-agent-chip' + (open === id ? ' is-open' : '')}
              title={agent.displayName + ' · ' + state.label}
              aria-label={agent.displayName + ' 状态'}
              aria-expanded={open === id} aria-controls={open === id ? 'agent-dock-details' : undefined}
              onClick={() => setOpen(previous => previous === id ? null : id)}>
              <Icon size={19} aria-hidden="true" />
              <span className={'status-dot ' + state.tone} aria-hidden="true" />
            </button>
          )
        })}
      </div>
      {manifest && status && current && (
        <div id="agent-dock-details" className="alpha2-agent-popover" role="group"
          aria-label={manifest.displayName + ' 状态'}>
          <div className="alpha2-agent-popover-head">
            <current.Icon size={22} aria-hidden="true" />
            <div><strong>{manifest.displayName}</strong><small>{status.label}</small></div>
          </div>
          {status.reason ? <p className="alpha2-agent-popover-reason">{status.reason}</p> :
            <div className="alpha2-agent-popover-grid"><div><small>可用模型</small><span>{manifest.models.length}</span></div></div>}
          <div className="alpha2-agent-popover-foot">
            <button type="button" className="control-link" onClick={() => { setOpen(null); onAgentSettings() }}>管理 Agent 与账户</button>
            <button type="button" className="control-link" onClick={() => {
              document.getElementById('agent-dock-' + manifest.agentId)?.focus()
              setOpen(null)
            }}>关闭</button>
          </div>
        </div>
      )}
    </footer>
  )
}
