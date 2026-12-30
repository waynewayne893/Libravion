// The list of spaces.
//
// The manager owns the lifecycle of a space: create, activate, rename, copy,
// archive and remove. The layout of a space is stored with the space, so
// switching back restores the arrangement.

import { useState } from 'react'
import type { UniverseRuntime } from './store.ts'
import type { SpaceId } from './model.ts'

export type SpaceManagerProps = {
  runtime: UniverseRuntime
  projectId: number | null
  onActivate: (id: SpaceId) => void
  onCreate: (name: string) => void
  onRename: (id: SpaceId, name: string) => void
  onCopy: (id: SpaceId) => void
  onArchive: (id: SpaceId, archived: boolean) => void
  onRemove: (id: SpaceId) => void
}

export function SpaceManager({
  runtime,
  onActivate,
  onCreate,
  onRename,
  onCopy,
  onArchive,
  onRemove,
}: SpaceManagerProps) {
  const [editing, setEditing] = useState<SpaceId | null>(null)
  const [draft, setDraft] = useState('')
  const spaces = runtime.document.spaces
  return (
    <nav className="universe-spaces" aria-label="协作空间">
      {spaces.map((space) => (
        <div
          key={space.id}
          className={
            'uni-space' +
            (space.id === runtime.document.activeSpaceId ? ' is-active' : '') +
            (space.archived ? ' is-archived' : '')
          }
        >
          {editing === space.id ? (
            <input
              className="uni-space-input"
              aria-label="空间名称"
              value={draft}
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  onRename(space.id, draft)
                  setEditing(null)
                }
                if (event.key === 'Escape') setEditing(null)
              }}
              onBlur={() => {
                onRename(space.id, draft)
                setEditing(null)
              }}
            />
          ) : (
            <button
              tabIndex={0}
              type="button"
              className="uni-space-name"
              aria-current={space.id === runtime.document.activeSpaceId}
              onClick={() => onActivate(space.id)}
              onDoubleClick={() => {
                setEditing(space.id)
                setDraft(space.name)
              }}
            >
              {space.name}
              <small>
                {space.planets.length} 实例 · {space.routes.length} 连线
              </small>
            </button>
          )}
          <span className="uni-space-actions">
            <button
              tabIndex={0}
              type="button"
              aria-label={'重命名 ' + space.name}
              onClick={() => {
                setEditing(space.id)
                setDraft(space.name)
              }}
            >
              改名
            </button>
            <button tabIndex={0} type="button" aria-label={'复制 ' + space.name} onClick={() => onCopy(space.id)}>
              复制
            </button>
            <button
              tabIndex={0}
              type="button"
              aria-label={(space.archived ? '取消归档 ' : '归档 ') + space.name}
              onClick={() => onArchive(space.id, !space.archived)}
            >
              {space.archived ? '恢复' : '归档'}
            </button>
            <button
              tabIndex={0}
              type="button"
              aria-label={'删除 ' + space.name}
              onClick={() => onRemove(space.id)}
            >
              删除
            </button>
          </span>
        </div>
      ))}
      <button
        tabIndex={0}
        type="button"
        className="uni-button is-primary"
        onClick={() => onCreate('新建空间')}
      >
        新建空间
      </button>
    </nav>
  )
}
