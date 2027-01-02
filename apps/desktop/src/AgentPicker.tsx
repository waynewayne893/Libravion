import { AgentLogo } from './AgentLogo'
import { QuotaButton } from './QuotaCenter'
// Capability-driven Agent / model / thinking controls (LIBRAVION-UX-001 §4.2 #3).
//
// The controls that exist, and the options they offer, come from the
// `AgentCapabilityManifest` of the selected agent. When the selected model
// does not declare thinking support the thinking control is not rendered at all
// — it is never rendered as a disabled decoy.

import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Lock } from 'lucide-react'
import { FloatingPanel } from './floatingLayer'
import {
  findModel,
  isAgentSelectable,
  presentAgentStatus,
  THINKING_LEVEL_LABELS,
  type AgentCapabilityManifest,
  type AgentId,
} from './agentCapability'

// The presentational half of the badge. It only needs the agent id, the badge
// code and whether the agent is blocked. A long conversation renders one badge
// per message, so it is kept apart from the capability manifest, which the
// shell rebuilds on every render.
export function AgentBadgeMark({
  agentId,
  blocked,
  size = 'sm',
}: {
  agentId: AgentId
  badgeCode: string
  blocked: boolean
  size?: 'sm' | 'lg'
}) {
  return (
    <span
      className={`agent-badge agent-badge-${size}${blocked ? ' is-blocked' : ''}`}
      data-agent={agentId}
      aria-hidden="true"
    >
      <AgentLogo id={agentId} />
    </span>
  )
}

export function AgentBadge({
  manifest,
  size = 'sm',
}: {
  manifest: AgentCapabilityManifest
  size?: 'sm' | 'lg'
}) {
  return (
    <AgentBadgeMark
      agentId={manifest.agentId}
      badgeCode={manifest.badgeCode}
      blocked={!isAgentSelectable(manifest)}
      size={size}
    />
  )
}

export type AgentPickerProps = {
  manifests: readonly AgentCapabilityManifest[]
  agentId: AgentId
  modelId: string
  thinking: string
  onAgentChange: (agentId: AgentId) => void
  onModelChange: (modelId: string) => void
  onThinkingChange: (value: string) => void
  disabled?: boolean
  unavailable?: (manifest: AgentCapabilityManifest) => string
  idPrefix: string
  /** A session is locked to one Agent; the Agent chip is then read-only. */
  lockAgent?: boolean
}

