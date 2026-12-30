import type { Definition } from './contract.ts'
import { layers } from './model.ts'

// An upper bound on parallel width, not actual capacity. A model name is
// never an account, a quota pool or a price. Count only declared dependencies.
export function estimate({ nodes, policy }: Definition) {
  const graph = layers(nodes)
  if (!graph) return null
  const workers = nodes.filter(n => n.kind === 'agent')
  const manual = nodes.filter(n => n.kind === 'human' || n.kind === 'approval')
  const unresolved = workers.filter(n => !n.agent)
  const perLayer = graph.map(g => g.filter(n => n.kind === 'agent').length)
  const width = Math.min(Math.max(...perLayer), policy.parallel)
  const passes = width ? perLayer.reduce((sum, count) => sum + Math.ceil(count / width), 0) : 0
  const distinct = new Set(workers.flatMap(n => n.agent ? [n.agent] : []))
  const separate = workers.some(n => n.role === 'auditor')
  const minimum = Math.max(distinct.size, separate ? 2 : workers.length ? 1 : 0)
  const extra = Math.max(0, policy.maxAgentTurns - workers.length)
  const retries = Math.min(extra, workers.length * policy.maxRetries)
  const handoffs = workers.reduce((count, n) => count + n.dependsOn.length, 0)
  const inputBytes = workers.reduce((count, n) =>
    count + new TextEncoder().encode([n.goal, n.acceptance, n.context, ...n.links].join('\n')).length, 0)
  return { minimum, width, passes, planned: workers.length, unassigned: unresolved.length,
    layers: graph.length, manual: manual.length, handoffs, inputBytes, retries, separate }
}
