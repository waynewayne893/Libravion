import { useState } from 'react'
import { Rocket, Settings, SquareTerminal, Waves } from 'lucide-react'
import { presentAgentStatus, type AgentCapabilityManifest } from './agentCapability'

// Product shortcuts use locally bundled, neutral glyphs. No external brand assets
// or requests are needed to render a status.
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
  const [open, setOpen] = useState<AgentCapabilityManifest['agentId'] | null>(null)
  const current = primary.find(item => item.id === open)
  const manifest = manifests.find(item => item.agentId === current?.id)
  const status = manifest && presentAgentStatus(manifest)

  return (
    <footer className="alpha2-agent-dock" aria-label="Agent 快捷栏"
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          document.getElementById('agent-dock-' + open)?.focus()
          setOpen(null)
        }
      }}>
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
      <button type="button" className="icon alpha2-dock-settings"
        aria-label="设置、安全与开发者诊断" title="设置、安全与开发者诊断"
        onClick={() => { setOpen(null); onSettings() }}>
        <Settings />
      </button>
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
