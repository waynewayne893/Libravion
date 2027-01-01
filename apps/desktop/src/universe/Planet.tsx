// One instance on the canvas.
//
// The instance is a spatial pod: a card of frosted glass that floats over
// the space. The rim at its top carries the colour of the agent, the badge
// carries the mark, and the state comes from the host projection. The foot
// of the card carries the small facts of the instance, and a selected pod
// swaps them for the bar of its actions: the session and the handover.

import { useState } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { AgentLogo } from '../AgentLogo'
import { AGENT_DISPLAY_NAMES } from '../agentCapability'
import { roleNames } from '../workflow/contract.ts'
import { productAgentIds } from '../productAgents.ts'
import type { Planet, PlanetStatus } from './model.ts'
import { podStatusLabel, roleMark, type PodStatus } from './podView.ts'
import { usePodActions } from './podActions.tsx'
import { XRAY_SUGGESTION_NOTE, type XrayView } from './EnergyCard.tsx'

export type UniversePlanetData = {
  planet: Planet
  status: PlanetStatus
  model: string | undefined
  phase: string | undefined
  // Whether the host reported an execution for this run.
  executionObserved: boolean
  // The state of the workflow node behind this instance.
  nodeState: string | undefined
  agentLabel: string
  roleLabel: string | null
  // The one line that says what this instance is doing.
  summary: string
  // Whether a session is bound to this instance, as the host reports it.
  bound: boolean
  // The mark of a leading role, and whether the card leads.
  mark: string | null
  lead: boolean
  // The run view observes the space: the instances stay where they are and
  // no new relation can be drawn.
  editable: boolean
  // The instance is not part of the selection and steps back.
  dimmed: boolean
  // The space is a reading right now: the card offers no write.
  locked: boolean
  // The read-only perspective of the compute, while the x-ray is on.
  xray: XrayView | null
}

export type UniverseFlowNode = Node<UniversePlanetData, 'universePlanet'>

export function planetNodeData(
  planet: Planet,
  status: PlanetStatus,
  editable = true,
  dimmed = false,
  summary = '',
  bound = false,
  model?: string,
  phase?: string,
  executionObserved = true,
  nodeState?: string,
  locked = false,
  xray: XrayView | null = null,
): UniversePlanetData {
  const mark = roleMark(planet.role)
  return {
    planet,
    model,
    phase,
    executionObserved,
    nodeState,
    status,
    agentLabel: AGENT_DISPLAY_NAMES[planet.agent],
    roleLabel: planet.role ? roleNames[planet.role] : null,
    summary,
    bound,
    mark: mark ? mark.mark : null,
    lead: Boolean(mark && mark.lead),
    editable,
    dimmed,
    locked,
    xray,
  }
}

