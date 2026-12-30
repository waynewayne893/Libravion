// One instance on the canvas.
//
// The instance is a sphere with the identity of its agent in the middle, a
// state ring and a readable label. It never claims a state of its own: the
// state comes from the host projection.

import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { AgentLogo } from '../AgentLogo'
import { AGENT_DISPLAY_NAMES } from '../agentCapability'
import { roleNames } from '../workflow/contract.ts'
import type { Planet, PlanetStatus } from './model.ts'

export type UniversePlanetData = {
  planet: Planet
  status: PlanetStatus
  agentLabel: string
  roleLabel: string | null
}

export type UniverseFlowNode = Node<UniversePlanetData, 'universePlanet'>

export function planetNodeData(planet: Planet, status: PlanetStatus): UniversePlanetData {
  return {
    planet,
    status,
    agentLabel: AGENT_DISPLAY_NAMES[planet.agent],
    roleLabel: planet.role ? roleNames[planet.role] : null,
  }
}

export function UniversePlanetNode({ data, selected }: NodeProps<UniverseFlowNode>) {
  const { planet, status, agentLabel, roleLabel } = data
  return (
    <div
      className={'uni-planet is-' + status + (selected ? ' is-selected' : '')}
      data-status={status}
      data-agent={planet.agent}
      data-planet={planet.id}
    >
      <span className="uni-planet-orb">
        <span className="uni-planet-ring" aria-hidden="true" />
        <span className="uni-planet-body">
          <AgentLogo id={planet.agent} />
        </span>
      </span>
      <span className="uni-planet-label">
        <strong>{planet.name}</strong>
        <small>
          {agentLabel}
          {roleLabel ? ' · ' + roleLabel : ''}
        </small>
      </span>
      <Handle type="target" position={Position.Left} className="uni-handle" />
      <Handle type="source" position={Position.Right} className="uni-handle" />
    </div>
  )
}
