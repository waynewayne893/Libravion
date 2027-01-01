// The command center.
//
// It is a reading of the collaboration: the instances that need a human
// first, then the ones that run, then the ones that wait. It opens sessions
// through a callback and never approves, dispatches or stops anything.

import { useState } from 'react'
import { routeStatusLabels } from './model.ts'
import { EnergyCard } from './EnergyCard.tsx'
import {
  budgetPreviewHint,
  budgetSummary,
  budgetWarning,
  hasEnergyEvidence,
  podStatusLabel,
  readEnergyEvidence,
  type BudgetInfo,
  type PodStatus,
} from './podView.ts'
import { AGENT_DISPLAY_NAMES } from '../agentCapability.ts'
import { agents as products, type Agent } from '../workflow/contract.ts'
import {
  buildCommandCenterItems,
  commandCenterGroupLabels,
  groupCommandCenterItems,
  type CommandCenterItem,
} from './commandCenterItems.ts'
import { SharedContext } from './SharedContext.tsx'
import type { PlanetStatus, RouteStatus, Space } from './model.ts'
import type { SharedContextProjection } from './sharedContext.ts'
import type { WorkflowNodeProjection } from './adapters/workflowProjection.ts'

export type CommandCenterProps = {
  space: Space
  statuses: Record<string, PlanetStatus>
  // The workflow nodes the host reported, keyed by the instance.
  nodes: Record<string, WorkflowNodeProjection>
  // The state of every relation, as the host reported it.
  routeStatuses: Record<string, RouteStatus>
  context: SharedContextProjection | null
  sessionAction?: ((node: WorkflowNodeProjection) => (() => void) | undefined) | undefined
  onFocus?: ((planetId: string) => void) | undefined
  // The host decides whether a goal becomes a task. The command center only
  // states the goal and hands it over.
  onProposeGoal?: ((agent: Agent, goal: string, review?: boolean) => void) | undefined
}

function Item({
  item,
  node,
  sessionAction,
  onFocus,
}: {
  item: CommandCenterItem
  node: WorkflowNodeProjection | undefined
  sessionAction?: ((node: WorkflowNodeProjection) => (() => void) | undefined) | undefined
  onFocus?: ((planetId: string) => void) | undefined
}) {
  const session = node?.sessionId
  const open = node && session ? sessionAction?.(node) : undefined
  return (
    <li className="uni-cc-item" data-status={item.status}>
      <div className="uni-cc-item-head">
        <strong>{item.name}</strong>
        <span className="uni-cc-state">
          {podStatusLabel({
            status: item.status as PodStatus,
            phase: node?.execution?.phase,
            executionObserved: !!node?.execution,
            nodeState: node?.state,
          })}
        </span>
      </div>
      <small>
        {item.agentLabel}
        {item.roleLabel ? ' · ' + item.roleLabel : ''}
        {node ? ' · 节点 ' + node.title : item.nodeId ? ' · 节点 ' + item.nodeId : ''}
      </small>
      <div className="uni-cc-actions">
        {session ? (
          <>
            <code className="uni-cc-session">{session}</code>
            {sessionAction && (
              <button
                tabIndex={0}
                type="button"
                className="uni-button"
                disabled={!open} title={open ? undefined : '当前项目中没有可唯一匹配的会话。'} onClick={open}
              >
                打开会话
              </button>
            )}
          </>
        ) : (
          <span className="uni-cc-muted">未连接</span>
        )}
        {onFocus && (
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => onFocus(item.planetId)}
          >
            定位
          </button>
        )}
      </div>
    </li>
  )
}

