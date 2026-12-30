// The demonstration adapter.
//
// It provides deterministic states so the space can be explored without a
// host. Everything it reports is marked as demonstration data in the
// interface, and it never claims a real run, a quota or an account.

import type { PlanetStatus, RouteStatus, Space } from '../model.ts'
import { routeStatusFromPlanetStatus, type UniverseAdapter, type UniverseProjection } from './workflow.ts'

// The states a fixture may report. They are deliberately modest: the sample
// never claims a quota, an account or a real run.
const FIXTURE_STATES: PlanetStatus[] = ['unlinked', 'done', 'running', 'waiting']

export function fixtureProjection(space: Space): UniverseProjection {
  const planets: Record<string, PlanetStatus> = {}
  space.planets.forEach((planet, index) => {
    planets[planet.id] = planet.sessionId
      ? FIXTURE_STATES[index % FIXTURE_STATES.length]!
      : 'unlinked'
  })
  const routes: Record<string, RouteStatus> = {}
  space.routes.forEach((route) => {
    // A route follows the instance it delivers to, exactly as the live
    // adapter does, so the sample shows the same relation as the product.
    routes[route.id] = routeStatusFromPlanetStatus(planets[route.targetPlanetId])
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
