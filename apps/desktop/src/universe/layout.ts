// Optional automatic layout of a space.
//
// Dagre arranges the dependency graph. The layout is an explicit action: it
// is never run on its own, so a manual arrangement is never overwritten by a
// later automatic pass.

import * as dagre from '@dagrejs/dagre'
import type { Space } from './model.ts'
import { POD_HEIGHT, POD_WIDTH } from './spatial.ts'

// The card of an instance. The width and the height are the ones the
// stylesheet draws, so the layout knows how much room a card takes and
// never lets two of them overlap.
export const PLANET_WIDTH = POD_WIDTH
export const PLANET_HEIGHT = POD_HEIGHT
// The single number for the callers that only need one measure.
export const PLANET_SIZE = PLANET_WIDTH

// The room two cards keep between them.
const RANK_GAP = 52
const NODE_GAP = 40

export type Placement = { id: string; x: number; y: number }

// A circle around the centre, used when there is no dependency to follow.
function ring(space: Space): Placement[] {
  const count = space.planets.length
  const radius = count <= 1 ? 0 : PLANET_WIDTH + count * 28
  return space.planets.map((planet, index) => {
    const angle = (index / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2
    return {
      id: planet.id,
      x: Math.round(Math.cos(angle) * radius - PLANET_WIDTH / 2),
      y: Math.round(Math.sin(angle) * radius - PLANET_HEIGHT / 2),
    }
  })
}

export function autoLayout(space: Space): Placement[] {
  if (space.planets.length === 0) return []
  const dependencies = space.routes.filter((route) => route.kind === 'dependency')
  if (dependencies.length === 0) return ring(space)
  const graph = new dagre.graphlib.Graph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({
    rankdir: 'LR',
    ranksep: PLANET_WIDTH + RANK_GAP,
    nodesep: PLANET_HEIGHT + NODE_GAP,
    marginx: 32,
    marginy: 32,
  })
  for (const planet of space.planets)
    graph.setNode(planet.id, { width: PLANET_WIDTH, height: PLANET_HEIGHT })
  const known = new Set(space.planets.map((planet) => planet.id))
  for (const route of dependencies) {
    if (known.has(route.sourcePlanetId) && known.has(route.targetPlanetId))
      graph.setEdge(route.sourcePlanetId, route.targetPlanetId)
  }
  try {
    dagre.layout(graph)
  } catch {
    // A cycle that slipped past validation falls back to the ring.
    return ring(space)
  }
  return space.planets.map((planet) => {
    const node = graph.node(planet.id)
    if (!node) return { id: planet.id, x: planet.x, y: planet.y }
    return {
      id: planet.id,
      x: Math.round(node.x - PLANET_WIDTH / 2),
      y: Math.round(node.y - PLANET_HEIGHT / 2),
    }
  })
}

// The bounds of the placed instances, used to frame the space.
export function spaceBounds(space: Space): { x: number; y: number; width: number; height: number } {
  if (space.planets.length === 0) return { x: 0, y: 0, width: 800, height: 600 }
  const left = Math.min(...space.planets.map((planet) => planet.x))
  const top = Math.min(...space.planets.map((planet) => planet.y))
  const right = Math.max(...space.planets.map((planet) => planet.x + PLANET_WIDTH))
  const bottom = Math.max(...space.planets.map((planet) => planet.y + PLANET_HEIGHT))
  return { x: left, y: top, width: right - left, height: bottom - top }
}