export function AgentPicker({
  manifests,
  agentId,
  modelId,
  thinking,
  onAgentChange,
  onModelChange,
  onThinkingChange,
  disabled = false,
  unavailable,
  idPrefix,
  lockAgent = false,
}: AgentPickerProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const current = manifests.find(manifest => manifest.agentId === agentId)
  const model = findModel(current, modelId)
  const efforts = model?.supportsThinkingEffort ? model.effortOptions : []
  const selectedEffort = efforts.find(option => option.value === thinking)
  const usable = manifests.filter(manifest => isAgentSelectable(manifest))
  const blocked = manifests.filter(manifest => !isAgentSelectable(manifest))

  useEffect(() => {
    if (!open) return
    if (disabled) {
      setOpen(false)
      return
    }
    function resolveListbox(): HTMLElement | null {
      if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
        const portal = document.getElementById(listId)
        if (portal) return portal
      }
      const container = root.current
      if (container && typeof container.querySelector === 'function') {
        return container.querySelector<HTMLElement>('[role="listbox"]')
      }
      return null
    }
    function isInsideWidget(node: Node | null, listbox: HTMLElement | null): boolean {
      if (!node) return false
      // Leave the adjacent model and thinking selects' native keys alone.
      if (triggerRef.current?.contains?.(node)) return true
      if (listbox && typeof listbox.contains === 'function' && listbox.contains(node)) return true
      return false
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (!['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const listbox = resolveListbox()
      const active = typeof document !== 'undefined' ? (document.activeElement as Node | null) : null
      const target = (event.target as Node | null) ?? null
      if (!isInsideWidget(active, listbox) && !isInsideWidget(target, listbox)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
        return
      }
      if (!listbox || typeof listbox.querySelectorAll !== 'function') return
      const options = [...listbox.querySelectorAll<HTMLButtonElement>('button[role="option"]:not([disabled])')]
      if (options.length === 0) return
      event.preventDefault()
      const activeIdx = options.indexOf(active as HTMLButtonElement)
      let nextIdx = 0
      if (event.key === 'Home') nextIdx = 0
      else if (event.key === 'End') nextIdx = options.length - 1
      else if (event.key === 'ArrowDown') nextIdx = activeIdx < 0 ? 0 : (activeIdx + 1) % options.length
      else nextIdx = activeIdx <= 0 ? options.length - 1 : activeIdx - 1
      options[nextIdx]?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, listId, disabled])

  return (
    <div className="agent-picker" ref={root}>
      <div
        className="agent-capability-capsule"
        role="group"
        aria-label="当前 Agent 独立原生配置"
        data-agent-id={agentId}
        data-locked={lockAgent ? 'true' : 'false'}
      >
        <div className="agent-picker-trigger">
          {lockAgent ? (
            <span className="control-chip is-static" id={`${idPrefix}-agent`}>
              {current && <AgentBadge manifest={current} />}
              <span>{current?.displayName ?? 'Agent'}</span>
            </span>
          ) : (
            <button tabIndex={0}
              type="button"
              id={`${idPrefix}-agent`}
              ref={triggerRef}
              className="control-chip"
              aria-label={current ? '选择 Agent，当前为 ' + current.displayName : '选择 Agent'}
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              disabled={disabled}
              onClick={event => {
                event?.currentTarget?.focus?.({ preventScroll: true })
                setOpen(value => !value)
              }}
            >
              {current && <AgentBadge manifest={current} />}
              <span>{current?.displayName ?? '选择 Agent'}</span>
              <ChevronDown size={13} />
            </button>
          )}

          <FloatingPanel
            anchor={triggerRef.current}
            open={open}
            onDismiss={() => setOpen(false)}
            className="agent-picker-pop"
            role="listbox"
            id={listId}
            ariaLabel="选择 Agent"
            initialFocusSelector='[aria-selected="true"]'
          >
              <p className="agent-picker-group">选择对话的 Agent</p>
              {usable.map(manifest => (
                <button tabIndex={0}
                  key={manifest.agentId}
                  type="button"
                  role="option"
                  disabled={disabled || !!unavailable?.(manifest)}
                  title={unavailable?.(manifest) || undefined}
                  aria-selected={manifest.agentId === agentId}
                  className={`agent-picker-item${manifest.agentId === agentId ? ' is-selected' : ''}`}
                  onClick={() => {
                    if (disabled || unavailable?.(manifest)) return
                    onAgentChange(manifest.agentId)
                    setOpen(false)
                    triggerRef.current?.focus()
                  }}
                >
                  <AgentBadge manifest={manifest} size="lg" />
                  <span className="agent-picker-item-text">
                    <strong>{manifest.displayName}</strong>
                    <small>{unavailable?.(manifest) || presentAgentStatus(manifest).label}</small>
                  </span>
                  {!unavailable?.(manifest) && <span className={`status-dot ${presentAgentStatus(manifest).tone}`} aria-hidden="true" />}
                </button>
              ))}

              {blocked.length > 0 && (
                <>
                  <p className="agent-picker-group">暂不可用</p>
                  {blocked.map(manifest => (
                    <div key={manifest.agentId} className="agent-picker-item is-locked">
                      <AgentBadge manifest={manifest} size="lg" />
                      <span className="agent-picker-item-text">
                        <strong>
                          {manifest.displayName} <Lock size={12} />
                        </strong>
                        <small>{presentAgentStatus(manifest).reason}</small>
                      </span>
                      <button tabIndex={0}
                        type="button"
                        className="control-link"
                        onClick={() => {
                          setOpen(false)
                          window.dispatchEvent(
                            new CustomEvent('libravion:open-agent-settings', { detail: manifest.agentId }),
                          )
                        }}
                      >
                        查看原因
                      </button>
                    </div>
                  ))}
                </>
              )}
          </FloatingPanel>
        </div>

        {current && current.models.length > 0 && (
          <label className="control-select">
            <span className="sr-only">模型</span>
            <select
              id={`${idPrefix}-model`}
              aria-label="模型"
              value={model ? modelId : ''}
              title={model?.label}
              disabled={disabled}
              onChange={event => {
                const selected = findModel(current, event.target.value)
                if (!disabled && selected) onModelChange(selected.id)
              }}
            >
              {!model && <option value="" disabled>请选择模型</option>}
              {current.models.map(item => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {efforts.length > 0 && (
          <label className="control-select">
            <span className="sr-only">思考强度</span>
            <select
              id={`${idPrefix}-thinking`}
              aria-label="思考强度"
              title="思考强度"
              value={selectedEffort?.value ?? ''}
              disabled={disabled}
              onChange={event => {
                const selected = efforts.find(option => option.value === event.target.value)
                if (!disabled && selected) onThinkingChange(selected.value)
              }}
            >
              {!selectedEffort && <option value="" disabled>请选择思考强度</option>}
              {efforts.map(option => (
                <option key={option.value} value={option.value}>
                  思考 · {option.level ? THINKING_LEVEL_LABELS[option.level] : option.label}
                  {option.level && efforts.some(item => item !== option && item.level === option.level)
                    ? ' (' + option.value + ')' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {current && <QuotaButton agentId={agentId} modelId={modelId} />}
    </div>
  )
}
