import type { PreviewCatalog } from '../nativePreviewModel'
import { githubKind } from './evidence.ts'
import { conversationText } from '../conversationText.ts'
import { productForDisplay } from '../productAgents.ts'
import { ACCOUNT_AGENT_FACTS } from '../agentAccountModel.ts'
import { outputNames } from './contract.ts'
import type { Agent, Definition, Destination, Flow, NodeKind, NodeRun, NodeSpec, NotePick, Policy, Ref } from './contract.ts'

export const routable = (agent: Agent): agent is Exclude<Agent, 'grok-build'> =>
  ['codex', 'deepseek-harness', 'antigravity', 'minimax-code'].includes(agent)

export const flashModel = '["deepseek-account","deepseek-flash"]'

// Match the native filter_minimax_subscription_catalog. An ambiguous
// selection cannot be validated by a matching display name.
export function minimaxSubscriptionModel(catalog: PreviewCatalog | null | undefined, model: string) {
  const entries = catalog?.models?.filter(m => m.value === model)
  return model.startsWith('minimax/') && entries?.length === 1 &&
    (entries[0]!.group === 'minimax' || entries[0]!.group === '')
}

function destinationText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit * 2 && !!value.trim() &&
    [...value].length <= limit && conversationText(value) === value
}

// Match the native Destination shape before offering a session. The host
// still checks the real runtime, catalog and permission for each preview.
export function validDestination(agent: Agent, target?: Destination | null): target is Destination {
  if (!target || !routable(agent) || !destinationText(target.runtimeId, 256) ||
      !destinationText(target.model, 512) || (target.effort !== null && !destinationText(target.effort, 128))) return false
  if (agent === 'codex') return target.catalogEpoch !== null && Number.isSafeInteger(target.catalogEpoch) &&
    target.catalogEpoch >= 0 && (target.effort === null || target.effort.trim() === target.effort)
  return target.catalogEpoch === null && (agent !== 'deepseek-harness' || target.model === flashModel) &&
    (agent !== 'minimax-code' || target.model.startsWith('minimax/'))
}

export function sameDestination(a: Destination, b: Destination) {
  return a.runtimeId === b.runtimeId && a.catalogEpoch === b.catalogEpoch && a.model === b.model && a.effort === b.effort
}

export const kinds: Record<NodeKind, string> = {
  human: '人工交付', approval: '人工审批', agent: 'Agent 任务', checkpoint: '本地快照',
}
export const agentName = (id: Agent | 'cursor' | 'cursor-agent' | null) =>
  id ? ACCOUNT_AGENT_FACTS.find(item => item.id === productForDisplay(id))?.displayName ?? id : '待指派'
export const executor = (node: NodeSpec) => node.kind === 'agent' ? agentName(node.agent) : kinds[node.kind]
export const reference = ({ id, revision }: Flow): Ref => ({ id, revision })

export const policyFields: Array<[Exclude<keyof Policy, 'delegation'>, string, number, number]> = [
  ['maxAgentTurns', 'Agent 总轮次', 0, 32],
  ['parallel', 'Agent 并发上限', 1, 4],
  ['maxRetries', '每个节点可重试', 0, 3],
  ['ttlMinutes', '运行时限（分钟）', 5, 10080],
  ['maxDepth', '依赖层数上限', 1, 16],
]
function upstreamIds(nodes: NodeSpec[], node: NodeSpec) {
  const ids = new Set(node.dependsOn)
  for (const id of ids) nodes.find(n => n.id === id)?.dependsOn.forEach(d => ids.add(d))
  return ids
}

