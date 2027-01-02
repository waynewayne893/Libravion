// The geometry of the spatial pods.
//
// A pod is a card of a fixed size. The routes leave it at the middle of an
// edge, a handover puts the next instance beside the one that hands the
// work over, and a constellation is drawn small from the relative place of
// its instances. Every helper here is pure, so the geometry can be pinned
// by a test instead of by a screenshot.

import type { RouteKind } from './model.ts'

// The card of an instance. The width is the one the stylesheet draws.
export const POD_WIDTH = 248
export const POD_HEIGHT = 112
// The room two cards keep between them.
export const POD_GAP = 32

// The accent colour of every agent. The rim of a card, the badge and the
// small map of a constellation all speak the same colour.
export const POD_ACCENTS: Record<string, string> = {
  codex: '#3B5BDB',
  antigravity: '#7460F5',
  'deepseek-harness': '#2DD4BF',
  'minimax-code': '#EAB308',
  'grok-build': '#94A3B8',
}

export function podAccent(agent: string): string {
  return POD_ACCENTS[agent] ?? POD_ACCENTS.codex!
}

/* The star of an agent ------------------------------------------------ */

// The core of an instance is a star. Five providers have a star of their
// own; every other agent is an uncatalogued star until it is named.
export type StarKind = 'codex' | 'antigravity' | 'deepseek' | 'minimax' | 'grok' | 'uncataloged'

export const STAR_CATALOG: Record<string, { kind: StarKind; prefix: string }> = {
  codex: { kind: 'codex', prefix: 'CDX' },
  antigravity: { kind: 'antigravity', prefix: 'AGY' },
  'deepseek-harness': { kind: 'deepseek', prefix: 'DSK' },
  'minimax-code': { kind: 'minimax', prefix: 'MMX' },
  'grok-build': { kind: 'grok', prefix: 'GRK' },
}

// The prefix of an agent that is not in the catalogue yet.
export const UNCATEGORIZED_PREFIX = 'UNC'

/** The star of an agent, or the uncatalogued one. */
export function starKind(agent: string | null | undefined): StarKind {
  return STAR_CATALOG[agent ?? '']?.kind ?? 'uncataloged'
}

/** The prefix of the catalogue an agent belongs to. */
export function starPrefix(agent: string | null | undefined): string {
  return STAR_CATALOG[agent ?? '']?.prefix ?? UNCATEGORIZED_PREFIX
}

/**
 * How close the board is read.
 *
 * Far away the space shows its stars and its states, in the middle it
 * shows the words of the instances, and close by it shows everything.
 */
export function zoomBand(zoom: number): 'far' | 'mid' | 'near' {
  if (!Number.isFinite(zoom)) return 'near'
  if (zoom < 0.6) return 'far'
  if (zoom < 1) return 'mid'
  return 'near'
}

/**
 * The number of an instance in the catalogue of its agent: the prefix of
 * the star and the number of the instance among the stars of that agent.
 */
export function starNumber(agent: string | null | undefined, ordinal: number): string {
  const count = Number.isFinite(ordinal) && ordinal > 0 ? Math.floor(ordinal) : 1
  return starPrefix(agent) + '\u00b7' + String(count).padStart(2, '0')
}

export type PodPoint = { key: string; x: number; y: number }
export type PodLink = { from: string; to: string; kind: RouteKind }

/**
 * The line of a relation in a small picture: solid, dashed or dotted. The
 * kind of the relation is the meaning of the line.
 */
export function linkDash(kind: RouteKind): string {
  if (kind === 'handoff' || kind === 'gate') return '6 4'
  if (kind === 'parallel' || kind === 'branch') return '2 4'
  return ''
}

/**
 * The places of a drawing, measured from its own origin.
 *
 * A constellation keeps the relative place of every instance. The drawing
 * is normalised so it can be shown in any box: the origin is the top left
 * of the drawing and the extent is the room the drawing takes.
 */
export function normalizeLayout(points: readonly PodPoint[]): {
  points: PodPoint[]
  width: number
  height: number
} {
  if (points.length === 0) return { points: [], width: 0, height: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of points) {
    if (point.x < minX) minX = point.x
    if (point.y < minY) minY = point.y
    if (point.x > maxX) maxX = point.x
    if (point.y > maxY) maxY = point.y
  }
  return {
    points: points.map((point) => ({ key: point.key, x: point.x - minX, y: point.y - minY })),
    width: maxX - minX,
    height: maxY - minY,
  }
}

/** The links of a drawing that join two instances that exist. */
export function normalizeLinks(
  links: readonly PodLink[],
  keys: readonly string[],
): PodLink[] {
  const known = new Set(keys)
  return links.filter((link) => known.has(link.from) && known.has(link.to))
}

/**
 * Where the next instance of a handover stands.
 *
 * The place beside the one that hands the work over is the first choice.
 * When that place is taken, the new instance steps down, so a space never
 * grows two instances on the same spot.
 */
