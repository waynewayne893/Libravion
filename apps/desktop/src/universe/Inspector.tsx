// The detail panel of the selection.
//
// It shows what the host knows about the selected instance or route. A field
// without host evidence stays empty instead of being guessed. The panel is
// read as a cockpit: the state of the instance is in the head, the live
// facts are on the first screen, and the settings that rarely change are
// folded away at the bottom.

import { useState } from 'react'
import { AgentLogo } from '../AgentLogo'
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
import { ConfirmAction } from './ConfirmAction.tsx'
import type { NodeChoice, WorkflowNodeProjection } from './adapters/workflowProjection.ts'

const ROLES = Object.keys(roleNames) as Role[]

// The controls that change the run in a way that cannot be undone. They
// ask before they act.
const HIGH_IMPACT_CONTROLS = new Set(['start', 'resume', 'stop', 'delete'])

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
  actionVersion?: string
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
  actionVersion,
  onRequestControl,
  onBindWorkflow,
  onRenamePlanet,
  onSetRole,
  onSetGoal,
  onSetWorkingDirectory,
  onRemovePlanet,
  onRemoveRoute,
}: InspectorProps) {
  // The settings that rarely change are folded away, so the live facts of
  // the instance stay on the first screen.
  const [configOpen, setConfigOpen] = useState(false)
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
                    {controls.map((control) => {
                      const label = flowControlLabels[control] ?? control
                      if (!HIGH_IMPACT_CONTROLS.has(control)) {
                        return (
                          <button
                            key={control}
                            tabIndex={0}
                            type="button"
                            className="uni-button"
                            disabled={!onRequestControl}
                            title={onRequestControl ? undefined : '宿主没有提供这个操作的接口。'}
                            onClick={() => onRequestControl?.(control)}
                          >
                            {label}
                          </button>
                        )
                      }
                      return (
                        <ConfirmAction
                          key={actionVersion + '/' + control}
                          label={label}
                          question={'确认' + label + '？'}
                          disabled={!onRequestControl}
                          disabledReason="宿主没有提供这个操作的接口。"
                          onConfirm={() => onRequestControl?.(control)}
                        />
                      )
                    })}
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
  const routeOutputs = route && routeStatuses[route.id] !== 'planned' ? (details[route.sourcePlanetId]?.outputs ?? []) : []
  const routeEvents = route && routeStatuses[route.id] !== 'planned'
    ? [
        ...(details[route.sourcePlanetId]?.events ?? []),
        ...(details[route.targetPlanetId]?.events ?? []),
      ].slice(0, 6)
    : []
  const status = statuses[planet?.id ?? ''] ?? 'unknown'
  const roleLabel = planet?.role ? roleNames[planet.role] : '未设定角色'
  const modelLabel = node?.execution?.model ?? (planet?.model ? '备注 ' + planet.model : '宿主未报告模型')
  return (
    <aside className="universe-inspector" aria-label="详情">
      {planet && (
        <section className="uni-detail uni-cockpit">
          <header className="uni-cockpit-head">
            <span className="uni-cockpit-badge">
              <AgentLogo id={planet.agent} />
            </span>
            <span className="uni-cockpit-ident">
              <strong>{planet.name}</strong>
              <small>
                {roleLabel} · {modelLabel}
              </small>
            </span>
            <span className="uni-cockpit-status" data-status={status}>
              {node?.execution?.phase === 'dispatched' ? '已派发' :
                node?.execution?.phase === 'accepted' ? '已验收' : planetStatusLabels[status]}
            </span>
          </header>
          <div className="uni-cockpit-actions">
            <button
              tabIndex={0}
              type="button"
              className="uni-button is-primary"
              disabled={!open}
              title={
                open
                  ? undefined
                  : session
                    ? '当前项目中没有可唯一匹配的会话。'
                    : '这个实例还没有连接会话。'
              }
              onClick={() => open && open()}
            >
              打开会话
            </button>
            {node?.execution && <span className="uni-cockpit-meta">
              {node.execution.phase === 'dispatched' ? '已派发 · 等待宿主进度' :
                node.execution.phase === 'accepted' ? '已验收' : node.execution.protocol}
              {' · 实例 ' + node.execution.instanceId.slice(0, 10) + ' · 第 ' + node.attempt + ' 次'}
            </span>}
            {session && (
              <code className="uni-cockpit-session">{session}</code>
            )}
            {detail && (detail.quota || (detail.tools && detail.tools.length > 0)) && (
              <span className="uni-cockpit-meta">
                {detail.quota ? detail.quota.label + ' · ' + detail.quota.state : ''}
                {detail.quota && detail.tools && detail.tools.length > 0 ? ' · ' : ''}
                {detail.tools && detail.tools.length > 0 ? detail.tools.join('、') : ''}
              </span>
            )}
          </div>
          <div className="uni-cockpit-blocks">
            <section className="uni-detail-block">
              <h4>人工干预动作</h4>
              {detail && detail.allowed.length > 0 ? (
                <span className="uni-detail-actions">
                  {detail.allowed.map((action) => {
                    const label = nodeActionLabels[action] ?? action
                    return (
                      <ConfirmAction
                        key={actionVersion + '/' + planet.id + '/' + node?.id + '/' + action}
                        label={label}
                        question={'打开「' + label + '」任务面板？'}
                        done="正在核对任务"
                        disabled={!onRequestAction}
                        disabledReason="宿主没有提供这个操作的接口。"
                        onConfirm={() => onRequestAction?.(planet.id, action)}
                      />
                    )
                  })}
                </span>
              ) : (
                <p className="uni-detail-muted">宿主没有开放这个节点的操作。</p>
              )}
            </section>
            <section className="uni-detail-block">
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
            </section>
            <section className="uni-detail-block">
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
            </section>
            <section className="uni-detail-block">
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
            </section>
          </div>
          <section className="uni-cockpit-config">
            <button
              tabIndex={0}
              type="button"
              className="uni-cockpit-config-toggle"
              aria-expanded={configOpen}
              onClick={() => setConfigOpen((value) => !value)}
            >
              节点配置
              <span className="uni-cockpit-config-caret">{configOpen ? '▴' : '▾'}</span>
            </button>
            {configOpen && (
              <div className="uni-cockpit-config-body">
                <label className="uni-field">
                  名称
                  <input
                    readOnly={readOnly}
                    value={planet.name}
                    onChange={(event) => onRenamePlanet(planet.id, event.target.value)}
                  />
                </label>
                <label className="uni-field">
                  角色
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
                {space.workflow && !readOnly && (
                  <label className="uni-field">
                    关联工作流节点
                    <select
                      aria-label="关联工作流节点"
                      value={planet.nodeId ?? ''}
                      disabled={!planet.nodeId && compatible.length === 0}
                      onChange={(event) => onBindNode(planet.id, event.target.value || null)}
                    >
                      <option value="">未关联</option>
                      {planet.nodeId &&
                        !compatible.some((item) => item.id === planet.nodeId) && (
                          <option value={planet.nodeId} disabled>节点不可用</option>
                        )}
                      {compatible.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.title} · {item.id}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {node && (
                  <p className="uni-detail-muted">
                    工作流节点：{node.title} · {node.state}
                    {node.detail ? ' · ' + node.detail : ''}
                  </p>
                )}
                {!node && planet.nodeId && (
                  <p className="uni-detail-muted">
                    工作流节点：{planet.nodeId} · 宿主没有报告这个节点。
                  </p>
                )}
                {!readOnly && (
                  <ConfirmAction
                    label="删除实例"
                    question="删除这个实例？它与它的连线都会离开这个空间。"
                    done={null}
                    onConfirm={() => onRemovePlanet(planet.id)}
                  />
                )}
              </div>
            )}
          </section>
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
            <ConfirmAction
              label="删除连线"
              question="删除这条连线？"
              done={null}
              onConfirm={() => onRemoveRoute(route.id)}
            />
          )}
        </section>
      )}
    </aside>
  )
}