// Only the Human doing a local check can look back at a handoff. Never
// supply a transitive file or excerpt to an Agent or include it in the DAG.
export function earlierSelections(flow: Flow, node: NodeSpec) {
  if (node.kind !== 'approval' && node.kind !== 'human') return []
  const ids = upstreamIds(flow.definition.nodes, node)
  const selected = new Map(flow.nodes.map(n => [n.id, n]))
  return flow.definition.nodes.flatMap(gate => {
    if (gate.kind !== 'human' || !ids.has(gate.id) || node.dependsOn.includes(gate.id)) return []
    const run = selected.get(gate.id)
    const item = run?.handoff
    if (!item || run.state !== 'done' || gate.dependsOn.length !== 1 || gate.dependsOn[0] !== item.sourceId) return []
    const source = selected.get(item.sourceId)
    if (source?.state !== 'done' || source.attempt !== item.sourceAttempt) return []
    return [{ id: gate.id, title: gate.title, selection: item }]
  })
}

// Include direct and indirect ancestors for the human checker. The agent
// input panel and the prompt builder never receive these local descriptors.
export function verificationFiles(flow: Flow, node: NodeSpec) {
  if (node.kind !== 'human' && node.kind !== 'approval') return []
  const ids = upstreamIds(flow.definition.nodes,node)
  const selected = new Map(flow.nodes.map(n => [n.id,n]))
  return flow.definition.nodes.flatMap(spec => {
    const run = selected.get(spec.id)
    if (spec.kind !== 'human' || !ids.has(spec.id) || run?.state !== 'done' || !run.localFiles?.length) return []
    return [{ id:spec.id, title:spec.title, attempt:run.attempt, files:run.localFiles }]
  })
}

// This projection describes what the host omits from the handoff. Never
// turn a transitive dependency into permission to share its content.
export function indirectInputs(nodes: NodeSpec[], node: NodeSpec) {
  if (node.kind !== 'agent') return []
  const ids = upstreamIds(nodes, node)
  return nodes.filter(n => n !== node && ids.has(n.id) && !node.dependsOn.includes(n.id))
}

// Walk through approval and checkpoint nodes too. A human step does not
// turn a contributor's results into an independent source.
function sources(nodes: NodeSpec[], node: NodeSpec, peer = false) {
  const ids = upstreamIds(nodes, node)
  if (peer && node.blindPeer) ids.add(node.blindPeer)
  return nodes.filter(n => ids.has(n.id) && n.kind === 'agent')
}

// Mirrors Flow::needs_new_session for the reviewer and both blind peers.
export function needsNewSession(nodes: readonly NodeSpec[], node: NodeSpec) {
  return node.role === 'auditor' || !!node.blindPeer || nodes.some(n => n.blindPeer === node.id)
}

// The native host owns availability. Missing or contradictory observations
// cannot add a recovery action to the panel or the read-only space.
export function canTakeOver(flow: Flow, spec: NodeSpec, run: NodeRun) {
  if (run.canTakeOver !== true || flow.suspended || flow.executionUnavailable || flow.requirementsUnavailable ||
      flow.unavailable || spec.id !== run.id || spec.kind !== 'agent' || !Number.isInteger(flow.definition.policy.maxRetries) ||
      (spec.role && spec.role !== 'executor') || spec.projectNotes?.length || spec.id.startsWith('delegated-') ||
      needsNewSession(flow.definition.nodes, spec) || run.attempt > flow.definition.policy.maxRetries ||
      run.result || flow.nodes.some(n => n.state === 'running' || n.state === 'unknown') ||
      !spec.dependsOn.every(id => flow.nodes.some(n => n.id === id && n.state === 'done'))) return false
  if (!flow.definition.nodes.some(n => n.kind === 'approval' &&
      upstreamIds(flow.definition.nodes,n).size + 1 === flow.definition.nodes.length)) return false
  if (run.state === 'waiting') return (flow.state === 'active' || flow.state === 'paused') &&
    !run.attempt && !run.requestId && !run.sessionId && !run.execution
  return flow.state === 'failed' && run.state === 'failed' && run.attempt > 0 && !!run.requestId &&
    !!run.sessionId && (!run.execution || run.execution.attemptOutcome === 'failed' ||
      run.execution.attemptOutcome === 'done' && run.decision?.kind === 'rejected')
}

export function sharedAgentInput(nodes: NodeSpec[], node: NodeSpec) {
  return !!(node.blindPeer || nodes.some(n => n.blindPeer === node.id)) && sources(nodes, node).length > 0
}

