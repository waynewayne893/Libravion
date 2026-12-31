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
    nodes: Object.fromEntries(
      space.planets
        .filter((planet) => planet.nodeId)
        .map((planet) => [
          planet.id,
          {
            agent: planet.agent,
            id: planet.nodeId!,
            title: planet.name,
            kind: 'agent',
            state: planets[planet.id] === 'running' ? 'running' : 'done',
            detail: '演示数据：节点状态来自本地样例。',
            sessionId: planet.sessionId,
          },
        ]),
    ),
    // The details are a sample too: they show the shape of the panel without
    // claiming a quota, a tool list or a real run.
    details: Object.fromEntries(
      space.planets
        .filter((planet) => planet.nodeId)
        .map((planet) => [
          planet.id,
          {
            inputs: [
              { id: 'note-1', label: '笔记摘录 项目目标', kind: 'note' as const },
              { id: 'link-1', label: 'https://example.invalid/issue/1', kind: 'link' as const },
            ],
            outputs: [
              { id: 'result', label: '演示结果：这一步产出了一份小结。', kind: 'result' as const },
            ],
            events: [
              {
                id: 'event-2',
                at: 0,
                label: '演示事件：节点完成',
                state: 'done',
                agent: planet.agent,
              },
            ],
            allowed: ['accept'],
            tools: null,
            quota: null,
          },
        ]),
    ),
    controls: ['pause', 'resume', 'stop'],
    context: {
      entries: [
        {
          id: 'context-1',
          category: 'goal',
          label: '目标与背景',
          body: '把协作空间做成可观察、可恢复的 2.5D 视图。',
          updatedAt: null,
        },
        {
          id: 'context-2',
          category: 'decision',
          label: '已确认决策',
          body: '运行状态只做投影，绝不写入空间；空间只保存布局。',
          updatedAt: null,
        },
        {
          id: 'context-3',
          category: 'next',
          label: '下一步',
          body: '接通真实工作流的只读投影，再做跨空间模板。',
          updatedAt: null,
        },
      ],
      note: '演示数据：共享上下文来自本地样例。',
    },
  }
}

export function createFixtureAdapter(): UniverseAdapter {
  return {
    async project(space) {
      return fixtureProjection(space)
    },
    async flows() {
      // A sample list. The note of the space says where the data comes from.
      return [
        { id: 101, name: '演示工作流（样例）', state: 'active', revision: 3, unavailable: false },
      ]
    },
  }
}
