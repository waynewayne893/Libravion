// The Universe surface.
//
// A space is a canvas of agent instances and the relations between them.
// This component is the composition root of the module: it owns the store,
// projects the observed state through an adapter and wires the canvas to the
// document. It never dispatches a task and never claims a state of its own.

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { productAgentIds } from '../productAgents.ts'
import { AGENT_DISPLAY_NAMES } from '../agentCapability.ts'
import { SpaceCanvas } from './SpaceCanvas'
import { SpaceManager } from './SpaceManager'
import { Inspector } from './Inspector'
import { autoLayout } from './layout.ts'
import { activeSpace, createUniverseStore, type UniverseStore } from './store.ts'
import type { PlanetStatus, RouteKind, RouteStatus, UniverseDocument } from './model.ts'
import { createFixtureAdapter } from './adapters/fixture.ts'
import type { UniverseAdapter } from './adapters/workflow.ts'
import './universe.css'

export type UniverseViewProps = {
  projectId: number | null
  projectName?: string | null
  store?: UniverseStore
  document?: UniverseDocument
  adapter?: UniverseAdapter
  reducedMotion?: boolean
  onOpenSession?: (sessionId: string) => void
  onNotice?: (message: string) => void
}

const CONNECT_KINDS: { kind: RouteKind; label: string }[] = [
  { kind: 'handoff', label: '交接' },
  { kind: 'dependency', label: '依赖' },
  { kind: 'reference', label: '引用' },
]

