// The command center.
//
// It is a reading of the collaboration: the instances that need a human
// first, then the ones that run, then the ones that wait. It opens sessions
// through a callback and never approves, dispatches or stops anything.

import { planetStatusLabels } from './model.ts'
import {
  buildCommandCenterItems,
  commandCenterGroupLabels,
  groupCommandCenterItems,
  type CommandCenterItem,
} from './commandCenterItems.ts'
import { SharedContext } from './SharedContext.tsx'
import type { PlanetStatus, Space } from './model.ts'
import type { SharedContextProjection } from './sharedContext.ts'
import type { WorkflowNodeProjection } from './adapters/workflowProjection.ts'

export type CommandCenterProps = {
  space: Space
  statuses: Record<string, PlanetStatus>
  // The workflow nodes the host reported, keyed by the instance.
  nodes: Record<string, WorkflowNodeProjection>
  context: SharedContextProjection | null
  onOpenSession?: ((sessionId: string) => void) | undefined
  onFocus?: ((planetId: string) => void) | undefined
}

function Item({
  item,
  node,
  onOpenSession,
  onFocus,
}: {
  item: CommandCenterItem
  node: WorkflowNodeProjection | undefined
  onOpenSession?: ((sessionId: string) => void) | undefined
  onFocus?: ((planetId: string) => void) | undefined
}) {
  // The session the host bound to the node comes first; the session the
  // space was laid out with is the fallback.
  const session = node?.sessionId ?? item.sessionId
  return (
    <li className="uni-cc-item" data-status={item.status}>
      <div className="uni-cc-item-head">
        <strong>{item.name}</strong>
        <span className="uni-cc-state">{planetStatusLabels[item.status]}</span>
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
            {onOpenSession && (
              <button
                tabIndex={0}
                type="button"
                className="uni-button"
                onClick={() => onOpenSession(session)}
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
  context,
  onOpenSession,
  onFocus,
}: CommandCenterProps) {
  const items = buildCommandCenterItems(space, statuses)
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
        <h3>指挥中心</h3>
        <p className="uni-cc-muted">
          {space.name} · {items.length} 个实例
          {attention > 0 ? ' · ' + attention + ' 个需要你处理' : ''}
        </p>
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
                  onOpenSession={onOpenSession}
                  onFocus={onFocus}
                />
              ))}
            </ul>
          </section>
        ),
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
