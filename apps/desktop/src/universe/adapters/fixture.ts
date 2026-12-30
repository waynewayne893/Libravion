// The demonstration adapter.
//
// It provides deterministic states so the space can be explored without a
// host. Everything it reports is marked as demonstration data in the
// interface, and it never claims a real run, a quota or an account.

import type { PlanetStatus, RouteStatus, Space } from '../model.ts'
import type { UniverseAdapter, UniverseProjection } from './workflow.ts'

// The states a fixture may report. They are deliberately modest: nothing runs.
const FIXTURE_STATES: PlanetStatus[] = ['unlinked', 'waiting', 'running', 'done']

export function fixtureProjection(space: Space): UniverseProjection {
  const planets: Record<string, PlanetStatus> = {}
  space.planets.forEach((planet, index) => {
    planets[planet.id] = planet.sessionId
      ? FIXTURE_STATES[index % FIXTURE_STATES.length]!
      : 'unlinked'
  })
  const routes: Record<string, RouteStatus> = {}
  space.routes.forEach((route, index) => {
    routes[route.id] = index % 3 === 0 ? 'active' : 'planned'
  })
  return {
    mode: 'fixture',
    planets,
    routes,
    note: '演示数据：状态来自本地样例，不代表真实运行。',
  }
}

export function createFixtureAdapter(): UniverseAdapter {
  return {
    async project(space) {
      return fixtureProjection(space)
    },
  }
}
