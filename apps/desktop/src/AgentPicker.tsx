// Capability-driven Agent / model / thinking controls (LIBRAVION-UX-001 §4.2 #3).
//
// The controls that exist, and the options they offer, come from the
// `AgentCapabilityManifest` of the selected agent. When the selected model
// does not declare thinking support the thinking control is not rendered at all
// — it is never rendered as a disabled decoy.

import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Gauge, Lock } from 'lucide-react'
import {
  findModel,
  isAgentSelectable,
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
  const listId = useId()
  const current = manifests.find(manifest => manifest.agentId === agentId)
  const model = findModel(current, modelId)
  const usable = manifests.filter(manifest => isAgentSelectable(manifest))
  const blocked = manifests.filter(manifest => !isAgentSelectable(manifest))

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: MouseEvent) {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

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
            className="control-chip"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={listId}
            disabled={disabled}
            onClick={() => setOpen(value => !value)}
          >
            {current && <AgentBadge manifest={current} />}
            <span>{current?.displayName ?? '选择 Agent'}</span>
            <ChevronDown size={13} />
          </button>
        )}

        {open && (
          <div className="agent-picker-pop" role="listbox" id={listId} aria-label="选择 Agent">
            <p className="agent-picker-group">可用</p>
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
                }}
              >
                <AgentBadge manifest={manifest} size="lg" />
                <span className="agent-picker-item-text">
                  <strong>{manifest.displayName}</strong>
                  <small>
                    {manifest.models.length
                      ? `${manifest.models.length} 个模型 · 本地对话`
                      : '本地对话'}
                  </small>
                </span>
                <span className="status-dot is-ready" aria-hidden="true" />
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
                      <small>安全隔离门禁阻断</small>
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
          </div>
        )}
      </div>

      {current && current.models.length > 0 && (
        <label className="control-select">
          <span className="sr-only">模型</span>
          <select
            id={`${idPrefix}-model`}
            aria-label="模型"
            value={modelId}
            disabled={disabled || !model}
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
