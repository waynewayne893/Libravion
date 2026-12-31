// Where a relation leaves an instance and where it enters the next one.
//
// An instance is a spatial pod: a card with four anchors on the middle of
// its edges. The pair is chosen from the relative position of the two
// instances, so a relation takes the short way instead of circling back
// through a label.
//
// The helpers are pure: the canvas reads them, the tests pin them, and
// nothing is written into the space.

import type { Space } from './model.ts'
import { POD_HEIGHT, POD_WIDTH } from './spatial.ts'

export type Anchor = 'top' | 'left' | 'right' | 'bottom'

export type AnchorPoint = { x: number; y: number }

export const ANCHOR_IDS: readonly Anchor[] = ['top', 'left', 'right', 'bottom']

// The footprint of an instance on the canvas: the card itself. The routing
// compares the gaps between two instances, not their centres, so two cards
// that stand next to each other are read as standing next to each other.
export const INSTANCE_WIDTH = POD_WIDTH
export const INSTANCE_HEIGHT = POD_HEIGHT

/**
 * The anchor a relation leaves from and the anchor it enters through.
 *
 * A relation that is mostly vertical leaves through the bottom or the top
 * and enters through the opposite side, so it never crosses the card of an
 * instance. A relation that is mostly horizontal leaves through the side.
 */
export function routeAnchors(
  source: AnchorPoint,
  target: AnchorPoint,
): { source: Anchor; target: Anchor } {
  const dx = target.x - source.x
  const dy = target.y - source.y
  const vertical = Math.abs(dy) - INSTANCE_HEIGHT
  const horizontal = Math.abs(dx) - INSTANCE_WIDTH
  if (vertical > horizontal) {
    return dy >= 0
      ? { source: 'bottom', target: 'top' }
      : { source: 'top', target: 'bottom' }
  }
  return dx >= 0
    ? { source: 'right', target: 'left' }
    : { source: 'left', target: 'right' }
}

/**
 * The instances and the relations that belong to what is selected.
 *
 * Selecting an instance keeps its direct neighbours and the relations
 * between them lit; everything else steps back. The set is a view
 * calculation: it never reaches the space or the local store.
 */
export function relatedIds(
  space: Space,
  selectedPlanetId: string | null,
  selectedRouteId: string | null,
): Set<string> {
  const keep = new Set<string>()
  if (selectedPlanetId) {
    const planet = space.planets.find(item => item.id === selectedPlanetId)
    if (!planet) return keep
    keep.add(planet.id)
    for (const route of space.routes) {
      if (route.sourcePlanetId === planet.id) {
        keep.add(route.targetPlanetId)
        keep.add(route.id)
      }
      if (route.targetPlanetId === planet.id) {
        keep.add(route.sourcePlanetId)
        keep.add(route.id)
      }
    }
  }
  if (selectedRouteId) {
    const route = space.routes.find(item => item.id === selectedRouteId)
    if (route) {
      keep.add(route.sourcePlanetId)
      keep.add(route.targetPlanetId)
      keep.add(route.id)
    }
  }
  return keep
}

/** Whether a selection exists at all. Nothing is dimmed without one. */
export function hasSelection(
  selectedPlanetId: string | null,
  selectedRouteId: string | null,
): boolean {
  return Boolean(selectedPlanetId || selectedRouteId)
}
