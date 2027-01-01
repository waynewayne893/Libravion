// One relation between two instances.
//
// The route is a curve with a direction and a type. A dependency carries the
// execution meaning of the workflow contract, the other kinds describe a
// planned or observed relation only. The shape of the line and of its arrow
// is the type, the colour is the observed state: a relation never looks like
// an execution.

import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react'
import { ROUTE_KINDS, type RouteKind, type RouteStatus, type UniverseRoute } from './model.ts'
import { isStructuralRoute, LAYOUT_ROUTE_HINT } from './podView.ts'

export type UniverseEdgeData = {
  route: UniverseRoute
  status: RouteStatus
  label: string
  // The relation is not part of the selection and steps back.
  dimmed: boolean
  // Whether the line carries a real run: a dependency of the workflow both
  // of its ends belong to. A line that only shows where an instance stands
  // is a layout line, and it never shows the light of an active route.
  runtime: boolean
}

export type UniverseFlowEdge = Edge<UniverseEdgeData> & {
  // The pinned stub of React Flow does not name the handle a relation
  // leaves from, but the library does and the routing needs it.
  sourceHandle?: string | null | undefined
  targetHandle?: string | null | undefined
}

export function routeEdgeData(
  route: UniverseRoute,
  status: RouteStatus,
  label: string,
  dimmed = false,
  runtime = false,
): UniverseEdgeData {
  return { route, status, label, dimmed, runtime }
}

// The colour of a route follows the state the host reported.
const statusColors: Record<RouteStatus, string> = {
  planned: 'var(--lr-border-strong)',
  waiting: 'var(--lr-status-neutral-fg)',
  active: 'var(--lr-status-running-fg)',
  done: 'var(--lr-status-success-fg)',
  blocked: 'var(--lr-status-danger-fg)',
  unknown: 'var(--lr-status-unknown-fg)',
}

const kinds: RouteKind[] = [...ROUTE_KINDS]
const statuses: RouteStatus[] = ['planned', 'waiting', 'active', 'done', 'blocked', 'unknown']

// The arrow tells the types apart without relying on colour. Every kind has
// its own head: a filled triangle for a dependency, a double chevron for a
// delegation, a single chevron for a handover, a filled diamond for a
// delivered result, an open square for a parallel run, an open circle for a
// branch and a filled square for a gate that waits for a human.
function ArrowHead({ kind, color }: { kind: RouteKind; color: string }) {
  if (kind === 'handoff') {
    return (
      <path
        d="M 1 1 L 8 5 L 1 9"
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    )
  }
  if (kind === 'delegation') {
    return (
      <path
        d="M 0 1 L 3.4 5 L 0 9 M 4 1 L 7.4 5 L 4 9"
        fill="none"
        stroke={color}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    )
  }
  if (kind === 'delivery') return <path d="M 4.5 0.8 L 8.6 5 L 4.5 9.2 L 0.4 5 z" fill={color} />
  if (kind === 'parallel')
    return (
      <rect
        x="1.4"
        y="1.4"
        width="6.2"
        height="7.2"
        rx="1"
        fill="none"
        stroke={color}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    )
  if (kind === 'branch')
    return <circle cx="4.5" cy="5" r="2.7" fill="none" stroke={color} strokeWidth="1.6" />
  if (kind === 'gate') return <rect x="1.2" y="1.4" width="6.6" height="7.2" rx="1" fill={color} />
  return <path d="M 0 1 L 9 5 L 0 9 z" fill={color} />
}

// One marker per kind and state, so the head always matches its line.
export function UniverseRouteMarkers() {
  return (
    <svg className="uni-markers" aria-hidden="true" focusable="false">
      <defs>
        {kinds.map((kind) =>
          statuses.map((status) => (
            <marker
              key={kind + '-' + status}
              id={'uni-arrow-' + kind + '-' + status}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <ArrowHead kind={kind} color={statusColors[status]} />
            </marker>
          )),
        )}
      </defs>
    </svg>
  )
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
  // A layout line says only where an instance stands: it stays quiet, and
  // it says so when the pointer rests on it.
  const runtime = props.data?.runtime ?? false
  // A fork or a branch is a shape of the plan: it never carries a run.
  const structural = kind === 'reference' ? false : isStructuralRoute(kind)
  // The head of a layout line is the head of a planned relation: it never
  // wears the colour of a running one.
  const markerStatus = runtime ? status : 'planned'
  return (
    <>
      <g>
        {/* The line says what it is when the pointer rests on it: a layout
            line never pretends to carry a run. */}
        {!runtime && <title>{LAYOUT_ROUTE_HINT}</title>}
        <BaseEdge
          id={props.id}
          path={path}
          markerEnd={'url(#uni-arrow-' + kind + '-' + markerStatus + ')'}
          className={
            'uni-route is-' + kind + ' is-' + status +
            (runtime ? ' is-runtime' : ' is-layout') +
            (structural ? ' is-structural' : '') +
            (props.selected ? ' is-selected' : '') +
            (props.data?.dimmed ? ' is-dimmed' : '')
          }
          interactionWidth={22}
        />
      </g>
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
