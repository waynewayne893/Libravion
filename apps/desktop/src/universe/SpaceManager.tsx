// The list of spaces.
//
// The manager owns the lifecycle of a space: create, activate, rename, copy,
// archive and remove. The layout of a space is stored with the space, so
// switching back restores the arrangement. An archived space is kept, but it
// steps out of the way until it is asked for.

import { useState, type RefObject } from 'react'
import type { UniverseRuntime } from './store.ts'
import type { Space, SpaceId } from './model.ts'

export type SpaceManagerProps = {
  runtime: UniverseRuntime
  projectId: number | null
  // The search field. The parent keeps the reference, so the keyboard can
  // send the focus here.
  searchRef?: RefObject<HTMLInputElement | null> | undefined
  onActivate: (id: SpaceId) => void
  onCreate: (name: string) => void
  onRename: (id: SpaceId, name: string) => void
  onCopy: (id: SpaceId) => void
  onArchive: (id: SpaceId, archived: boolean) => void
  onRemove: (id: SpaceId) => void
}

type SpaceItemProps = {
  space: Space
  active: boolean
  editing: boolean
  draft: string
  onActivate: (id: SpaceId) => void
  onStartEdit: (id: SpaceId | null) => void
  onDraft: (value: string) => void
  onRename: (id: SpaceId, name: string) => void
  onCopy: (id: SpaceId) => void
  onArchive: (id: SpaceId, archived: boolean) => void
  onRemove: (id: SpaceId) => void
}

function SpaceItem({
  space,
  active,
  editing,
  draft,
  onActivate,
  onStartEdit,
  onDraft,
  onRename,
  onCopy,
  onArchive,
  onRemove,
}: SpaceItemProps) {
  return (
    <div
      className={
        'uni-space' + (active ? ' is-active' : '') + (space.archived ? ' is-archived' : '')
      }
    >
      {editing ? (
        <input
          className="uni-space-input"
          aria-label="空间名称"
          value={draft}
          autoFocus
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onRename(space.id, draft)
            if (event.key === 'Escape') onStartEdit(null)
          }}
          onBlur={() => onRename(space.id, draft)}
        />
      ) : (
        <button
          tabIndex={0}
          type="button"
          className="uni-space-name"
          aria-current={active}
          onClick={() => onActivate(space.id)}
          onDoubleClick={() => onStartEdit(space.id)}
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
          onClick={() => onStartEdit(space.id)}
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
  )
}

export function SpaceManager({
  runtime,
  searchRef,
  onActivate,
  onCreate,
  onRename,
  onCopy,
  onArchive,
  onRemove,
}: SpaceManagerProps) {
  const [editing, setEditing] = useState<SpaceId | null>(null)
  const [draft, setDraft] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [query, setQuery] = useState('')
  const spaces = runtime.document.spaces
  // The search looks at the name of a space, never at its content.
  const needle = query.trim().toLowerCase()
  const matches = (space: Space) => !needle || space.name.toLowerCase().includes(needle)
  const live = spaces.filter((space) => !space.archived && matches(space))
  const archived = spaces.filter((space) => space.archived && matches(space))
  const hidden = spaces.length - live.length - archived.length

  const startEdit = (id: SpaceId | null) => {
    if (id === null) {
      setEditing(null)
      return
    }
    const space = spaces.find((item) => item.id === id)
    setEditing(id)
    setDraft(space ? space.name : '')
  }

  const rename = (id: SpaceId, name: string) => {
    onRename(id, name)
    setEditing(null)
  }

  const renderSpace = (space: Space) => (
    <SpaceItem
      key={space.id}
      space={space}
      active={space.id === runtime.document.activeSpaceId}
      editing={editing === space.id}
      draft={draft}
      onActivate={onActivate}
      onStartEdit={startEdit}
      onDraft={setDraft}
      onRename={rename}
      onCopy={onCopy}
      onArchive={onArchive}
      onRemove={onRemove}
    />
  )

  return (
    <nav className="universe-spaces" aria-label="协作空间">
      <input
        ref={searchRef}
        className="uni-space-search"
        type="search"
        aria-label="搜索空间"
        placeholder="搜索空间"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {live.map(renderSpace)}
      {hidden > 0 && (
        <p className="uni-cc-muted">
          {hidden} 个空间不匹配「{query.trim()}」。
        </p>
      )}
      {archived.length > 0 && (
        <button
          tabIndex={0}
          type="button"
          className="uni-button"
          aria-expanded={showArchived}
          onClick={() => setShowArchived((value) => !value)}
        >
          归档 {archived.length}
        </button>
      )}
      {showArchived && archived.map(renderSpace)}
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
