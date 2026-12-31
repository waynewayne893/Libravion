import { agents, roleNames, type Flow } from '../workflow/contract.ts'
import { createPlanet, createRoute, createSpace, nextId, type UniverseDocument } from './model.ts'
import { autoLayout } from './layout.ts'
import { relation } from './adapters/workflowProjection.ts'

// Persist references and geometry only. Human gates and unassigned jobs
// remain visible in the ledger, they do not impersonate a product.
export function workflowLayout(flow: Flow, counters: UniverseDocument['counters'], now: number) {
  const space = createSpace({ id: nextId(counters, 'space'), projectId: flow.projectId,
    name: '协作任务 #' + flow.id, now })
  space.workflow = { projectId: flow.projectId, flowId: flow.id }
  const specs = new Map(flow.definition.nodes.map(n => [n.id, n]))
  for (const node of specs.values()) {
    if (node.kind !== 'agent' || !node.agent || !agents.includes(node.agent)) continue
    const title = node.role ? roleNames[node.role] : '执行任务'
    space.planets.push(createPlanet({ id: nextId(counters, 'planet'), agent: node.agent,
      name: title + ' ' + (space.planets.length + 1), role: node.role, nodeId: node.id }))
  }
  for (const from of space.planets) {
    for (const to of space.planets) {
      const link = relation(specs, from.nodeId!, to.nodeId!)
      if (link) space.routes.push(createRoute({ id: nextId(counters, 'route'),
        sourcePlanetId: from.id, targetPlanetId: to.id,
        kind: link === 'direct' ? 'dependency' : 'gate',
        label: link === 'viaHuman' ? '人工交接' : undefined }))
    }
  }
  // Keep gates in the same directed rank as other verified dependencies.
  // Passing a view only to Dagre leaves the stored gate kind intact.
  const positions = new Map(autoLayout({ ...space, routes: space.routes.map(route => ({
    ...route, kind: 'dependency',
  })) }).map(p => [p.id, p]))
  for (const planet of space.planets) Object.assign(planet, positions.get(planet.id))
  return space
}