export function handoffPlacement(
  planets: readonly { id: string; x: number; y: number }[],
  sourceId: string,
): { x: number; y: number } {
  const source = planets.find((planet) => planet.id === sourceId)
  if (!source) return { x: 0, y: 0 }
  const others = planets.filter((planet) => planet.id !== sourceId)
  const beside = { x: source.x + POD_WIDTH + POD_GAP, y: source.y }
  if (!collides(beside, others)) return beside
  for (let step = 1; step <= 8; step += 1) {
    const lower = { x: beside.x, y: source.y + step * (POD_HEIGHT + POD_GAP) }
    if (!collides(lower, others)) return lower
  }
  return { x: beside.x, y: source.y + 8 * (POD_HEIGHT + POD_GAP) }
}

// Two cards stand on the same spot when they are close in both directions.
// The measure is the whole card and the room two cards keep between them:
// a card that would only overlap another one is a collision too.
function collides(
  spot: { x: number; y: number },
  others: readonly { x: number; y: number }[],
): boolean {
  return others.some(
    (other) =>
      Math.abs(other.x - spot.x) < POD_WIDTH + POD_GAP &&
      Math.abs(other.y - spot.y) < POD_HEIGHT + POD_GAP,
  )
}

export type GhostProposal = {
  planets: readonly {
    key: string
    agent: string
    name: string
    role: string | null
    goal: string
    x: number
    y: number
  }[]
  routes: readonly { sourceKey: string; targetKey: string; kind: RouteKind }[]
}

export type GhostPod = {
  key: string
  agent: string
  name: string
  role: string | null
  // The goal of the instance, as the proposal states it.
  goal: string
  // Whether a human gate waits at this instance.
  gate: boolean
  // The place of the pod in the drawing, between 0 and 1.
  x: number
  y: number
}

export type GhostLink = { from: string; to: string; kind: RouteKind }

export type GhostDrawing = {
  pods: GhostPod[]
  links: GhostLink[]
  width: number
  height: number
}

/**
 * The drawing of a proposal, as it is previewed on the canvas.
 *
 * The proposal is a shape: it says where the instances would stand and how
 * they would be connected. The drawing keeps the relative place of every
 * instance and drops the relations to instances the proposal does not
 * have, so a preview never shows a line to nowhere.
 */
export function ghostDrawing(proposal: GhostProposal): GhostDrawing {
  const layout = normalizeLayout(
    proposal.planets.map((planet) => ({ key: planet.key, x: planet.x, y: planet.y })),
  )
  const places = new Map(layout.points.map((point) => [point.key, point]))
  const spanX = layout.width || 1
  const spanY = layout.height || 1
  // A human gate waits at the instance a gate line points at.
  const gates = new Set(
    proposal.routes.filter((route) => route.kind === 'gate').map((route) => route.targetKey),
  )
  return {
    pods: proposal.planets.map((planet) => {
      const place = places.get(planet.key)
      return {
        key: planet.key,
        agent: planet.agent,
        name: planet.name,
        role: planet.role,
        goal: planet.goal ?? '',
        gate: gates.has(planet.key),
        x: place ? place.x / spanX : 0,
        y: place ? place.y / spanY : 0,
      }
    }),
    links: normalizeLinks(
      proposal.routes.map((route) => ({
        from: route.sourceKey,
        to: route.targetKey,
        kind: route.kind,
      })),
      proposal.planets.map((planet) => planet.key),
    ),
    width: spanX,
    height: spanY,
  }
}
export type GhostStagePod = {
  key: string
  agent: string
  name: string
  role: string | null
  // The goal of the instance, as the proposal states it.
  goal: string
  // Whether a human gate waits at this instance.
  gate: boolean
  // The centre of the card on the stage.
  x: number
  y: number
  width: number
  height: number
}

export type GhostStage = {
  width: number
  height: number
  pods: GhostStagePod[]
  links: GhostLink[]
}

/**
 * The stage the ghost is drawn on.
 *
 * The margin is measured from the centre of a card, so a card that stands
 * at the very edge of the drawing still keeps its own room and is never
 * cut in half by the edge of the picture.
 */
export function ghostStage(
  drawing: GhostDrawing,
  options: {
    width?: number
    height?: number
    podWidth?: number
    podHeight?: number
    margin?: number
  } = {},
): GhostStage {
  const width = options.width ?? 560
  const height = options.height ?? 280
  const podWidth = options.podWidth ?? 118
  const podHeight = options.podHeight ?? 42
  const margin = options.margin ?? 18
  const padX = podWidth / 2 + margin
  const padY = podHeight / 2 + margin
  const innerWidth = Math.max(1, width - padX * 2)
  const innerHeight = Math.max(1, height - padY * 2)
  const places = new Map(drawing.pods.map((pod) => [pod.key, pod]))
  const at = (key: string) => {
    const pod = places.get(key)
    if (!pod) return null
    return { x: padX + pod.x * innerWidth, y: padY + pod.y * innerHeight }
  }
  return {
    width,
    height,
    pods: drawing.pods.map((pod) => {
      const place = at(pod.key)
      return {
        key: pod.key,
        agent: pod.agent,
        name: pod.name,
        role: pod.role,
        goal: pod.goal ?? '',
        gate: Boolean(pod.gate),
        x: place ? place.x : padX,
        y: place ? place.y : padY,
        width: podWidth,
        height: podHeight,
      }
    }),
    links: drawing.links,
  }
}