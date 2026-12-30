// One relation between two instances.
//
// The route is a curve with a direction and a type. A dependency carries the
// execution meaning of the workflow contract, the other kinds describe a
// planned or observed relation only.

import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react'
import type { RouteStatus, UniverseRoute } from './model.ts'

export type UniverseEdgeData = {
  route: UniverseRoute
  status: RouteStatus
  label: string
}

export type UniverseFlowEdge = Edge<UniverseEdgeData>

export function routeEdgeData(route: UniverseRoute, status: RouteStatus, label: string): UniverseEdgeData {
  return { route, status, label }
}

export function UniverseRouteEdge(props: EdgeProps<UniverseFlowEdge>) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    sourcePosition: props.sourcePosition,
    targetX: props.targetX,
    targetY: props.targetY,
    targetPosition: props.targetPosition,
    curvature: 0.28,
  })
  const kind = props.data?.route.kind ?? 'reference'
  const status = props.data?.status ?? 'planned'
  const label = props.data?.label ?? ''
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        markerEnd={'url(#uni-arrow-' + kind + ')'}
        className={'uni-route is-' + kind + ' is-' + status + (props.selected ? ' is-selected' : '')}
        interactionWidth={22}
      />
      {label && (
        <EdgeLabelRenderer>
          <span
            className={'uni-route-label is-' + kind}
            style={{ transform: 'translate(-50%, -50%) translate(' + labelX + 'px,' + labelY + 'px)' }}
          >
            {label}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
