// Capability-driven Agent / model / thinking controls (LIBRAVION-UX-001 §4.2 #3).
//
// The controls that exist, and the options they offer, come from the
// `AgentCapabilityManifest` of the selected agent. When the selected model
// does not declare thinking support the thinking control is not rendered at all
// — it is never rendered as a disabled decoy.

import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Gauge, Lock } from 'lucide-react'
import { FloatingPanel } from './floatingLayer'
import {
  findModel,
  isAgentSelectable,
  presentAgentStatus,
  THINKING_LEVEL_LABELS,
  type AgentCapabilityManifest,
  type AgentId,
} from './agentCapability'

export function AgentBadge({
  manifest,
  size = 'sm',
}: {
  manifest: AgentCapabilityManifest
  size?: 'sm' | 'lg'
}) {
  const blocked = !isAgentSelectable(manifest)
  return (
    <span
      className={`agent-badge agent-badge-${size}${blocked ? ' is-blocked' : ''}`}
      data-agent={manifest.agentId}
      aria-hidden="true"
    >
      {manifest.badgeCode}
    </span>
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
  idPrefix,
  lockAgent = false,
}: AgentPickerProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const current = manifests.find(manifest => manifest.agentId === agentId)
  const model = findModel(current, modelId)
  const usable = manifests.filter(manifest => isAgentSelectable(manifest))
  const blocked = manifests.filter(manifest => !isAgentSelectable(manifest))

  useEffect(() => {
    if (!open) return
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
      if (root.current && typeof root.current.contains === 'function' && root.current.contains(node)) return true
      if (listbox && typeof listbox.contains === 'function' && listbox.contains(node)) return true
      return false
    }
    function onKeyDown(event: KeyboardEvent) {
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
  }, [open, listId])

  return (
    <div className="agent-picker" ref={root}>
      <div className="agent-picker-trigger">
        {lockAgent ? (
          <span className="control-chip is-static" id={`${idPrefix}-agent`}>
            {current && <AgentBadge manifest={current} />}
            <span>{current?.displayName ?? 'Agent'}</span>
          </span>
        ) : (
          <button
            type="button"
            id={`${idPrefix}-agent`}
            ref={triggerRef}
            className="control-chip"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            disabled={disabled}
            onClick={() => setOpen(value => !value)}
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
        >
            <p className="agent-picker-group">选择 Agent</p>
            {usable.map(manifest => (
              <button
                key={manifest.agentId}
                type="button"
                role="option"
                aria-selected={manifest.agentId === agentId}
                className={`agent-picker-item${manifest.agentId === agentId ? ' is-selected' : ''}`}
                onClick={() => {
                  onAgentChange(manifest.agentId)
                  setOpen(false)
                  triggerRef.current?.focus()
                }}
              >
                <AgentBadge manifest={manifest} size="lg" />
                <span className="agent-picker-item-text">
                  <strong>{manifest.displayName}</strong>
                  <small>{presentAgentStatus(manifest).label}</small>
                </span>
                <span className={`status-dot ${presentAgentStatus(manifest).tone}`} aria-hidden="true" />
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
                    <button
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
            disabled={disabled}
            onChange={event => onModelChange(event.target.value)}
          >
            {!model && <option value="">请选择模型</option>}
            {current.models.map(item => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {model && model.supportsThinkingEffort && model.effortOptions.length > 0 && (
        <div
          className="control-thinking"
          role="group"
          aria-label="思考强度"
          title="思考强度（由当前模型能力动态提供）"
        >
          <Gauge size={13} />
          {model.effortOptions.map(option => (
            <button
              key={option.value}
              type="button"
              className={`control-thinking-option${option.value === thinking ? ' is-selected' : ''}`}
              aria-pressed={option.value === thinking}
              disabled={disabled}
              onClick={() => onThinkingChange(option.value)}
            >
              {option.level && model.effortOptions.filter(item => item.level === option.level).length > 1
                ? THINKING_LEVEL_LABELS[option.level] + ' · ' + option.value
                : option.level ? THINKING_LEVEL_LABELS[option.level] : option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
