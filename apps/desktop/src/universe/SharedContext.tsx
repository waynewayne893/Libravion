// The shared context of the project.
//
// The entries come from the host. The surface only reads them: there is no
// way to edit, add or remove an entry from here, and nothing is invented
// when the host reported nothing.

import { groupContextEntries, type SharedContextEntry, type SharedContextProjection } from './sharedContext.ts'
import { UNKNOWN } from './podView.ts'

// A shared excerpt carries the version it was published in and where it
// came from. Both are optional: a host that does not report them leaves
// the chips empty rather than guessing.
type ExcerptEntry = SharedContextEntry & {
  version?: number | null
  source?: string | null
  excerpt?: string | null
}

export function SharedContext({ context }: { context: SharedContextProjection | null }) {
  if (!context) {
    return (
      <p className="uni-cc-muted">
        共享上下文未连接：宿主没有报告任何项目上下文。
      </p>
    )
  }
  const excerpts = (context.entries as ExcerptEntry[]).filter(
    (entry) => typeof entry.excerpt === 'string' && entry.excerpt.trim().length > 0,
  )
  if (context.entries.length === 0) {
    return <p className="uni-cc-muted">{context.note ?? '当前没有共享上下文。'}</p>
  }
  const groups = groupContextEntries(context.entries)
  return (
    <div className="uni-context">
      {context.note && <p className="uni-cc-note">{context.note}</p>}
      {excerpts.length > 0 && (
        <section className="uni-context-group uni-context-excerpts">
          <h5>项目共享摘录</h5>
          {excerpts.map((entry) => (
            <div className="uni-excerpt-entry" key={entry.id}>
              <p className="uni-context-entry">{entry.excerpt}</p>
              <span className="uni-chip">
                条目 {entry.id}
              </span>
              <span className="uni-chip">
                版本 {typeof entry.version === 'number' ? 'v' + entry.version : UNKNOWN}
              </span>
              <span className="uni-chip">
                来源 {entry.source || UNKNOWN}
              </span>
            </div>
          ))}
          <p className="uni-context-boundary">
            共享摘录只带走被明确选中的原文：私有会话、账户凭据与未选中的内容不会进入这里。
          </p>
        </section>
      )}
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
