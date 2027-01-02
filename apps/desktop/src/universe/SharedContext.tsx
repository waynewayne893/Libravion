// The shared context of the project.
//
// The entries come from the host. The surface only reads them: there is no
// way to edit, add or remove an entry from here, and nothing is invented
// when the host reported nothing.

import { useState } from 'react'
import { groupContextEntries, type SharedContextEntry, type SharedContextProjection } from './sharedContext.ts'
import { UNKNOWN } from './podView.ts'

export type SharedPublicationItem = {
  entryId: string
  version: number
  state: 'current' | 'superseded' | 'withdrawn'
}

export type SharedPublicationSummary = {
  projectId: number
  visibility: string
  sourceState: 'accepted' | 'invalidated'
  count: number
  withdrawnCount: number
  supersededCount: number
  items: readonly SharedPublicationItem[]
  truncated: boolean
  canWithdraw: boolean
}

export type SharedPublicationRecord = {
  nodeTitle: string
  summary: SharedPublicationSummary
  localFileCount?: number | undefined
  citationSources?: readonly { sourceId: string; sourceAttempt: number }[] | undefined
}

const PUBLICATION_STATE_LABELS: Record<SharedPublicationItem['state'], string> = {
  current: '当前',
  superseded: '已修订',
  withdrawn: '已撤回',
}

// A shared excerpt carries the version it was published in and where it
// came from. Both are optional: a host that does not report them leaves
// the chips empty rather than guessing.
type ExcerptEntry = SharedContextEntry & {
  version?: number | null
  source?: string | null
  excerpt?: string | null
}

export function SharedContext({
  context,
  publications = [],
}: {
  context: SharedContextProjection | null
  publications?: readonly SharedPublicationRecord[] | undefined
}) {
  // The excerpt the reader opened: the chain of the record.
  const [citation, setCitation] = useState<string | null>(null)
  const hasPublications = publications.length > 0
  if (!context && !hasPublications) {
    return (
      <p className="uni-cc-muted">
        共享上下文未连接：宿主没有报告任何项目上下文。
      </p>
    )
  }
  const excerpts = context
    ? (context.entries as ExcerptEntry[]).filter(
        (entry) => typeof entry.excerpt === 'string' && entry.excerpt.trim().length > 0,
      )
    : []
  if (context && context.entries.length === 0 && !hasPublications) {
    return <p className="uni-cc-muted">{context.note ?? '当前没有共享上下文。'}</p>
  }
  const groups = context ? groupContextEntries(context.entries) : []
  return (
    <div className="uni-context">
      {context?.note && <p className="uni-cc-note">{context.note}</p>}
      {hasPublications && (
        <section className="uni-context-group uni-context-publications" aria-label="摘录状态与核验">
          <h5>摘录状态与核验</h5>
          {publications.map((record, index) => (
            <div className="uni-excerpt-entry" key={record.nodeTitle + '-' + index}>
              <div className="uni-cc-item-head">
                <strong>{record.nodeTitle}</strong>
                <span className="uni-chip is-badge">
                  {record.summary.sourceState === 'accepted' ? '来源已验收' : '来源已失效'}
                </span>
              </div>
              <div className="uni-review-evidence">
                <span className="uni-chip is-badge" data-pub-state="current">
                  当前 {record.summary.count}
                </span>
                <span className="uni-chip is-badge" data-pub-state="superseded">
                  已修订 {record.summary.supersededCount}
                </span>
                <span className="uni-chip is-badge" data-pub-state="withdrawn">
                  已撤回 {record.summary.withdrawnCount}
                </span>
                <span className="uni-chip is-badge">
                  {record.summary.canWithdraw ? '可撤回' : '不可撤回'}
                </span>
                {typeof record.localFileCount === 'number' && record.localFileCount > 0 && (
                  <span className="uni-chip is-badge">
                    本地文件核验 {record.localFileCount} 份
                  </span>
                )}
              </div>
              {record.summary.items.length > 0 && (
                <div className="uni-review-evidence">
                  {record.summary.items.map((item) => (
                    <span className="uni-chip" key={item.entryId} data-pub-state={item.state}>
                      {item.entryId.slice(0, 8)} · v{item.version} · {PUBLICATION_STATE_LABELS[item.state]}
                    </span>
                  ))}
                  {record.summary.truncated && (
                    <span className="uni-chip">仅展示前 {record.summary.items.length} 条</span>
                  )}
                </div>
              )}
              {record.citationSources && record.citationSources.length > 0 && (
                <p className="uni-citation">
                  引用来源：
                  {record.citationSources
                    .map((src) => src.sourceId + '（第 ' + src.sourceAttempt + ' 次）')
                    .join('、')}
                </p>
              )}
            </div>
          ))}
        </section>
      )}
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
              <button
                tabIndex={0}
                type="button"
                className="uni-chip is-citation"
                aria-expanded={citation === entry.id}
                onClick={() => setCitation(citation === entry.id ? null : entry.id)}
              >
                来源 {entry.source || UNKNOWN}
              </button>
              {citation === entry.id && (
                <p className="uni-citation">
                  来源节点 · {entry.source || UNKNOWN} → 引用节点 · 宿主未报告
                  <span className="uni-chip is-badge">发布计数：宿主未报告</span>
                  <span className="uni-chip is-badge">状态：宿主未报告</span>
                  <span className="uni-chip is-badge">权限/撤回状态：宿主未报告</span>
                </p>
              )}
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
