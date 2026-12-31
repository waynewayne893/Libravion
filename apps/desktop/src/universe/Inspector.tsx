// The detail panel of the selection.
//
// It shows what the host knows about the selected instance or route. A field
// without host evidence stays empty instead of being guessed.

import { AGENT_DISPLAY_NAMES } from '../agentCapability.ts'
import { roleNames, type Role } from '../workflow/contract.ts'
import type { Space, SpaceWorkflowBinding } from './model.ts'
import type { UniverseRuntime } from './store.ts'
import type { PlanetStatus, RouteStatus } from './model.ts'
import {
  planetStatusLabels,
  routeKindLabels,
  routeStatusLabels,
  spaceStatusFromPlanets,
  spaceStatusLabels,
} from './model.ts'
import {
  flowControlLabels,
  nodeActionLabels,
  type PlanetDetails,
  type WorkflowSummary,
} from './adapters/workflow.ts'
import { productForDisplay } from '../productAgents.ts'
import type { NodeChoice, WorkflowNodeProjection } from './adapters/workflowProjection.ts'

const ROLES = Object.keys(roleNames) as Role[]

export type InspectorProps = {
  runtime: UniverseRuntime
  space: Space
  projectId: number | null
  statuses: Record<string, PlanetStatus>
  routeStatuses: Record<string, RouteStatus>
  // The workflow nodes the host reported, keyed by the instance.
  nodes: Record<string, WorkflowNodeProjection>
  // The workflows of the project a space may be bound to.
  flows: WorkflowSummary[]
  choices: NodeChoice[]
  onBindNode: (id: string, nodeId: string | null) => void
  // The details the host reported, keyed by the instance.
  details: Record<string, PlanetDetails>
  // The controls the host offers for the whole run.
  controls: string[]
  sessionAction?: ((node: WorkflowNodeProjection) => (() => void) | undefined) | undefined
  // The run view shows the same details without the fields to change them.
  readOnly?: boolean | undefined
  // The host decides which action a node accepts. The space only forwards
  // the request; it never performs the action itself.
  onRequestAction?: ((planetId: string, action: string) => void) | undefined
  // The same for the controls of the whole run.
  onRequestControl?: ((control: string) => void) | undefined
  onBindWorkflow: (workflow: SpaceWorkflowBinding | null) => void
  onRenamePlanet: (id: string, name: string) => void
  onSetRole: (id: string, role: Role | null) => void
  onSetGoal: (id: string, goal: string) => void
  onSetWorkingDirectory: (id: string, workingDirectory: string) => void
  onRemovePlanet: (id: string) => void
  onRemoveRoute: (id: string) => void
}

