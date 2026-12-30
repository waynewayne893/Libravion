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
import { CommandCenter } from './CommandCenter'
import { Constellation } from './Constellation'
import { autoLayout } from './layout.ts'
import { activeSpace, createUniverseStore, type UniverseStore } from './store.ts'
import type { PlanetStatus, RouteKind, RouteStatus, UniverseDocument } from './model.ts'
import { createFixtureAdapter } from './adapters/fixture.ts'
import type { UniverseAdapter, WorkflowSummary } from './adapters/workflow.ts'
import type { WorkflowNodeProjection } from './adapters/workflowProjection.ts'
import {
  loadUniverse,
  saveUniverse,
  type UniverseLoadResult,
  type UniverseStorage,
} from './persistence.ts'
import type { SharedContextProjection } from './sharedContext.ts'
import {
  constellationFromSpace,
  loadConstellations,
  parseConstellation,
  saveConstellations,
  serializeConstellation,
  type ConstellationTemplate,
} from './templates.ts'
import './universe.css'

export type UniverseViewProps = {
  projectId: number | null
  projectName?: string | null
  // A host may hand in its own store. Then the host owns the lifecycle and
  // this surface never writes to the local store.
  store?: UniverseStore
  // The initial layout, used when the local store holds nothing yet.
  document?: UniverseDocument
  adapter?: UniverseAdapter
  // The local layout store. Without it nothing is written to disk.
  storage?: UniverseStorage | null
  reducedMotion?: boolean
  // A host may place the space in a narrow pane even when the window is wide.
  narrow?: boolean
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
  storage,
  reducedMotion = false,
  narrow = false,
  onOpenSession,
  onNotice,
}: UniverseViewProps) {
  // The local store is read once, before the first paint. A damaged record
  // is reported and repaired by the recovery of the module, never guessed.
  const [boot] = useState(() => {
    if (providedStore) return { store: providedStore, load: null as UniverseLoadResult | null }
    if (storage) {
      const load = loadUniverse(storage)
      const initial =
        load.document.spaces.length > 0 ? load.document : (document ?? load.document)
      return { store: createUniverseStore(initial), load }
    }
    return { store: createUniverseStore(document), load: null as UniverseLoadResult | null }
  })
  const store = boot.store
  const runtime = useSyncExternalStore(store.subscribe, store.getState, store.getState)
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'failed' | 'restored'>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)

  // A layout that came from the local store is named as such, so the surface
  // never claims a save that did not happen in this session.
  useEffect(() => {
    if (boot.load && boot.load.status === 'loaded') setSaveState('restored')
  }, [boot.load])
  const space = activeSpace(runtime)
  const [statuses, setStatuses] = useState<Record<string, PlanetStatus>>({})
  const [routeStatuses, setRouteStatuses] = useState<Record<string, RouteStatus>>({})
  const [context, setContext] = useState<SharedContextProjection | null>(null)
  const [nodes, setNodes] = useState<Record<string, WorkflowNodeProjection>>({})
  const [flows, setFlows] = useState<WorkflowSummary[]>([])
  const [templates, setTemplates] = useState<ConstellationTemplate[]>([])
  const [panel, setPanel] = useState<'inspector' | 'command' | 'constellation'>('inspector')
  const [mode, setMode] = useState<'live' | 'fixture'>('live')
  const [note, setNote] = useState<string | null>(null)
  const [connectKind, setConnectKind] = useState<RouteKind>('handoff')
  const [focusRequest, setFocusRequest] = useState<{ id: string; nonce: number } | null>(null)
  const [notice, setNotice] = useState('')
  const [nonce, setNonce] = useState(0)

  const reader = useMemo(() => adapter ?? createFixtureAdapter(), [adapter])

  // The templates of the local store. They are shapes, never a run.
  useEffect(() => {
    if (!storage || providedStore) return
    const loaded = loadConstellations(storage)
    setTemplates(loaded.templates)
    if (loaded.issues.length > 0) report(loaded.issues[0]!)
  }, [storage, providedStore, nonce])

  // The workflows of the project a space may be bound to. The list is read
  // from the host; a list that cannot be read is an empty list.
  useEffect(() => {
    let stale = false
    if (!reader.flows || projectId === null) {
      setFlows([])
      return
    }
    void reader.flows(projectId).then((list) => {
      if (!stale) setFlows(list)
    })
    return () => {
      stale = true
    }
  }, [reader, projectId, nonce])

  // The layout is written back with a version number. Only the layout is
  // stored: a run state never reaches the disk, it is always projected.
  useEffect(() => {
    if (!storage || providedStore) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let written: UniverseDocument | null = null
    const write = () => {
      const current = store.getState().document
      if (current === written) return
      written = current
      const result = saveUniverse(storage, current)
      setSaveState(result.ok ? 'saved' : 'failed')
      setSaveError(result.error)
    }
    const schedule = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(write, 250)
    }
    const flush = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      write()
    }
    // A layout that was never touched is still worth keeping.
    if (!boot.load || boot.load.status === 'empty') write()
    const unsubscribe = store.subscribe(schedule)
    window.addEventListener('pagehide', flush)
    return () => {
      unsubscribe()
      if (timer !== null) clearTimeout(timer)
      window.removeEventListener('pagehide', flush)
    }
  }, [storage, providedStore, store, boot.load])

  // The observed state is projected, never stored in the space.
  useEffect(() => {
    let stale = false
    if (!space) {
      setStatuses({})
      setRouteStatuses({})
      setContext(null)
      setNodes({})
      return
    }
    void reader.project(space, projectId).then((projection) => {
      if (stale) return
      setStatuses(projection.planets)
      setRouteStatuses(projection.routes)
      setMode(projection.mode)
      setNote(projection.note)
      setContext(projection.context ?? null)
      setNodes(projection.nodes ?? {})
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

  // The templates are saved next to the layout, under their own key and
  // their own format version.
  const writeTemplates = useCallback(
    (next: ConstellationTemplate[]) => {
      setTemplates(next)
      if (!storage || providedStore) return
      const result = saveConstellations(storage, next)
      if (!result.ok) report(result.error ?? '模板保存失败。')
    },
    [storage, providedStore, report],
  )

  const saveTemplate = useCallback(
    (name: string, description: string) => {
      if (!space) return
      const label = name.trim() || space.name
      const template = constellationFromSpace(
        space,
        'constellation-' + Date.now(),
        description.trim(),
      )
      template.name = label
      writeTemplates(templates.concat(template))
      report('已把「' + label + '」保存为模板。')
    },
    [space, templates, writeTemplates, report],
  )

  const deleteTemplate = useCallback(
    (id: string) => {
      writeTemplates(templates.filter((template) => template.id !== id))
      report('模板已删除。')
    },
    [templates, writeTemplates, report],
  )

  const createFromTemplate = useCallback(
    (template: ConstellationTemplate) => {
      dispatch({ type: 'space/fromTemplate', template, projectId })
      report('已用「' + template.name + '」新建空间。')
    },
    [dispatch, projectId, report],
  )

  const replaceWithTemplate = useCallback(
    (template: ConstellationTemplate) => {
      dispatch({ type: 'space/replaceTemplate', template })
      report('已用「' + template.name + '」替换当前空间。')
    },
    [dispatch, report],
  )

  const importTemplate = useCallback(
    (text: string) => {
      let raw: unknown = null
      try {
        raw = JSON.parse(text)
      } catch {
        report('模板内容不是有效的 JSON，未导入。')
        return
      }
      const parsed = parseConstellation(raw)
      if (!parsed.template) {
        report(parsed.issues[0] ?? '模板无法导入。')
        return
      }
      writeTemplates(templates.concat(parsed.template))
      report(
        parsed.issues.length > 0
          ? '模板已导入，' + parsed.issues.length + ' 处已修复：' + parsed.issues[0]
          : '模板「' + parsed.template.name + '」已导入。',
      )
    },
    [templates, writeTemplates, report],
  )

  const exportTemplate = useCallback(
    (template: ConstellationTemplate) => {
      report('已把「' + template.name + '」导出到下方文本框，可直接复制。')
      return serializeConstellation(template)
    },
    [report],
  )

  const focusSelected = useCallback(() => {
    if (!runtime.selectedPlanetId) return
    setFocusRequest((current) => ({ id: runtime.selectedPlanetId!, nonce: (current?.nonce ?? 0) + 1 }))
  }, [runtime.selectedPlanetId])

  // The command center points at an instance: it selects it and brings the
  // canvas to it.
  const focusPlanet = useCallback(
    (planetId: string) => {
      dispatch({ type: 'select/planet', id: planetId })
      setFocusRequest((current) => ({ id: planetId, nonce: (current?.nonce ?? 0) + 1 }))
    },
    [dispatch],
  )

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
    <div
      className={
        'universe' +
        (mode === 'fixture' ? ' is-demo' : '') +
        (narrow ? ' is-narrow' : '')
      }
    >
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
          {storage && !providedStore && (
            <span className="universe-save" data-state={saveState}>
              {saveState === 'failed'
                ? '保存失败'
                : saveState === 'saved'
                  ? '布局已保存'
                  : saveState === 'restored'
                    ? '已恢复本地布局'
                    : '尚未保存'}
            </span>
          )}
          <span className="universe-sep" />
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-toggle"
            aria-pressed={panel === 'inspector'}
            onClick={() => setPanel('inspector')}
          >
            详情
          </button>
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-toggle"
            aria-pressed={panel === 'command'}
            onClick={() => setPanel('command')}
          >
            指挥中心
          </button>
          <button
            tabIndex={0}
            type="button"
            className="uni-button is-toggle"
            aria-pressed={panel === 'constellation'}
            onClick={() => setPanel('constellation')}
          >
            星座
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
      {boot.load && boot.load.issues.length > 0 && (
        <p className="universe-note" role="note">
          {boot.load.status === 'refused'
            ? '本地空间未加载：' + boot.load.issues[0]!.message
            : '本地空间已恢复 ' + boot.load.issues.length + ' 处：' + boot.load.issues[0]!.message}
        </p>
      )}
      {saveError && (
        <p className="universe-notice" role="status">
          {saveError}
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
        {panel === 'constellation' ? (
          <Constellation
            space={space}
            templates={templates}
            onSaveTemplate={saveTemplate}
            onDeleteTemplate={deleteTemplate}
            onCreateFromTemplate={createFromTemplate}
            onReplaceWithTemplate={replaceWithTemplate}
            onImport={importTemplate}
            onExport={exportTemplate}
          />
        ) : panel === 'command' ? (
          <CommandCenter
            space={space}
            statuses={statuses}
            nodes={nodes}
            context={context}
            onOpenSession={onOpenSession}
            onFocus={focusPlanet}
          />
        ) : (
          <Inspector
            runtime={runtime}
            space={space}
            projectId={projectId}
            statuses={statuses}
            routeStatuses={routeStatuses}
            nodes={nodes}
            flows={flows}
            onOpenSession={onOpenSession}
            onBindWorkflow={(workflow) =>
              dispatch({ type: 'space/bindWorkflow', id: space.id, workflow })
            }
            onRenamePlanet={(id, name) => dispatch({ type: 'planet/update', id, patch: { name } })}
            onSetRole={(id, role) => dispatch({ type: 'planet/update', id, patch: { role } })}
            onSetGoal={(id, goal) => dispatch({ type: 'planet/update', id, patch: { goal } })}
            onRemovePlanet={(id) => dispatch({ type: 'planet/remove', id })}
            onRemoveRoute={(id) => dispatch({ type: 'route/remove', id })}
          />
        )}
      </div>
      <footer className="universe-foot">
        <span>{projectName ?? '未绑定项目'}</span>
        <span>实例 {space.planets.length} · 连线 {space.routes.length}</span>
      </footer>
    </div>
  )
}

export default UniverseView