export function UniverseView({
  projectId,
  projectName,
  store: providedStore,
  document,
  adapter,
  reducedMotion = false,
  onOpenSession,
  onNotice,
}: UniverseViewProps) {
  const [store] = useState(() => providedStore ?? createUniverseStore(document))
  const runtime = useSyncExternalStore(store.subscribe, store.getState, store.getState)
  const space = activeSpace(runtime)
  const [statuses, setStatuses] = useState<Record<string, PlanetStatus>>({})
  const [routeStatuses, setRouteStatuses] = useState<Record<string, RouteStatus>>({})
  const [mode, setMode] = useState<'live' | 'fixture'>('live')
  const [note, setNote] = useState<string | null>(null)
  const [connectKind, setConnectKind] = useState<RouteKind>('handoff')
  const [focusRequest, setFocusRequest] = useState<{ id: string; nonce: number } | null>(null)
  const [notice, setNotice] = useState('')
  const [nonce, setNonce] = useState(0)

  const reader = useMemo(() => adapter ?? createFixtureAdapter(), [adapter])

  // The observed state is projected, never stored in the space.
  useEffect(() => {
    let stale = false
    if (!space) {
      setStatuses({})
      setRouteStatuses({})
      return
    }
    void reader.project(space, projectId).then((projection) => {
      if (stale) return
      setStatuses(projection.planets)
      setRouteStatuses(projection.routes)
      setMode(projection.mode)
      setNote(projection.note)
    })
    return () => {
      stale = true
    }
  }, [reader, space, projectId, nonce])

  const report = useCallback(
    (message: string) => {
      setNotice(message)
      onNotice?.(message)
    },
    [onNotice],
  )

  const dispatch = useCallback(
    (action: Parameters<UniverseStore['dispatch']>[0]) => {
      const result = store.dispatch(action)
      if (result.error) report(result.error)
      return result
    },
    [store, report],
  )

  const onSelectPlanet = useCallback((id: string | null) => dispatch({ type: 'select/planet', id }), [dispatch])
  const onSelectRoute = useCallback((id: string | null) => dispatch({ type: 'select/route', id }), [dispatch])

  const onMovePlanet = useCallback(
    (id: string, x: number, y: number, transient: boolean) => {
      if (!id) return
      dispatch({ type: 'planet/move', id, x, y, transient })
    },
    [dispatch],
  )

  const onConnect = useCallback(
    (source: string, target: string) => {
      dispatch({ type: 'route/add', source, target, kind: connectKind })
    },
    [dispatch, connectKind],
  )

  const onRemovePlanets = useCallback(
    (ids: string[]) => {
      for (const id of ids) dispatch({ type: 'planet/remove', id })
    },
    [dispatch],
  )

  const onRemoveRoutes = useCallback(
    (ids: string[]) => {
      for (const id of ids) dispatch({ type: 'route/remove', id })
    },
    [dispatch],
  )

  const onViewportChange = useCallback(
    (viewport: { x: number; y: number; zoom: number }) => {
      if (!space) return
      dispatch({ type: 'space/setViewport', id: space.id, viewport })
    },
    [dispatch, space],
  )

  const addInstance = useCallback(
    (agent: (typeof productAgentIds)[number]) => {
      dispatch({ type: 'planet/add', agent, name: AGENT_DISPLAY_NAMES[agent] })
    },
    [dispatch],
  )

  const layout = useCallback(() => {
    if (!space) return
    const placements = autoLayout(space)
    dispatch({ type: 'planet/layout', positions: placements })
    report('已按依赖关系重新排列，手动调整会在下次布局前保留。')
  }, [dispatch, report, space])

  const focusSelected = useCallback(() => {
    if (!runtime.selectedPlanetId) return
    setFocusRequest((current) => ({ id: runtime.selectedPlanetId!, nonce: (current?.nonce ?? 0) + 1 }))
  }, [runtime.selectedPlanetId])

  if (!space) {
    return (
      <div className="universe universe-empty">
        <p>还没有协作空间。</p>
        <button
          tabIndex={0}
          type="button"
          className="uni-button is-primary"
          onClick={() => dispatch({ type: 'space/create', name: '新建空间', projectId })}
        >
          新建空间
        </button>
      </div>
    )
  }

  return (
    <div className={'universe' + (mode === 'fixture' ? ' is-demo' : '')}>
      <header className="universe-bar">
        <SpaceManager
          runtime={runtime}
          projectId={projectId}
          onActivate={(id) => dispatch({ type: 'space/activate', id })}
          onCreate={(name) => dispatch({ type: 'space/create', name, projectId })}
          onRename={(id, name) => dispatch({ type: 'space/rename', id, name })}
          onCopy={(id) => dispatch({ type: 'space/copy', id })}
          onArchive={(id, archived) => dispatch({ type: 'space/archive', id, archived })}
          onRemove={(id) => dispatch({ type: 'space/remove', id })}
        />
        <div className="universe-tools">
          {productAgentIds.map((agent) => (
            <button
              key={agent}
              tabIndex={0}
              type="button"
              className="uni-button"
              onClick={() => addInstance(agent)}
              title={'添加 ' + AGENT_DISPLAY_NAMES[agent] + ' 实例'}
            >
              {AGENT_DISPLAY_NAMES[agent]}
            </button>
          ))}
          <span className="universe-sep" />
          <span className="universe-label">连线</span>
          {CONNECT_KINDS.map((item) => (
            <button
              key={item.kind}
              tabIndex={0}
              type="button"
              className="uni-button is-toggle"
                aria-pressed={connectKind === item.kind}
                onClick={() => setConnectKind(item.kind)}
            >
              {item.label}
            </button>
          ))}
          <span className="universe-sep" />
          <button tabIndex={0} type="button" className="uni-button" onClick={layout}>
            自动布局
          </button>
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => setNonce((value) => value + 1)}
            title="重新读取宿主状态"
          >
            刷新状态
          </button>
          <button tabIndex={0} type="button" className="uni-button" onClick={focusSelected}>
            聚焦
          </button>
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => dispatch({ type: 'undo' })}
            disabled={runtime.past.length === 0}
          >
            撤销
          </button>
          <button
            tabIndex={0}
            type="button"
            className="uni-button"
            onClick={() => dispatch({ type: 'redo' })}
            disabled={runtime.future.length === 0}
          >
            重做
          </button>
        </div>
      </header>
      {notice && (
        <p className="universe-notice" role="status">
          {notice}
        </p>
      )}
      {note && (
        <p className="universe-note" role="note">
          {note}
        </p>
      )}
      <div className="universe-main">
        <SpaceCanvas
          key={space.id}
          space={space}
          statuses={statuses}
          routeStatuses={routeStatuses}
          selectedPlanetId={runtime.selectedPlanetId}
          selectedRouteId={runtime.selectedRouteId}
          connectKind={connectKind}
          reducedMotion={reducedMotion}
          focusRequest={focusRequest}
          onGestureStart={() => dispatch({ type: 'history/checkpoint' })}
          onSelectPlanet={onSelectPlanet}
          onSelectRoute={onSelectRoute}
          onMovePlanet={onMovePlanet}
          onConnect={onConnect}
          onRemovePlanets={onRemovePlanets}
          onRemoveRoutes={onRemoveRoutes}
          onViewportChange={onViewportChange}
        />
        <Inspector
          runtime={runtime}
          space={space}
          statuses={statuses}
          routeStatuses={routeStatuses}
          onOpenSession={onOpenSession}
          onRenamePlanet={(id, name) => dispatch({ type: 'planet/update', id, patch: { name } })}
          onSetRole={(id, role) => dispatch({ type: 'planet/update', id, patch: { role } })}
          onSetGoal={(id, goal) => dispatch({ type: 'planet/update', id, patch: { goal } })}
          onRemovePlanet={(id) => dispatch({ type: 'planet/remove', id })}
          onRemoveRoute={(id) => dispatch({ type: 'route/remove', id })}
        />
      </div>
      <footer className="universe-foot">
        <span>{projectName ?? '未绑定项目'}</span>
        <span>实例 {space.planets.length} · 连线 {space.routes.length}</span>
      </footer>
    </div>
  )
}

export default UniverseView
