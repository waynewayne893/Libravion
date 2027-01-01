// The free canvas of one space.
//
// React Flow provides the interaction: dragging, panning, zooming, selecting
// and connecting. The space stays the only source of truth, so every change
// on the canvas is written back into the document. The ghost of a proposal
// is a picture on top of the canvas and never reaches the document.

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react'
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Connection,
  type EdgeChangeset,
  type NodeChangeset,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { UniversePlanetNode, planetNodeData, type UniverseFlowNode } from './Planet'
import { UniverseRouteEdge, UniverseRouteMarkers, routeEdgeData, type UniverseFlowEdge } from './Route'
import { GhostPreview } from './GhostPreview'
import { PLANET_HEIGHT, PLANET_WIDTH } from './layout'
import { hasSelection, relatedIds, routeAnchors } from './routing'
import { POD_HEIGHT, POD_WIDTH, type GhostDrawing } from './spatial.ts'
import { isRuntimeRoute, podSessionBound, podSummary } from './podView.ts'
import type { PlanetDetails } from './adapters/workflow.ts'
import type { WorkflowNodeProjection } from './adapters/workflowProjection.ts'
import type { Planet, PlanetStatus, RouteKind, RouteStatus, Space, Viewport } from './model.ts'

const nodeTypes = { universePlanet: UniversePlanetNode }
const edgeTypes = { universeRoute: UniverseRouteEdge }

// Semantic zoom: the canvas tells the stylesheet how close it is read, so the
// detail can come and go without a re-render of every instance.
function ZoomLevel({ target }: { target: RefObject<HTMLDivElement | null> }) {
  const { zoom } = useViewport()
  useEffect(() => {
    const node = target.current
    if (!node) return
    node.dataset.zoom = zoom < 0.55 ? 'far' : zoom < 1 ? 'mid' : 'near'
  }, [zoom, target])
  return null
}

export type SpaceCanvasProps = {
  space: Space
  statuses: Record<string, PlanetStatus>
  routeStatuses: Record<string, RouteStatus>
  selectedPlanetId: string | null
  selectedRouteId: string | null
  connectKind: RouteKind
  reducedMotion: boolean
  // The run view observes the space: the instances stay where they are and
  // no new relation can be drawn.
  editable: boolean
  // A space that is not on screen stops its animations.
  backgrounded: boolean
  focusRequest: { id: string; nonce: number } | null
  // What the host reported about every instance.
  details: Record<string, PlanetDetails>
  // The workflow nodes the host reported, keyed by the instance.
  workflowNodes: Record<string, WorkflowNodeProjection>
  // The shape of a proposal, drawn over the canvas as a ghost.
  ghost: GhostDrawing | null
  onGestureStart: () => void
  onSelectPlanet: (id: string | null) => void
  onSelectRoute: (id: string | null) => void
  onMovePlanet: (id: string, x: number, y: number, transient: boolean) => void
  onConnect: (source: string, target: string) => void
  onRemovePlanets: (ids: string[]) => void
  onRemoveRoutes: (ids: string[]) => void
  onCopyPlanet: (id: string) => void
  onFocusPlanet: (id: string) => void
  onViewportChange: (viewport: Viewport) => void
}

