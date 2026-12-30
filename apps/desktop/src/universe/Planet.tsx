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
}

export type UniverseFlowNode = Node<UniversePlanetData, 'universePlanet'>

export function planetNodeData(
  planet: Planet,
  status: PlanetStatus,
  editable = true,
): UniversePlanetData {
  return {
    planet,
    status,
    agentLabel: AGENT_DISPLAY_NAMES[planet.agent],
    roleLabel: planet.role ? roleNames[planet.role] : null,
    editable,
  }
}

export function UniversePlanetNode({ data, selected }: NodeProps<UniverseFlowNode>) {
  const { planet, status, agentLabel, roleLabel, editable } = data
  return (
    <div
      className={'uni-planet is-' + status + (selected ? ' is-selected' : '')}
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
        {/* The handles sit inside the orb, so a route leaves the body itself
            and not the label below it. */}
{editable && (
          <>
            <Handle type="target" position={Position.Left} className="uni-handle" />
            <Handle type="source" position={Position.Right} className="uni-handle" />
          </>
        )}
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
    </div>
  )
}