export function independentPeers(nodes: NodeSpec[], node: NodeSpec) {
  const peers = new Set<NodeSpec>()
  for (const reviewer of nodes.filter(n => n.role === 'auditor')) {
    const input = sources(nodes, reviewer, true)
    if (reviewer.id === node.id) input.forEach(n => peers.add(n))
    if (input.some(n => n.id === node.id)) peers.add(reviewer)
  }
  return peers
}

export function incompatible(nodes: NodeSpec[], node: NodeSpec): Agent[] {
  const excluded = new Set<Agent>()
  for (const n of independentPeers(nodes,node)) {
    if (n.agent) excluded.add(n.agent)
    if (n.fallback) excluded.add(n.fallback)
  }
  return [...excluded]
}

export function validNotes(items: NotePick[] | undefined) {
  if (items === undefined) return true
  return Array.isArray(items) && items.length <= 8 && items.every(n =>
    n && typeof n.id === 'string' && /^[a-f0-9]{32}$/.test(n.id) &&
    Number.isSafeInteger(n.version) && n.version > 0 &&
    typeof n.stamp === 'string' && /^[a-f0-9]{64}$/.test(n.stamp) &&
    (n.mode === 'extract' || n.mode === 'full') && Object.keys(n).length === 4) &&
    new Set(items.map(n => n.id)).size === items.length
}

function noteKey(n: NodeSpec) {
  return JSON.stringify(n.projectNotes?.map(p => [p.id,p.version,p.stamp,p.mode]) ?? [])
}

export function validOutputs(node: Pick<NodeSpec, 'outputs' | 'kind'>) {
  const items = node.outputs
  return items === undefined || Array.isArray(items) && items.length <= Object.keys(outputNames).length &&
    (!items.length || node.kind === 'agent' || node.kind === 'human') &&
    items.every(item => typeof item === 'string' && Object.hasOwn(outputNames, item)) && new Set(items).size === items.length
}

export const limits = { name: 80, goal: 2000, context: 4000, acceptance: 1000, result: 4000, nodes: 32, links: 8 }
export const lengthOf = (text: string) => Array.from(text).length
export const lines = (values: string[]) => values.map(line => line.trim()).filter(Boolean)
export const linkHint = '每行一条，最多 8 条。支持 GitHub Issue、PR、提交、Actions 运行或 Release 标签网址、40 位提交号、worktree:名称（1 到 64 位英数字、下划线或短横线）。'
export function linkProblem(raw: string[]): string {
  const refs = lines(raw)
  if (refs.length > limits.links) return '最多可添加 8 条引用。'
  if (new Set(refs).size !== refs.length) return '请去掉重复引用。'
  if (refs.some(ref => {
    if (/^0{40}$/.test(ref)) return true
    if (/^[a-f\d]{40}$/i.test(ref) || /^worktree:[\w-]{1,64}$/.test(ref)) return false
    return !githubKind(ref)
  })) {
    return '请检查引用格式。' + linkHint
  }
  return ''
}

// A layer describes prerequisites, never actual concurrency. Preserve input
// order for nodes with equal priority, and refuse dangling or cyclic graphs.
export function layers(nodes: NodeSpec[]): NodeSpec[][] | null {
  const pending = new Map(nodes.map(node => [node.id, node]))
  if (pending.size !== nodes.length) return null
  const done = new Set<string>()
  const result: NodeSpec[][] = []
  while (pending.size) {
    const ready = [...pending.values()].filter(node => node.dependsOn.every(id => done.has(id)))
    if (!ready.length) return null
    result.push(ready.sort((a, b) => b.priority - a.priority))
    for (const node of ready) {
      done.add(node.id)
      pending.delete(node.id)
    }
  }
  return result
}

export function newNode(nodes: NodeSpec[], after?: string): NodeSpec {
  let index = nodes.length + 1
  while (nodes.some(item => item.id === 'step' + index)) index++
  return {
    id: 'step' + index, title: '', kind: 'human', agent: null, dependsOn: after ? [after] : [],
    goal: '', context: '', acceptance: '', priority: 5, links: [],
  }
}

