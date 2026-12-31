// One instance on the canvas.
//
// The instance is a lit body: the identity of its agent sits in the middle,
// the projected state colours the ring around it and the name stays readable
// under it. It never claims a state of its own: the state comes from the
// host projection.

import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { AgentLogo } from '../AgentLogo'
import { AGENT_DISPLAY_NAMES } from '../agentCapability'
import { roleNames } from '../workflow/contract.ts'
import { planetStatusLabels, type Planet, type PlanetStatus } from './model.ts'

export type UniversePlanetData = {
  planet: Planet
  status: PlanetStatus
  agentLabel: string
  roleLabel: string | null
  // The run view shows the same instance without the handles that draw a
  // new relation.
  editable: boolean
  // The instance is not part of the selection and steps back.
  dimmed: boolean
}

export type UniverseFlowNode = Node<UniversePlanetData, 'universePlanet'>

export function planetNodeData(
  planet: Planet,
  status: PlanetStatus,
  editable = true,
  dimmed = false,
): UniversePlanetData {
  return {
    planet,
    status,
    agentLabel: AGENT_DISPLAY_NAMES[planet.agent],
    roleLabel: planet.role ? roleNames[planet.role] : null,
    editable,
    dimmed,
  }
}

export function UniversePlanetNode({ data, selected }: NodeProps<UniverseFlowNode>) {
  const { planet, status, agentLabel, roleLabel, editable, dimmed } = data
  return (
    <div
      className={
        'uni-planet is-' + status +
        (selected ? ' is-selected' : '') +
        (dimmed ? ' is-dimmed' : '') +
        (editable ? '' : ' is-observe')
      }
      data-status={status}
      data-agent={planet.agent}
      data-planet={planet.id}
    >
      <span className="uni-planet-orb">
        {/* The light comes from the upper left: the highlight on the sphere,
            the terminator on the lower right and the shadow on the ground. */}
        <span className="uni-planet-shadow" aria-hidden="true" />
        <svg className="uni-planet-orbit" viewBox="0 0 128 128" aria-hidden="true" focusable="false">
          <g transform="rotate(-14 64 64)">
            <ellipse className="uni-planet-orbit-track" cx="64" cy="64" rx="58" ry="21" />
            <ellipse className="uni-planet-orbit-run" cx="64" cy="64" rx="58" ry="21" />
          </g>
        </svg>
        <span className="uni-planet-body">
          <span className="uni-planet-gloss" aria-hidden="true" />
          <span className="uni-planet-emblem">
            <AgentLogo id={planet.agent} />
          </span>
        </span>
        <span className="uni-planet-atmosphere" aria-hidden="true" />
        {/* Three anchors sit on the rim of the orb, so a relation leaves the
            body itself and not the name below it. All four stay mounted in
            the run view: only their appearance is hidden, so the ends of a
            relation do not jump when the view changes. */}
        <Handle
          type="source"
          position={Position.Top}
          id="top-source"
          className="uni-handle"
        />
        <Handle
          type="target"
          position={Position.Top}
          id="top-target"
          className="uni-handle uni-handle-target"
        />
        <Handle
          type="source"
          position={Position.Left}
          id="left-source"
          className="uni-handle"
        />
        <Handle
          type="target"
          position={Position.Left}
          id="left-target"
          className="uni-handle uni-handle-target"
        />
        <Handle
          type="source"
          position={Position.Right}
          id="right-source"
          className="uni-handle"
        />
        <Handle
          type="target"
          position={Position.Right}
          id="right-target"
          className="uni-handle uni-handle-target"
        />
      </span>
      <span className="uni-planet-label">
        <strong>{planet.name}</strong>
        <small>
          {agentLabel}
          {roleLabel ? ' · ' + roleLabel : ''}
        </small>
        <span className="uni-planet-status">{planetStatusLabels[status]}</span>
        <span className="uni-planet-goal">{planet.goal ?? ''}</span>
      </span>
      {/* The fourth anchor belongs to the outer container, so it sits under
          the name and the status instead of crossing them. */}
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom-source"
        className="uni-handle"
      />
      <Handle
        type="target"
        position={Position.Bottom}
        id="bottom-target"
        className="uni-handle uni-handle-target"
      />
    </div>
  )
}
