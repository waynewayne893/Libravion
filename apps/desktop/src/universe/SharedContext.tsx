// The shared context of the project.
//
// The entries come from the host. The surface only reads them: there is no
// way to edit, add or remove an entry from here, and nothing is invented
// when the host reported nothing.

import { groupContextEntries, type SharedContextProjection } from './sharedContext.ts'

export function SharedContext({ context }: { context: SharedContextProjection | null }) {
  if (!context) {
    return (
      <p className="uni-cc-muted">
        共享上下文未连接：宿主没有报告任何项目上下文。
      </p>
    )
  }
  if (context.entries.length === 0) {
    return <p className="uni-cc-muted">{context.note ?? '当前没有共享上下文。'}</p>
  }
  const groups = groupContextEntries(context.entries)
  return (
    <div className="uni-context">
      {context.note && <p className="uni-cc-note">{context.note}</p>}
      {groups.map((group) => (
        <section key={group.category} className="uni-context-group">
          <h5>{group.label}</h5>
          {group.entries.map((entry) => (
            <p key={entry.id} className="uni-context-entry">
              {entry.body}
            </p>
          ))}
        </section>
      ))}
    </div>
  )
}