export function CommandCenter({
  space,
  statuses,
  nodes,
  routeStatuses,
  context,
  sessionAction,
  onFocus,
  onProposeGoal,
}: CommandCenterProps) {
  const items = buildCommandCenterItems(space, statuses)
  // The relations that wait for a human are listed apart: they are a
  // decision, not an instance that runs.
  const gates = space.routes.filter((route) => route.kind === 'gate')
  // The agent the user talks to. It is one of the agents of the space.
  const agents: Agent[] = []
  for (const planet of space.planets) {
    if (!agents.includes(planet.agent)) agents.push(planet.agent)
  }
  if (onProposeGoal && !agents.length) agents.push(...products)
  const [review, setReview] = useState(false)
  const [mainAgent, setMainAgent] = useState<Agent>(agents[0] ?? 'codex')
  const [goal, setGoal] = useState('')
  // The goal was handed over. The panel says so for a moment, without a
  // banner under the bar.
  const [sent, setSent] = useState(false)
  // The energy evidence of the space, when the host reported any of it.
  const energyEntry = Object.entries(nodes).find(([, node]) =>
    hasEnergyEvidence(readEnergyEvidence(node)),
  )
  const energy = energyEntry ? readEnergyEvidence(energyEntry[1]) : null
  const energyAgent = energyEntry
    ? space.planets.find((planet) => planet.id === energyEntry[0])?.agent ?? null
    : null
  // The budget of the project, when the host reported one.
  const budgetEntry = Object.entries(nodes).find(([, node]) =>
    Boolean((node as { budget?: BudgetInfo | null }).budget),
  )
  const budget = budgetEntry
    ? ((budgetEntry[1] as { budget?: BudgetInfo | null }).budget ?? null)
    : null
  const budgetLine = budgetSummary(budget)
  const budgetNote = budgetWarning(budget)
  const groups = groupCommandCenterItems(items)
  const sections = [
    { key: 'attention' as const, list: groups.attention },
    { key: 'active' as const, list: groups.active },
    { key: 'waiting' as const, list: groups.waiting },
    { key: 'settled' as const, list: groups.settled },
    { key: 'idle' as const, list: groups.idle },
  ]
  const attention = groups.attention.length
  return (
    <aside className="universe-inspector uni-cc" aria-label="指挥中心">
      <header className="uni-cc-head">
        <p className="uni-cc-muted">
          {space.name} · {items.length} 个实例
          {attention > 0 ? ' · ' + attention + ' 个需要你处理' : ''}
        </p>
        {budgetLine && (
          <div className="uni-cc-budget">
            <span className="uni-cc-budget-line">{budgetLine}</span>
            {budgetNote && <p className="uni-cc-note">{budgetNote}</p>}
            {budgetPreviewHint(budget) && (
              <p className="uni-energy-hint">{budgetPreviewHint(budget)}</p>
            )}
          </div>
        )}
        {energy && (
          <EnergyCard
            agent={energyAgent}
            model={energy.model ?? null}
            capability={energy.capability ?? null}
            quota={energy.quota ?? null}
            budget={energy.budget ?? null}
            stats={energy.stats ?? null}
            suggestion={energy.suggestion ?? null}
            slots={energy.slots ?? null}
            candidates={energy.candidates ?? null}
            compact
          />
        )}
        {attention > 0 && (
          <p className="uni-cc-note">
            这里只指出需要你处理的地方。确认、批准与停止都由你和宿主决定。
          </p>
        )}
      </header>
      {sections.map((section) =>
        section.list.length === 0 ? null : (
          <section key={section.key} className="uni-cc-group">
            <h4>
              {commandCenterGroupLabels[section.key]}
              <small>{section.list.length}</small>
            </h4>
            <ul>
              {section.list.map((item) => (
                <Item
                  key={item.planetId}
                  item={item}
                  node={nodes[item.planetId]}
                  sessionAction={sessionAction}
                  onFocus={onFocus}
                />
              ))}
            </ul>
          </section>
        ),
      )}
      <section className="uni-cc-group">
        <h4>
          目标
          <small>交给宿主</small>
        </h4>
        {agents.length > 0 ? (
          <label className="uni-field">
            主要交互对象
            <select
              aria-label="主要交互对象"
              value={mainAgent}
              onChange={(event) => setMainAgent(event.target.value as Agent)}
            >
              {agents.map((agent) => (
                <option key={agent} value={agent}>
                  {AGENT_DISPLAY_NAMES[agent]}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="uni-cc-muted">这个空间还没有实例，先添加一个再说明目标。</p>
        )}
        <label className="uni-field">
          这次协作要达成什么
          <textarea
            rows={3}
            aria-label="目标"
            value={goal}
            placeholder="用一句话说明这次协作要达成什么"
            onChange={(event) => setGoal(event.target.value)}
          />
        </label>
        {onProposeGoal && <label className="uni-cc-muted">
          <input type="checkbox" checked={review} onChange={e => setReview(e.target.checked)} /> 双 Agent 交接与复核
        </label>}
        <div className="uni-cc-actions">
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-primary"
            disabled={!goal.trim() || !onProposeGoal || agents.length === 0}
            title={
              onProposeGoal ? undefined : '宿主没有提供提交目标的接口，这句话不会被发送。'
            }
            onClick={() => {
              if (!goal.trim()) return
              onProposeGoal?.(mainAgent, goal.trim(), review)
              setSent(true)
              window.setTimeout(() => setSent(false), 1800)
            }}
          >
            {onProposeGoal ? '审阅本地方案' : '提交给宿主'}
          </button>
        </div>
        {sent && (
          <span className="uni-confirm-done" role="status">
            正在打开方案，未派发
          </span>
        )}
        {!onProposeGoal && (
          <p className="uni-cc-muted">
            宿主没有提供提交目标的接口，这句话不会被发送，也不会派发任何任务。
          </p>
        )}
      </section>
      {gates.length > 0 && (
        <section className="uni-cc-group">
          <h4>
            等待人工确认
            <small>{gates.length}</small>
          </h4>
          <ul>
            {gates.map((route) => {
              const status = routeStatuses[route.id] ?? 'planned'
              const source = space.planets.find((planet) => planet.id === route.sourcePlanetId)
              const target = space.planets.find((planet) => planet.id === route.targetPlanetId)
              return (
                <li key={route.id} className="uni-cc-item" data-status={status}>
                  <div className="uni-cc-item-head">
                    <strong>{route.label || '确认节点'}</strong>
                    <span className="uni-cc-state">{routeStatusLabels[status]}</span>
                  </div>
                  <small>
                    {source?.name ?? '未知实例'} → {target?.name ?? '未知实例'}
                  </small>
                  <div className="uni-cc-actions">
                    <span className="uni-cc-muted">确认由你和宿主决定。</span>
                    {onFocus && (
                      <button
                        tabIndex={0}
                        type="button"
                        className="uni-button"
                        onClick={() => onFocus(route.targetPlanetId)}
                      >
                        定位
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {items.length === 0 && <p className="uni-cc-muted">这个空间还没有实例。</p>}
      <section className="uni-cc-group">
        <h4>
          共享上下文
          <small>只读</small>
        </h4>
        <SharedContext context={context} />
      </section>
    </aside>
  )
}