export function issue(def: Definition): string {
  if (!def.name.trim() || lengthOf(def.name) > limits.name) return '请填写工作流名称，最多 80 字。'
  if (!def.goal.trim() || lengthOf(def.goal) > limits.goal) return '请填写工作流目标，最多 2000 字。'
  if (!def.nodes.length || def.nodes.length > limits.nodes) return '工作流需要 1 到 32 个节点。'
  for (const [key, label, min, max] of policyFields) {
    const value = def.policy[key]
    if (!Number.isInteger(value) || value < min || value > max) return label + '应为 ' + min + ' 到 ' + max + ' 的整数。'
  }
  const grouped = layers(def.nodes)
  if (!grouped) return '请检查节点依赖，移除循环、重复编号或不存在的节点。'
  if (grouped.length > def.policy.maxDepth) return '依赖共 ' + grouped.length + ' 层，请调整层数上限或精简依赖。'
  for (const [index, node] of def.nodes.entries()) {
    const prefix = '节点 ' + (index + 1) + ' · '
    if (!node.title.trim() || lengthOf(node.title) > limits.name) return prefix + '请填写标题，最多 80 字。'
    if (!node.goal.trim() || lengthOf(node.goal) > limits.goal) return prefix + '请填写目标，最多 2000 字。'
    if (!validOutputs(node)) return prefix + '请检查交付物类型，避免重复。'
    if (lengthOf(node.context) > limits.context) return prefix + '上下文最多 4000 字。'
    if (!node.acceptance.trim() || lengthOf(node.acceptance) > limits.acceptance) return prefix + '请填写验收标准，最多 1000 字。'
    if (!Number.isInteger(node.priority) || node.priority < 0 || node.priority > 9) return prefix + '优先级应为 0 到 9 的整数。'
    if (node.kind !== 'agent' && (node.role || node.fallback || node.blindPeer)) return prefix + '请先清除 Agent 的角色设置。'
    if (!validNotes(node.projectNotes) || (node.kind !== 'agent' && node.projectNotes?.length))
      return prefix + '请为 Agent 重新选择至多 8 条不同的项目资料。'
    if (node.fallback && node.agent === node.fallback) return prefix + '备用 Agent 需与主选不同。'
    if ([node.agent, node.fallback].some(agent => agent != null && !routable(agent)))
      return prefix + '当前工作流不支持指定的主选或备用 Agent。'
    if (node.role === 'auditor') {
      if (node.blindPeer) {
        const peer = def.nodes.find(other => other.id === node.blindPeer)
        const readers = def.nodes.filter(n => n.dependsOn.includes(node.id) || n.dependsOn.includes(node.blindPeer!))
        if (!peer || peer.kind !== 'agent' || !validNotes(peer.projectNotes) || noteKey(node) !== noteKey(peer) || (peer.role && peer.role !== 'executor') ||
            !readers.length || readers.some(n => !n.dependsOn.includes(node.id) || !n.dependsOn.includes(peer.id)) ||
            JSON.stringify(node.outputs ?? []) !== JSON.stringify(peer.outputs ?? []) ||
            ['goal','acceptance','context','links','dependsOn'].some(k =>
              JSON.stringify(node[k as keyof NodeSpec]) !== JSON.stringify(peer[k as keyof NodeSpec])))
          return prefix + '请保持复算两侧的输入一致，后续节点需同时依赖两份结果。'
      }
      const participants = sources(def.nodes, node, true)
      if (!participants.length) return prefix + '复核者需要待核验的 Agent 任务。'
      const excluded = incompatible(def.nodes, node)
      if ((node.agent && excluded.includes(node.agent)) || (node.fallback && excluded.includes(node.fallback)))
        return prefix + '复核者不能使用上游或同伴的主选和备用 Agent，也不能将这些服务设为备用。'
    }
    const problem = linkProblem(node.links)
    if (problem) return prefix + problem
  }
  return ''
}