function CanvasInner({
  space,
  statuses,
  routeStatuses,
  selectedPlanetId,
  selectedRouteId,
  reducedMotion,
  editable,
  backgrounded,
  focusRequest,
  details,
  workflowNodes,
  ghost,
  onGestureStart,
  onSelectPlanet,
  onSelectRoute,
  onMovePlanet,
  onConnect,
  onRemovePlanets,
  onRemoveRoutes,
  onCopyPlanet,
  onFocusPlanet,
  onViewportChange,
}: SpaceCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<UniverseFlowNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<UniverseFlowEdge>([])
  // What the selection keeps lit. The set is a view calculation: it never
  // reaches the space or the local store.
  const dimming = hasSelection(selectedPlanetId, selectedRouteId)
  const related = useMemo(
    () => relatedIds(space, selectedPlanetId, selectedRouteId),
    [space, selectedPlanetId, selectedRouteId],
  )
  const flow = useReactFlow()
  const focusSeen = useRef(0)
  const canvasRef = useRef<HTMLDivElement>(null)
  // The shortcut menu of an instance: it opens where the pointer is.
  const [menu, setMenu] = useState<{ x: number; y: number; planetId: string } | null>(null)
  // A move the canvas made on its own is not a view the reader chose, so it
  // is never written back as one.
  const programmaticMove = useRef(false)
  const programmaticTimer = useRef<number | null>(null)
  const fitted = useRef(false)

  // The one line of the card: the last thing that happened to this
  // instance, or its goal when nothing happened yet. An event of another
  // instance never lands on this card.
  const summaryOf = useCallback(
    (planet: Planet, status: PlanetStatus) =>
      podSummary({
        status,
        goal: workflowNodes[planet.id]?.title ?? planet.goal,
        // The ledger panel lists newest first. podSummary reads the last
        // event in chronological order, so give it just the latest one.
        events: details[planet.id]?.events.slice(0, 1) ?? [],
      }),
    [details, workflowNodes],
  )

  // The nodes follow the space. An instance keeps its identity while the
  // space is rebuilt, so a running session stays attached to its instance.
  useEffect(() => {
    setNodes((current) => {
      const byId = new Map(current.map((node) => [node.id, node]))
      return space.planets.map((planet) => {
        const status = statuses[planet.id] ?? 'unlinked'
        const selected = planet.id === selectedPlanetId
        const dimmed = dimming && !related.has(planet.id)
        const summary = summaryOf(planet, status)
        // The session the host observed is the truth: the space may still
        // remember a binding that the host does not report any more.
        const observed = workflowNodes[planet.id]
        const bound = space.workflow ? !!observed?.sessionId : podSessionBound(planet, observed)
        const model = observed?.execution?.model
        const phase = observed?.execution?.phase
        // The state of the node behind the instance: the projection says an
        // unobserved run is unknown, the view says it is in flight.
        const nodeState = observed?.state
        // The host reported an execution for this run, or it did not.
        const executionObserved = !!observed?.execution
        const existing = byId.get(planet.id)
        if (existing) {
          const sameData =
            existing.data.planet === planet &&
            existing.data.status === status &&
            existing.data.editable === editable &&
            existing.data.dimmed === dimmed &&
            existing.data.summary === summary &&
            existing.data.bound === bound &&
            existing.data.phase === phase &&
            existing.data.executionObserved === executionObserved &&
            existing.data.nodeState === nodeState &&
            existing.data.model === model
          const samePlace = existing.position.x === planet.x && existing.position.y === planet.y
          if (sameData && samePlace && existing.selected === selected) return existing
          return {
            ...existing,
            position: { x: planet.x, y: planet.y },
            data: sameData ? existing.data : planetNodeData(planet, status, editable, dimmed, summary, bound, model, phase, executionObserved, nodeState),
            selected,
          }
        }
        return {
          id: planet.id,
          type: 'universePlanet' as const,
          position: { x: planet.x, y: planet.y },
          style: { width: POD_WIDTH, height: POD_HEIGHT },
          data: planetNodeData(planet, status, editable, dimmed, summary, bound, model, phase, executionObserved, nodeState),
          selected,
        }
      })
    })
  }, [space.planets, space.workflow, statuses, selectedPlanetId, editable, dimming, related, summaryOf, workflowNodes])

  useEffect(() => {
    setEdges((current) => {
      const byId = new Map(current.map((edge) => [edge.id, edge]))
      return space.routes.map((route) => {
        const status = routeStatuses[route.id] ?? 'planned'
        const label = route.label ?? ''
        const selected = route.id === selectedRouteId
        const dimmed = dimming && !related.has(route.id)
        // The relation takes the short way between the two instances: it
        // leaves through the side that faces the other one, so it never
        // crosses the card of an instance.
        const source = space.planets.find(planet => planet.id === route.sourcePlanetId)
        const target = space.planets.find(planet => planet.id === route.targetPlanetId)
        const anchors = source && target ? routeAnchors(source, target) : null
        // Every anchor carries both roles, so the edge names the side it
        // leaves from and the side it enters through.
        const sourceHandle = anchors ? anchors.source + '-source' : null
        const targetHandle = anchors ? anchors.target + '-target' : null
        // The core decides which relation carries the run: a line that only
        // shows where an instance stands is projected as planned.
        const runtime = isRuntimeRoute(status, route.kind)
        const existing = byId.get(route.id)
        if (existing) {
          const sameData =
            existing.data?.route === route &&
            existing.data?.status === status &&
            existing.data?.dimmed === dimmed
          const sameHandles =
            existing.sourceHandle === sourceHandle && existing.targetHandle === targetHandle
          const sameRuntime = existing.data?.runtime === runtime
          if (sameData && sameHandles && sameRuntime && existing.selected === selected) return existing
          return {
            ...existing,
            sourceHandle,
            targetHandle,
            selected,
            data: sameData && sameRuntime ? existing.data : routeEdgeData(route, status, label, dimmed, runtime),
          }
        }
        return {
          id: route.id,
          type: 'universeRoute' as const,
          source: route.sourcePlanetId,
          target: route.targetPlanetId,
          sourceHandle,
          targetHandle,
          selected,
          data: routeEdgeData(route, status, label, dimmed, runtime),
        }
      })
    })
  }, [space.routes, routeStatuses, selectedRouteId, dimming, related])

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<UniverseFlowNode>) => {
      onNodesChange(changes)
      for (const change of changes.toArray()) {
        if (change.type === 'position' && change.position)
          onMovePlanet(change.id, change.position.x, change.position.y, true)
        else if (change.type === 'select') onSelectPlanet(change.selected ? change.id : null)
        else if (change.type === 'remove') onRemovePlanets([change.id])
      }
    },
    [onNodesChange, onMovePlanet, onSelectPlanet, onRemovePlanets],
  )

  const handleEdgesChange = useCallback(
    (changes: EdgeChangeset<UniverseFlowEdge>) => {
      onEdgesChange(changes)
      for (const change of changes.toArray()) {
        if (change.type === 'select') onSelectRoute(change.selected ? change.id : null)
        else if (change.type === 'remove') onRemoveRoutes([change.id])
      }
    },
    [onEdgesChange, onSelectRoute, onRemoveRoutes],
  )

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (connection.source !== connection.target) onConnect(connection.source, connection.target)
    },
    [onConnect],
  )

  // The shortcut menu opens on the instance under the pointer. The canvas
  // carries the identifier of the instance, so the menu needs no extra
  // bookkeeping.
  const handleContextMenu = useCallback((event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    const target = event.target as HTMLElement | null
    const holder = target?.closest?.('[data-planet]') as HTMLElement | null
    const planetId = holder?.dataset.planet ?? null
    if (!planetId) {
      setMenu(null)
      return
    }
    const bounds = canvasRef.current?.getBoundingClientRect()
    setMenu({
      x: event.clientX - (bounds?.left ?? 0),
      y: event.clientY - (bounds?.top ?? 0),
      planetId,
    })
  }, [])

  // The first look at a space is framed by the canvas itself: the reader
  // never has to hunt for the instances in a corner of the board. A view
  // the reader chose is never overwritten.
  useEffect(() => {
    if (fitted.current) return
    if (nodes.length === 0) return
    const viewport = space.viewport
    const untouched = viewport.x === 0 && viewport.y === 0 && viewport.zoom === 1
    if (!untouched) {
      fitted.current = true
      return
    }
    fitted.current = true
    programmaticMove.current = true
    if (programmaticTimer.current !== null) window.clearTimeout(programmaticTimer.current)
    programmaticTimer.current = window.setTimeout(() => {
      programmaticMove.current = false
    }, 800)
    const frame = window.requestAnimationFrame(() => {
      void flow.fitView({
        padding: 0.18,
        maxZoom: 1.05,
        duration: reducedMotion ? 0 : 320,
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [nodes.length, flow, reducedMotion, space.viewport])

  // Keep an untouched live layout framed when a drawer opens or the
  // window narrows. Never replace a viewport the user has moved.
  useEffect(() => {
    const canvas = canvasRef.current
    const { x, y, zoom } = space.viewport
    if (!space.workflow || !canvas || !nodes.length || x || y || zoom !== 1 || typeof ResizeObserver === 'undefined') return
    let width = canvas.clientWidth, height = canvas.clientHeight
    let timer = 0
    const observer = new ResizeObserver(() => {
      if (canvas.clientWidth === width && canvas.clientHeight === height) return
      width = canvas.clientWidth
      height = canvas.clientHeight
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!width || !height) return
        programmaticMove.current = true
        if (programmaticTimer.current !== null) window.clearTimeout(programmaticTimer.current)
        programmaticTimer.current = window.setTimeout(() => { programmaticMove.current = false }, 500)
        void flow.fitView({ padding: 0.18, maxZoom: 1.05, duration: 0 })
      }, 100)
    })
    observer.observe(canvas)
    return () => { observer.disconnect(); window.clearTimeout(timer) }
  }, [flow, nodes.length, space.workflow, space.viewport])

  // A focus request centres one instance without changing the layout. The
  // instance may not be on the canvas yet, so the request waits for it.
  useEffect(() => {
    if (!focusRequest || focusRequest.nonce === focusSeen.current) return
    const node = flow.getNode(focusRequest.id)
    if (!node) return
    focusSeen.current = focusRequest.nonce
    void flow.setCenter(
      node.position.x + PLANET_WIDTH / 2,
      node.position.y + PLANET_HEIGHT / 2,
      { zoom: 1, duration: reducedMotion ? 0 : 320 },
    )
  }, [focusRequest, flow, reducedMotion, nodes])

  // A move the canvas made on its own is not a view the reader chose.
  const handleMoveEnd = useCallback(
    (_event: unknown, viewport: Viewport) => {
      if (programmaticMove.current) {
        programmaticMove.current = false
        if (programmaticTimer.current !== null) {
          window.clearTimeout(programmaticTimer.current)
          programmaticTimer.current = null
        }
        return
      }
      onViewportChange(viewport)
    },
    [onViewportChange],
  )

  return (
    <div
      className={
        'uni-canvas' +
        (reducedMotion ? ' is-reduced-motion' : '') +
        (backgrounded ? ' is-background' : '') +
        // The ghost of a proposal stands over the space: the real pods
        // step back so the shape of the plan can be read.
        (ghost ? ' is-ghosting' : '')
      }
      ref={canvasRef}
      role="region"
      aria-label="协作空间画布"
      onContextMenu={handleContextMenu}
    >
      <ZoomLevel target={canvasRef} />
      <UniverseRouteMarkers />
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={handleConnect}
        onNodeClick={(_, node) => onSelectPlanet(node.id)}
        onEdgeClick={(_, edge) => onSelectRoute(edge.id)}
        onPaneClick={() => {
          setMenu(null)
          onSelectPlanet(null)
          onSelectRoute(null)
        }}
        onNodeDragStart={onGestureStart}
        onNodeDragStop={(_, node) => onSelectPlanet(node.id)}
        onMoveEnd={handleMoveEnd}
        defaultViewport={space.viewport}
        minZoom={0.25}
        maxZoom={2.2}
        nodesDraggable={editable}
        nodesConnectable={editable}
        elementsSelectable
        // The delete key is handled by the surface, so the space reacts
        // the same way whether the canvas or the panel has the focus.
        deleteKeyCode={null}
        nodeDragThreshold={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={32} size={1} color="var(--uni-dot)" />
        <Controls showInteractive={false} />
      </ReactFlow>
      {ghost && <GhostPreview drawing={ghost} />}
      {menu && (
        <div className="uni-context" role="menu" style={{ left: menu.x, top: menu.y }}>
          <button
            tabIndex={0}
            type="button"
            role="menuitem"
            onClick={() => {
              onFocusPlanet(menu.planetId)
              setMenu(null)
            }}
          >
            聚焦
          </button>
          <button
            tabIndex={0}
            type="button"
            role="menuitem"
            onClick={() => {
              onCopyPlanet(menu.planetId)
              setMenu(null)
            }}
          >
            复制实例
          </button>
          <button
            tabIndex={0}
            type="button"
            role="menuitem"
            onClick={() => {
              onRemovePlanets([menu.planetId])
              setMenu(null)
            }}
          >
            删除实例
          </button>
        </div>
      )}
    </div>
  )
}

export function SpaceCanvas(props: SpaceCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  )
}
