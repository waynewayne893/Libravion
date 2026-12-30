// The detail panel of the selection.
//
// It shows what the host knows about the selected instance or route. A field
// without host evidence stays empty instead of being guessed.

import { AGENT_DISPLAY_NAMES } from '../agentCapability.ts'
import { roleNames, type Role } from '../workflow/contract.ts'
import type { Space } from './model.ts'
import type { UniverseRuntime } from './store.ts'
import type { PlanetStatus, RouteStatus } from './model.ts'
import { planetStatusLabels, routeStatusLabels } from './model.ts'

const ROLES = Object.keys(roleNames) as Role[]

export type InspectorProps = {
  runtime: UniverseRuntime
  space: Space
  statuses: Record<string, PlanetStatus>
  routeStatuses: Record<string, RouteStatus>
  onOpenSession?: ((sessionId: string) => void) | undefined
  onRenamePlanet: (id: string, name: string) => void
  onSetRole: (id: string, role: Role | null) => void
  onSetGoal: (id: string, goal: string) => void
  onRemovePlanet: (id: string) => void
  onRemoveRoute: (id: string) => void
}

export function Inspector({
  runtime,
  space,
  statuses,
  routeStatuses,
  onOpenSession,
  onRenamePlanet,
  onSetRole,
  onSetGoal,
  onRemovePlanet,
  onRemoveRoute,
}: InspectorProps) {
  const planet = space.planets.find((item) => item.id === runtime.selectedPlanetId)
  const route = space.routes.find((item) => item.id === runtime.selectedRouteId)
  if (!planet && !route) {
    return (
      <aside className="universe-inspector is-empty" aria-label="详情">
        <p>选择一个实例或连线查看详情。</p>
      </aside>
    )
  }
  return (
    <aside className="universe-inspector" aria-label="详情">
      {planet && (
        <section className="uni-detail">
          <h3>{planet.name}</h3>
          <dl>
            <dt>Agent</dt>
            <dd>{AGENT_DISPLAY_NAMES[planet.agent]}</dd>
            <dt>角色</dt>
            <dd>
              <select
                aria-label="角色"
                value={planet.role ?? ''}
                onChange={(event) =>
                  onSetRole(planet.id, event.target.value ? (event.target.value as Role) : null)
                }
              >
                <option value="">未设定</option>
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {roleNames[role]}
                  </option>
                ))}
              </select>
            </dd>
            <dt>状态</dt>
            <dd>{planetStatusLabels[statuses[planet.id] ?? 'unknown']}</dd>
            <dt>会话</dt>
            <dd>
              {planet.sessionId ? (
                <span className="uni-detail-session">
                  <code>{planet.sessionId}</code>
                  {onOpenSession && (
                    <button tabIndex={0} type="button" onClick={() => onOpenSession(planet.sessionId!)}>
                      打开会话
                    </button>
                  )}
                </span>
              ) : (
                <span className="uni-detail-muted">未连接</span>
              )}
            </dd>
            {planet.nodeId && (
              <>
                <dt>工作流节点</dt>
                <dd>{planet.nodeId}</dd>
              </>
            )}
            {space.workflow && (
              <>
                <dt>工作流</dt>
                <dd>
                  项目 {space.workflow.projectId} · 流程 {space.workflow.flowId}
                </dd>
              </>
            )}
          </dl>
          <label className="uni-field">
            名称
            <input
              value={planet.name}
              onChange={(event) => onRenamePlanet(planet.id, event.target.value)}
            />
          </label>
          <label className="uni-field">
            任务目标
            <textarea
              rows={3}
              value={planet.goal ?? ''}
              placeholder="这个实例要产出什么"
              onChange={(event) => onSetGoal(planet.id, event.target.value)}
            />
          </label>
          <button tabIndex={0} type="button" className="uni-button" onClick={() => onRemovePlanet(planet.id)}>
            删除实例
          </button>
        </section>
      )}
      {route && (
        <section className="uni-detail">
          <h3>连线</h3>
          <dl>
            <dt>类型</dt>
            <dd>{route.kind === 'dependency' ? '任务依赖' : route.kind === 'handoff' ? '上下文交接' : '成果引用'}</dd>
            <dt>来源</dt>
            <dd>{space.planets.find((item) => item.id === route.sourcePlanetId)?.name ?? '未知实例'}</dd>
            <dt>目标</dt>
            <dd>{space.planets.find((item) => item.id === route.targetPlanetId)?.name ?? '未知实例'}</dd>
            <dt>状态</dt>
            <dd>{routeStatusLabels[routeStatuses[route.id] ?? 'planned']}</dd>
          </dl>
          <button tabIndex={0} type="button" className="uni-button" onClick={() => onRemoveRoute(route.id)}>
            删除连线
          </button>
        </section>
      )}
    </aside>
  )
}