export function UniversePlanetNode({ data, selected }: NodeProps<UniverseFlowNode>) {
  const { planet, status, agentLabel, roleLabel, summary, bound, phase, executionObserved, nodeState, mark, lead, editable, dimmed, locked, xray } = data
  const actions = usePodActions()
  const [choosing, setChoosing] = useState(false)
  const session = actions ? actions.session(planet.id) : null
  // The handover belongs to the edit view: the run view never changes the
  // shape of a space.
  const review = locked ? undefined : actions?.review(planet.id)
  const canHandoff = Boolean(!locked && !review && editable && actions)
  const open = selected && (session || canHandoff || review)
  return (
    <div
      className={
        'uni-planet is-' + status +
        (selected ? ' is-selected' : '') +
        (dimmed ? ' is-dimmed' : '') +
        (editable ? '' : ' is-observe') +
        (lead ? ' is-lead' : '')
      }
      data-status={status}
      data-agent={planet.agent}
      data-planet={planet.id}
      data-phase={phase ?? undefined}
    >
      <span className="uni-pod-rim" aria-hidden="true" />
      {mark && (
        <span className="uni-pod-mark" title={roleLabel ?? undefined}>
          {mark}
        </span>
      )}
      <span className="uni-pod-head">
        <span className="uni-pod-badge">
          <AgentLogo id={planet.agent} />
        </span>
        <span className="uni-pod-titles">
          <strong className="uni-planet-label">{planet.name}</strong>
          <small className="uni-pod-sub">
            {agentLabel}
            {roleLabel ? ' · ' + roleLabel : ''}
          </small>
        </span>
        <span className="uni-pod-status" data-status={status} data-phase={phase ?? undefined}>
          <span className="uni-pod-dot" aria-hidden="true" />
          <span className="uni-pod-status-text">
            {podStatusLabel({ status: status as PodStatus, phase, executionObserved, nodeState })}
          </span>
        </span>
      </span>
      <span className="uni-pod-body">
        <span className="uni-pod-summary">{summary}</span>
      </span>
      {/* The perspective of the compute: it is read only, it says what the
          host reported, and it never changes the run. */}
      {xray && (
        <span className="uni-xray">
          <span className="uni-xray-line">
            <span className="uni-xray-key">模型能力</span>
            {xray.capability}
          </span>
          <span className="uni-xray-line">
            <span className="uni-xray-key">窗口状态</span>
            {xray.window}
          </span>
          <span className="uni-xray-line">
            <span className="uni-xray-key">接棒建议</span>
            {xray.suggestion}
            <span className="uni-xray-note">（{XRAY_SUGGESTION_NOTE}）</span>
          </span>
          <span className="uni-xray-line">
            <span className="uni-xray-key">轮次预算</span>
            {xray.budget}
          </span>
        </span>
      )}
      {/* The foot of the card: the small facts of the instance, or the bar
          of its actions when it is selected. */}
      <span className="uni-pod-foot">
        {open ? (
          <span className="uni-pod-actions nodrag">
            {session && (
              <button
                tabIndex={0}
                type="button"
                className="uni-pod-action nodrag"
                disabled={locked || !session.open}
                title={locked
                  ? '历史回放是只读的，回到实时后可继续操作'
                  : session.open ? undefined : '当前项目中没有可唯一匹配的会话。'}
                onClick={(event) => {
                  event.stopPropagation()
                  session.open && session.open()
                }}
              >
                进会话
              </button>
            )}
            {review && <button tabIndex={0} type="button" className="uni-pod-action nodrag"
              onClick={e => { e.stopPropagation(); review() }}>交接成果</button>}
            {canHandoff && (
              <button
                tabIndex={0}
                type="button"
                className="uni-pod-action nodrag"
                aria-expanded={choosing}
                onClick={(event) => {
                  event.stopPropagation()
                  setChoosing((value) => !value)
                }}
              >
                {actions?.live ? '规划下一棒' : '交接下一棒'}
              </button>
            )}
            {canHandoff && choosing && (
              <span className="uni-pod-agents nodrag" role="menu" aria-label="选择下一棒">
                {productAgentIds.map((agent) => (
                  <button
                    key={agent}
                    tabIndex={0}
                    type="button"
                    role="menuitem"
                    className="uni-pod-agent nodrag"
                    onClick={(event) => {
                      // The click belongs to the menu, not to the pod: the
                      // pod must not take the selection back while it
                      // hands over.
                      event.stopPropagation()
                      setChoosing(false)
                      actions && actions.handoff(planet.id, agent)
                    }}
                  >
                    <AgentLogo id={agent} />
                    {AGENT_DISPLAY_NAMES[agent]}
                  </button>
                ))}
              </span>
            )}
          </span>
        ) : (
          <>
            <span className="uni-pod-model">{actions?.live ? data.model ?? (planet.model ? '备注 ' + planet.model : '模型未核实') : planet.model || '默认模型'}</span>
            <span className="uni-pod-bound" data-bound={bound ? 'yes' : 'no'} title={bound ? undefined : '未绑定会话'}>
              <span className="uni-pod-bound-dot" aria-hidden="true" />
              {actions?.live ? (bound ? '已关联会话' : '未关联会话') : (bound ? '已连会话' : '未连会话')}
            </span>
          </>
        )}
      </span>
      {/* The four anchors sit on the middle of the four edges of the card,
          so a relation leaves the pod at its side. The source comes last,
          so it is the one the pointer finds. */}
      <Handle type="target" position={Position.Top} id="top-target" className="uni-handle uni-handle-target" />
      <Handle type="source" position={Position.Top} id="top-source" className="uni-handle" />
      <Handle type="target" position={Position.Right} id="right-target" className="uni-handle uni-handle-target" />
      <Handle type="source" position={Position.Right} id="right-source" className="uni-handle" />
      <Handle type="target" position={Position.Bottom} id="bottom-target" className="uni-handle uni-handle-target" />
      <Handle type="source" position={Position.Bottom} id="bottom-source" className="uni-handle" />
      <Handle type="target" position={Position.Left} id="left-target" className="uni-handle uni-handle-target" />
      <Handle type="source" position={Position.Left} id="left-source" className="uni-handle" />
    </div>
  )
}