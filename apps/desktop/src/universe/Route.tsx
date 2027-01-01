// One relation between two instances.
//
// The route is a curve with a direction and a type. A dependency carries the
// execution meaning of the workflow contract, the other kinds describe a
// planned or observed relation only. The shape of the line and of its arrow
// is the type, the colour is the observed state: a relation never looks like
// an execution.

import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react'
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
  // How close the board is read: the arc of a relation is cut further
  // when the cores are big.
  band: 'far' | 'mid' | 'near'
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
  band: 'far' | 'mid' | 'near' = 'mid',
): UniverseEdgeData {
  return { route, status, label, dimmed, runtime, band }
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
function ArrowHead({ kind, color }: { kind: RouteKind | 'reference'; color: string }) {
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

/* The orbit of a relation ---------------------------------------------- */

// The rim of a core stands this far from its middle, so the arc of a
// relation can leave the core itself.
export const CORE_REACH = 32

// How far the ends of an arc are cut, so a line never lies on a core.
export const ARC_CLIP = 26
export const ARC_CLIP_FAR = 47

/**
 * The middle of a core, read from the anchor it hangs on.
 *
 * The anchors sit on the rim of the core, so the middle is a fixed reach
 * away from them, on the side the anchor points at.
 */
export function coreCenter(
  x: number,
  y: number,
  position: string | undefined,
): { x: number; y: number } {
  switch (position) {
    case 'top':
      return { x, y: y + CORE_REACH }
    case 'bottom':
      return { x, y: y - CORE_REACH }
    case 'left':
      return { x: x + CORE_REACH, y }
    case 'right':
      return { x: x - CORE_REACH, y }
    default:
      return { x, y }
  }
}

export type OrbitArc = {
  // The curve itself.
  path: string
  // The head of the relation: where it stands and which way it points.
  headX: number
  headY: number
  headAngle: number
  // A point on the curve, to hang the name of the relation on.
  at: (t: number) => { x: number; y: number }
}

/**
 * The arc of a relation.
 *
 * It leaves the middle of the core of the source, curves always to the
 * same side (the board reads like a clock), and is cut at both ends so
 * the line never lies on a core. The head of the relation stands in the
 * middle of the curve and follows its direction.
 */
export function orbitArc(
  source: { x: number; y: number },
  target: { x: number; y: number },
  clip: number = ARC_CLIP,
): OrbitArc {
  const dx = target.x - source.x
  const dy = target.y - source.y
  const d = Math.hypot(dx, dy) || 1
  // The curve always bends the same way.
  const bend = Math.min(0.18 * d, 72)
  const mx = (source.x + target.x) / 2 + (dy / d) * bend
  const my = (source.y + target.y) / 2 - (dx / d) * bend
  // The ends are cut along the curve, so the line starts and ends just
  // outside the core.
  const sdx = mx - source.x
  const sdy = my - source.y
  const sd = Math.hypot(sdx, sdy) || 1
  const edx = target.x - mx
  const edy = target.y - my
  const ed = Math.hypot(edx, edy) || 1
  const sx = source.x + (sdx / sd) * clip
  const sy = source.y + (sdy / sd) * clip
  const ex = target.x - (edx / ed) * clip
  const ey = target.y - (edy / ed) * clip
  const at = (t: number) => ({
    x: (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * mx + t * t * ex,
    y: (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * my + t * t * ey,
  })
  const head = at(0.5)
  // The direction of the curve in the middle of it.
  const tx = 0.5 * (mx - sx) + 0.5 * (ex - mx)
  const ty = 0.5 * (my - sy) + 0.5 * (ey - my)
  return {
    path:
      'M ' + sx.toFixed(1) + ' ' + sy.toFixed(1) +
      ' Q ' + mx.toFixed(1) + ' ' + my.toFixed(1) +
      ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1),
    headX: head.x,
    headY: head.y,
    headAngle: (Math.atan2(ty, tx) * 180) / Math.PI,
    at,
  }
}

export function UniverseRouteEdge(props: EdgeProps<UniverseFlowEdge>) {
  // How close the board is read: the arc of a relation is cut further
  // when the cores are big.
  const band = props.data?.band ?? 'mid'
  const arc = orbitArc(
    coreCenter(props.sourceX, props.sourceY, props.sourcePosition),
    coreCenter(props.targetX, props.targetY, props.targetPosition),
    band === 'far' ? ARC_CLIP_FAR : ARC_CLIP,
  )
  const path = arc.path
  const labelPoint = arc.at(0.72)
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
          className={
            'uni-route is-' + kind + ' is-' + status +
            (runtime ? ' is-runtime' : ' is-layout') +
            (structural ? ' is-structural' : '') +
            (props.selected ? ' is-selected' : '') +
            (props.data?.dimmed ? ' is-dimmed' : '')
          }
          interactionWidth={22}
        />
        {/* The head of the relation stands in the middle of the arc and
            tells the kind of it apart, the way the arrow always did. */}
        <g
          className={'uni-route-head is-' + kind + ' is-' + markerStatus}
          transform={
            'translate(' + arc.headX.toFixed(1) + ',' + arc.headY.toFixed(1) + ') ' +
            'rotate(' + arc.headAngle.toFixed(1) + ') scale(0.7) translate(-4.5,-4.5)'
          }
        >
          <ArrowHead kind={kind} color={statusColors[markerStatus]} />
        </g>
      </g>
      {label && (
        <EdgeLabelRenderer>
          <span
            className={'uni-route-label is-' + kind}
            style={{ transform: 'translate(-50%, -50%) translate(' + labelPoint.x.toFixed(1) + 'px,' + labelPoint.y.toFixed(1) + 'px)' }}
          >
            {label}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