export function Inspector({
  runtime,
  space,
  projectId,
  statuses,
  routeStatuses,
  nodes,
  flows,
  choices,
  onBindNode,
  details,
  controls,
  readOnly = false,
  sessionAction,
  onRequestAction,
  onRequestControl,
  onBindWorkflow,
  onRenamePlanet,
  onSetRole,
  onSetGoal,
  onSetWorkingDirectory,
  onRemovePlanet,
  onRemoveRoute,
}: InspectorProps) {
  const planet = space.planets.find((item) => item.id === runtime.selectedPlanetId)
  const route = space.routes.find((item) => item.id === runtime.selectedRouteId)
  const node = planet ? nodes[planet.id] : undefined
  if (!planet && !route) {
    return (
      <aside className="universe-inspector" aria-label="详情">
        <section className="uni-detail">
          <h3>{space.name}</h3>
          <dl>
            <dt>工作流</dt>
            <dd>
              <select
                aria-label="绑定工作流"
                disabled={readOnly || projectId === null || projectId !== space.projectId || (!space.workflow && !flows.some(flow => !flow.unavailable))}
                value={space.workflow ? String(space.workflow.flowId) : ''}
                onChange={(event) => {
                  const id = Number(event.target.value)
                  if (!id) {
                    onBindWorkflow(null)
                    return
                  }
                  if (projectId === null || projectId !== space.projectId ||
                      !flows.some(flow => flow.id === id && !flow.unavailable)) return
                  onBindWorkflow({ projectId, flowId: id })
                }}
              >
                <option value="">不绑定</option>
                {space.workflow && !flows.some(flow => flow.id === space.workflow?.flowId) &&
                  <option value={space.workflow.flowId} disabled>未找到已绑定的工作流</option>}
                {flows.map((flow) => (
                  <option key={flow.id} value={flow.id} disabled={flow.unavailable}>
                    {flow.name}（{flow.state}）
                  </option>
                ))}
              </select>
            </dd>
            <dt>空间状态</dt>
            <dd>{spaceStatusLabels[spaceStatusFromPlanets(statuses, space.planets.map((item) => item.id))]}</dd>
            <dt>实例</dt>
            <dd>{space.planets.length}</dd>
            <dt>连线</dt>
            <dd>{space.routes.length}</dd>
            {controls.length > 0 && (
              <>
                <dt>运行控制</dt>
                <dd>
                  <span className="uni-detail-actions">
                    {controls.map((control) => (
                      <button
                        key={control}
                        tabIndex={0}
                        type="button"
                        className="uni-button"
                        disabled={!onRequestControl}
                        title={onRequestControl ? undefined : '宿主没有提供这个操作的接口。'}
                        onClick={() => onRequestControl?.(control)}
                      >
                        {flowControlLabels[control] ?? control}
                      </button>
                    ))}
                  </span>
                </dd>
              </>
            )}
          </dl>
          {flows.length === 0 && (
            <p className="uni-detail-muted">宿主没有报告可绑定的工作流。</p>
          )}
          <p className="uni-detail-muted">选择一个实例或连线查看详情。</p>
        </section>
      </aside>
    )
  }
  const session = node?.sessionId
  const open = node && session ? sessionAction?.(node) : undefined
  const compatible = choices.filter(choice => !choice.agent || productForDisplay(choice.agent) === planet?.agent)
  const detail = planet ? details[planet.id] : undefined
  // A route shows what it carries and what happened around it: the results
  // of the side it comes from and the events of both sides.
  const routeOutputs = route ? (details[route.sourcePlanetId]?.outputs ?? []) : []
  const routeEvents = route
    ? [
        ...(details[route.sourcePlanetId]?.events ?? []),
        ...(details[route.targetPlanetId]?.events ?? []),
      ].slice(0, 6)
    : []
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
                disabled={readOnly}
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
            <dt>模型</dt>
            <dd>
              {planet.model ? (
                planet.model
              ) : (
                <span className="uni-detail-muted">宿主未报告模型。</span>
              )}
            </dd>
            <dt>状态</dt>
            <dd>{planetStatusLabels[statuses[planet.id] ?? 'unknown']}</dd>
            {space.workflow && !readOnly && <>
              <dt>关联节点</dt>
              <dd>
                <select aria-label="关联工作流节点" value={planet.nodeId ?? ''}
                  disabled={!planet.nodeId && compatible.length === 0}
                  onChange={event => onBindNode(planet.id, event.target.value || null)}>
                  <option value="">未关联</option>
                  {planet.nodeId && !compatible.some(item => item.id === planet.nodeId) &&
                    <option value={planet.nodeId} disabled>节点不可用</option>}
                  {compatible.map(item => <option key={item.id} value={item.id}>
                    {item.title} · {item.id}
                  </option>)}
                </select>
              </dd>
            </>}
            <dt>会话</dt>
            <dd>
              {session ? (
                <span className="uni-detail-session">
                  <code>{session}</code>
                  {sessionAction && (
                    <button tabIndex={0} type="button" disabled={!open} title={open ? undefined : '当前项目中没有可唯一匹配的会话。'} onClick={open}>
                      打开会话
                    </button>
                  )}
                </span>
              ) : (
                <span className="uni-detail-muted">未连接</span>
              )}
            </dd>
            {node && (
              <>
                <dt>工作流节点</dt>
                <dd>
                  {node.title}
                  <span className="uni-detail-muted"> · {node.state}</span>
                  {node.detail && <div className="uni-detail-muted">{node.detail}</div>}
                </dd>
              </>
            )}
            {!node && planet.nodeId && (
              <>
                <dt>工作流节点</dt>
                <dd>
                  {planet.nodeId}
                  <div className="uni-detail-muted">宿主没有报告这个节点。</div>
                </dd>
              </>
            )}
          </dl>
          <div className="uni-detail-block">
            <h4>额度与工具</h4>
            <dl>
              <dt>额度</dt>
              <dd>
                {detail?.quota ? (
                  detail.quota.label + ' · ' + detail.quota.state
                ) : (
                  <span className="uni-detail-muted">宿主未报告额度信息。</span>
                )}
              </dd>
              <dt>可用工具</dt>
              <dd>
                {detail && detail.tools && detail.tools.length > 0 ? (
                  detail.tools.join('、')
                ) : (
                  <span className="uni-detail-muted">宿主未报告可用工具。</span>
                )}
              </dd>
            </dl>
            <h4>输入资料</h4>
            {detail && detail.inputs.length > 0 ? (
              <ul className="uni-detail-list">
                {detail.inputs.map((input) => (
                  <li key={input.id}>
                    {input.label}
                    <span className="uni-detail-muted">
                      {' · '}
                      {input.kind === 'note' ? '笔记' : '引用'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="uni-detail-muted">宿主未报告输入资料。</p>
            )}
            <h4>输出成果</h4>
            {detail && detail.outputs.length > 0 ? (
              <ul className="uni-detail-list">
                {detail.outputs.map((output) => (
                  <li key={output.id}>{output.label}</li>
                ))}
              </ul>
            ) : (
              <p className="uni-detail-muted">宿主未报告输出成果。</p>
            )}
            <h4>最近运行事件</h4>
            {detail && detail.events.length > 0 ? (
              <ol className="uni-detail-list">
                {detail.events.map((event) => (
                  <li key={event.id}>
                    {event.label}
                    <span className="uni-detail-muted"> · {event.state}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="uni-detail-muted">宿主未报告运行事件。</p>
            )}
            <h4>人工干预</h4>
            {detail && detail.allowed.length > 0 ? (
              <span className="uni-detail-actions">
                {detail.allowed.map((action) => (
                  <button
                    key={action}
                    tabIndex={0}
                    type="button"
                    className="uni-button"
                    disabled={!onRequestAction}
                    title={onRequestAction ? undefined : '宿主没有提供这个操作的接口。'}
                    onClick={() => onRequestAction?.(planet.id, action)}
                  >
                    {nodeActionLabels[action] ?? action}
                  </button>
                ))}
              </span>
            ) : (
              <p className="uni-detail-muted">宿主没有开放这个节点的操作。</p>
            )}
          </div>
          <label className="uni-field">
            名称
            <input
              readOnly={readOnly}
              value={planet.name}
              onChange={(event) => onRenamePlanet(planet.id, event.target.value)}
            />
          </label>
          <label className="uni-field">
            任务目标
            <textarea
              rows={3}
              readOnly={readOnly}
              value={planet.goal ?? ''}
              placeholder="这个实例要产出什么"
              onChange={(event) => onSetGoal(planet.id, event.target.value)}
            />
          </label>
          <label className="uni-field">
            工作目录
            <input
              readOnly={readOnly}
              value={planet.workingDirectory ?? ''}
              placeholder="宿主未报告工作目录"
              onChange={(event) => onSetWorkingDirectory(planet.id, event.target.value)}
            />
          </label>
          {!readOnly && (
            <button
              tabIndex={0}
              type="button"
              className="uni-button"
              onClick={() => onRemovePlanet(planet.id)}
            >
              删除实例
            </button>
          )}
        </section>
      )}
      {route && (
        <section className="uni-detail">
          <h3>连线</h3>
          <dl>
            <dt>类型</dt>
            <dd>{routeKindLabels[route.kind]}</dd>
            <dt>来源</dt>
            <dd>{space.planets.find((item) => item.id === route.sourcePlanetId)?.name ?? '未知实例'}</dd>
            <dt>目标</dt>
            <dd>{space.planets.find((item) => item.id === route.targetPlanetId)?.name ?? '未知实例'}</dd>
            <dt>状态</dt>
            <dd>{routeStatusLabels[routeStatuses[route.id] ?? 'planned']}</dd>
            <dt>传递内容</dt>
            <dd>
              {route.label ? (
                route.label
              ) : (
                <span className="uni-detail-muted">这条连线没有写明传递什么。</span>
              )}
            </dd>
            <dt>成果引用</dt>
            <dd>
              {routeOutputs.length > 0 ? (
                <ul className="uni-detail-list">
                  {routeOutputs.map((output) => (
                    <li key={output.id}>{output.label}</li>
                  ))}
                </ul>
              ) : (
                <span className="uni-detail-muted">宿主未报告成果引用。</span>
              )}
            </dd>
            <dt>执行记录</dt>
            <dd>
              {routeEvents.length > 0 ? (
                <ol className="uni-detail-list">
                  {routeEvents.map((event) => (
                    <li key={event.id}>
                      {event.label}
                      <span className="uni-detail-muted"> · {event.state}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <span className="uni-detail-muted">宿主未报告执行记录。</span>
              )}
            </dd>
          </dl>
          {!readOnly && (
            <button
              tabIndex={0}
              type="button"
              className="uni-button"
              onClick={() => onRemoveRoute(route.id)}
            >
              删除连线
            </button>
          )}
        </section>
      )}
    </aside>
  )
}
