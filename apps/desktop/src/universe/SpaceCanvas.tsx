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
import { starNumber } from './spatial'
import { XRAY_HEIGHT, type XrayView } from './EnergyCard.tsx'
import { UniverseRouteEdge, UniverseRouteMarkers, routeEdgeData, type UniverseFlowEdge } from './Route'
import { GhostPreview } from './GhostPreview'
import { PLANET_HEIGHT, PLANET_WIDTH } from './layout'
import { hasSelection, relatedIds, routeAnchors } from './routing'
import { POD_HEIGHT, POD_WIDTH, type GhostDrawing } from './spatial.ts'
import { FRAME_MARGIN, frameSpace, isRuntimeRoute, podSessionBound, podSummary } from './podView.ts'
import type { PlanetDetails } from './adapters/workflow.ts'
import type { WorkflowNodeProjection } from './adapters/workflowProjection.ts'
import type { Planet, PlanetStatus, RouteKind, RouteStatus, Space, Viewport } from './model.ts'

const nodeTypes = { universePlanet: UniversePlanetNode }
const edgeTypes = { universeRoute: UniverseRouteEdge }

// The bounds of the drawn instances, in the coordinates of the flow. The
// framing measures these, so the view is framed by what is on screen and
// not by what the space remembers.
function contentBounds(
  planets: readonly { x: number; y: number }[],
  height: number,
) {
  if (!planets.length) return null
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const planet of planets) {
    left = Math.min(left, planet.x)
    top = Math.min(top, planet.y)
    right = Math.max(right, planet.x + POD_WIDTH)
    bottom = Math.max(bottom, planet.y + height)
  }
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

// Semantic zoom: the canvas tells the stylesheet how close it is read, so the
// detail can come and go without a re-render of every instance.
function ZoomLevel({
  target,
  onBand,
}: {
  target: RefObject<HTMLDivElement | null>
  onBand?: (band: 'far' | 'mid' | 'near') => void
}) {
  const { zoom } = useViewport()
  useEffect(() => {
    const node = target.current
    if (!node) return
    const band = zoom < 0.6 ? 'far' : zoom < 1 ? 'mid' : 'near'
    node.dataset.zoom = band
    if (onBand) onBand(band)
  }, [zoom, target, onBand])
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
  // The space is a reading right now: no card offers a write.
  locked: boolean
  // A space that is not on screen stops its animations.
  backgrounded: boolean
  focusRequest: { id: string; nonce: number; zoom?: number | undefined } | null
  // What the host reported about every instance.
  details: Record<string, PlanetDetails>
  // The workflow nodes the host reported, keyed by the instance.
  workflowNodes: Record<string, WorkflowNodeProjection>
  // The shape of a proposal, drawn over the canvas as a ghost.
  ghost: GhostDrawing | null
  // The perspective of the compute, per instance. It is read only.
  xray: Record<string, XrayView>
  // Whether the perspective is on the canvas right now.
  xrayOn: boolean
  // The room the floating controls need above and below the instances, so
  // the framing never puts a card under them.
  bands: { top: number; bottom: number; ready: boolean }
  onGestureStart: () => void
  // The reader moved the view by hand. The canvas that follows the run on
  // its own steps back when this happens.
  onGesture?: (() => void) | undefined
  onSelectPlanet: (id: string | null) => void
  onSelectRoute: (id: string | null) => void
  onMovePlanet: (id: string, x: number, y: number, transient: boolean) => void
  onConnect: (source: string, target: string) => void
  onRemovePlanets: (ids: string[]) => void
  onRemoveRoutes: (ids: string[]) => void
  onCopyPlanet: (id: string) => void
  onFocusPlanet: (id: string) => void
  onViewportChange: (viewport: Viewport) => void
  // The view the canvas shows, whoever made it. The run that follows the
  // space keeps the zoom the reader is looking at.
  onView?: ((viewport: Viewport) => void) | undefined
}

function CanvasInner({
  space,
  statuses,
  routeStatuses,
  selectedPlanetId,
  selectedRouteId,
  reducedMotion,
  editable,
  locked,
  backgrounded,
  focusRequest,
  details,
  workflowNodes,
  ghost,
  xray,
  xrayOn,
  bands,
  onGestureStart,
  onGesture,
  onSelectPlanet,
  onSelectRoute,
  onMovePlanet,
  onConnect,
  onRemovePlanets,
  onRemoveRoutes,
  onCopyPlanet,
  onFocusPlanet,
  onViewportChange,
  onView,
}: SpaceCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<UniverseFlowNode>([])
  // How close the board is read. The arcs of the relations are cut
  // further when the cores stand big.
  const [band, setBand] = useState<'far' | 'mid' | 'near'>('mid')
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
  // A move the canvas made on its own is not a view the reader chose, so
  // it is never written back as one. The zoom the canvas set is remembered,
  // so a move that ends on another zoom is the reader's.
  const programmaticMove = useRef(false)
  const ownZoom = useRef<number | null>(null)
  const programmaticTimer = useRef<number | null>(null)
  // The view the canvas shows right now, so the room of the floating
  // controls can be taken from it without replacing it.
  const lastView = useRef<Viewport | null>(null)
  // The room the controls took the last time, so the view is only moved
  // when that room really changed.
  const lastBands = useRef<{ top: number; bottom: number } | null>(null)
  // The shape of the instances the last time, so a card that grew (the
  // perspective of the compute) is framed again.
  const lastContent = useRef<string | null>(null)
  // A focus just set this view: the controls must not move it, and the
  // move of the focus is not a gesture of the reader.
  const focusMove = useRef(false)
  const focusView = useRef(false)
  const fitted = useRef(false)
  // The reader has chosen a view of the space by hand. A view the reader
  // chose is never replaced by a framing.
  const chosen = useRef(false)
  // The instances as they are drawn right now.
  const nodesRef = useRef<UniverseFlowNode[]>([])
  nodesRef.current = nodes
  // The bounds of the instances, measured from the space. The card grows by
  // the perspective of the compute while the x-ray is on, and the framing
  // follows it. The key is where the instances stand: a selection, a rename
  // or a new label does not move the view of the reader.
  const layoutKey = space.planets.map((planet) => planet.x + ':' + planet.y).join('|')
  const bounds = useMemo(
    () => contentBounds(space.planets, xrayOn ? POD_HEIGHT + XRAY_HEIGHT : POD_HEIGHT),
    [layoutKey, xrayOn],
  )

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
      // The number of an instance in the catalogue of its agent: the star
      // of the agent and the number of the instance among its stars.
      const catalogue = new Map<string, number>()
      for (const planet of space.planets) {
        catalogue.set(planet.agent, (catalogue.get(planet.agent) ?? 0) + 1)
      }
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
        // The card grows by the perspective of the compute while the x-ray is
        // on, so a card never lies on the one below it.
        const style = { width: POD_WIDTH, height: xrayOn ? POD_HEIGHT + XRAY_HEIGHT : POD_HEIGHT }
        const perspective = xrayOn ? xray[planet.id] ?? null : null
        const ordinal = catalogue.get(planet.agent) ?? 1
        const catalog = starNumber(planet.agent, ordinal)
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
            existing.data.locked === locked &&
            existing.data.xray === perspective &&
            existing.data.model === model &&
            existing.data.catalog === catalog
          const samePlace = existing.position.x === planet.x && existing.position.y === planet.y &&
            existing.style?.height === style.height
          if (sameData && samePlace && existing.selected === selected) return existing
          return {
            ...existing,
            position: { x: planet.x, y: planet.y },
            style,
            data: sameData ? existing.data : planetNodeData(planet, status, editable, dimmed, summary, bound, model, phase, executionObserved, nodeState, locked, perspective, ordinal),
            selected,
          }
        }
        return {
          id: planet.id,
          type: 'universePlanet' as const,
          position: { x: planet.x, y: planet.y },
          style,
          data: planetNodeData(planet, status, editable, dimmed, summary, bound, model, phase, executionObserved, nodeState, locked, perspective, ordinal),
          selected,
        }
      })
    })
  }, [space.planets, space.workflow, statuses, selectedPlanetId, editable, dimming, related, summaryOf, workflowNodes, locked, xray, xrayOn])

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
            existing.data?.dimmed === dimmed &&
            existing.data?.band === band
          const sameHandles =
            existing.sourceHandle === sourceHandle && existing.targetHandle === targetHandle
          const sameRuntime = existing.data?.runtime === runtime
          if (sameData && sameHandles && sameRuntime && existing.selected === selected) return existing
          return {
            ...existing,
            sourceHandle,
            targetHandle,
            selected,
            data: sameData && sameRuntime ? existing.data : routeEdgeData(route, status, label, dimmed, runtime, band),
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
          data: routeEdgeData(route, status, label, dimmed, runtime, band),
        }
      })
    })
  }, [space.routes, routeStatuses, selectedRouteId, dimming, related, band])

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

  // The view that frames the space. The margin and the bands of the
  // floating controls stay free, so a card never touches the edge of the
  // drawing area and never lies under the capsule or the dock.
  const frameTheSpace = useCallback(
    (animate: boolean) => {
      const canvas = canvasRef.current
      if (!canvas) return
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (!width || !height || !bounds) return
      const view = frameSpace({
        bounds,
        width,
        height,
        minZoom: 0.25,
        maxZoom: 1.05,
        top: bands.top,
        bottom: bands.bottom,
      })
      programmaticMove.current = true
      ownZoom.current = view.zoom
      // The canvas says that it framed the space, so a probe can tell a
      // framed space from one that was never framed.
      if (canvas.dataset) canvas.dataset.framed = '1'
      if (programmaticTimer.current !== null) window.clearTimeout(programmaticTimer.current)
      programmaticTimer.current = window.setTimeout(() => {
        programmaticMove.current = false
      }, 450)
      void flow.setCenter(view.centreX, view.centreY, {
        zoom: view.zoom,
        duration: animate && !reducedMotion ? 320 : 0,
      })
    },
    [bands.bottom, bands.top, bounds, flow, reducedMotion],
  )

  // Whether the instances are still inside the visible area. A space
  // whose instances fell out of it is framed again, so nothing is left under
  // the edge of the window or under the bar.
  const outsideTheView = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || !bounds) return false
    const view = lastView.current ?? space.viewport
    const left = bounds.x * view.zoom + view.x
    const top = bounds.y * view.zoom + view.y
    const right = left + bounds.width * view.zoom
    const bottom = top + bounds.height * view.zoom
    const box = canvas.getBoundingClientRect()
    const margin = FRAME_MARGIN
    return (
      left < box.left + margin ||
      top < box.top + margin ||
      right > box.right - margin ||
      bottom > box.bottom - margin
    )
  }, [bounds, space.viewport])

  // The first look at a space is framed by the canvas itself: the reader
  // never has to hunt for the instances in a corner of the board. A view
  // the reader chose is never overwritten.
  useEffect(() => {
    if (fitted.current) return
    if (nodes.length === 0) return
    // The room of the floating controls is measured first, so the space is
    // framed once and not framed again a moment later.
    if (!bands.ready) return
    const viewport = space.viewport
    const untouched = viewport.x === 0 && viewport.y === 0 && viewport.zoom === 1
    // The instances fell out of the visible area and the reader did not ask
    // for that view: the space is framed again.
    const fallen = outsideTheView() && !chosen.current
    if (!untouched && !fallen) {
      fitted.current = true
      return
    }
    fitted.current = true
    const frame = window.requestAnimationFrame(() => frameTheSpace(true))
    return () => window.cancelAnimationFrame(frame)
  }, [bands.ready, nodes.length, frameTheSpace, outsideTheView, space.viewport])

  // A space whose instances fell out of the visible area is framed again:
  // the reader must never find an instance under the edge of the window or
  // under the bar. A view the reader chose is left alone.
  useEffect(() => {
    if (!nodes.length || !bands.ready) return
    if (chosen.current) return
    if (!outsideTheView()) return
    const frame = window.requestAnimationFrame(() => frameTheSpace(false))
    return () => window.cancelAnimationFrame(frame)
  }, [bands.ready, bounds, frameTheSpace, nodes.length, outsideTheView, space.id, space.viewport])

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
      timer = window.setTimeout(() => frameTheSpace(false), 100)
    })
    observer.observe(canvas)
    return () => { observer.disconnect(); window.clearTimeout(timer) }
  }, [frameTheSpace, nodes.length, space.workflow, space.viewport])

  // The controls took or gave their room, and the cards grew by the
  // perspective of the compute. A space nobody has looked at yet is framed
  // again; a view the reader chose is kept, and the instances are moved
  // out of the way of the controls instead.
  const shiftClearOfTheControls = useCallback(() => {
    const canvas = canvasRef.current
    const view = lastView.current
    if (!canvas || !view || !bounds) return
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height) return
    const regionTop = FRAME_MARGIN + bands.top
    const regionBottom = height - FRAME_MARGIN - bands.bottom
    const contentTop = bounds.y * view.zoom + view.y
    const contentBottom = (bounds.y + bounds.height) * view.zoom + view.y
    // A focus just set this view: it is not moved.
    if (focusView.current) return
    let shift = 0
    // The title of a card is what the capsule must not cover, so the top of
    // the instances is aligned with the top of the room first.
    if (contentTop < regionTop) {
      shift = regionTop - contentTop
    } else if (contentBottom > regionBottom) {
      shift = regionBottom - contentBottom
    }
    // The instances stay on the canvas: the bottom may be cut off, the top
    // may not.
    if (contentTop + shift < 0) shift = -contentTop
    if (!shift) return
    const centreX = (width / 2 - view.x) / view.zoom
    const centreY = (height / 2 - view.y) / view.zoom
    programmaticMove.current = true
    ownZoom.current = view.zoom
    if (programmaticTimer.current !== null) window.clearTimeout(programmaticTimer.current)
    programmaticTimer.current = window.setTimeout(() => {
      programmaticMove.current = false
    }, 400)
    void flow.setCenter(centreX, centreY + shift / view.zoom, { zoom: view.zoom, duration: 0 })
  }, [bands.bottom, bands.top, bounds, flow])

  useEffect(() => {
    if (!fitted.current || !nodes.length || !bands.ready) return
    // The view is only moved when the controls really changed the room they
    // take, or when the instances themselves changed: a reader who moves the
    // view must not be pushed back.
    const contentKey = layoutKey + '|' + (xrayOn ? 'xray' : 'plain')
    const changed =
      !lastBands.current ||
      lastBands.current.top !== bands.top ||
      lastBands.current.bottom !== bands.bottom ||
      lastContent.current !== contentKey
    lastBands.current = { top: bands.top, bottom: bands.bottom }
    lastContent.current = contentKey
    if (!changed) return
    const viewport = space.viewport
    const untouched = viewport.x === 0 && viewport.y === 0 && viewport.zoom === 1
    if (!chosen.current && untouched) {
      frameTheSpace(false)
      return
    }
    shiftClearOfTheControls()
  }, [bands.bottom, bands.ready, bands.top, frameTheSpace, layoutKey, nodes.length, shiftClearOfTheControls, space.viewport, xrayOn])

  // A focus request centres one instance without changing the layout. The
  // instance may not be on the canvas yet, so the request waits for it.
  useEffect(() => {
    if (!focusRequest || focusRequest.nonce === focusSeen.current) return
    const node = flow.getNode(focusRequest.id)
    if (!node) return
    focusSeen.current = focusRequest.nonce
    // A focus is a view the reader (or the run that follows the space)
    // asked for: the framing leaves it alone from here on, and the move of
    // the focus is not a gesture of the reader.
    chosen.current = true
    focusMove.current = true
    focusView.current = true
    void flow.setCenter(
      node.position.x + PLANET_WIDTH / 2,
      node.position.y + PLANET_HEIGHT / 2,
      { zoom: focusRequest.zoom ?? 1, duration: reducedMotion ? 0 : 320 },
    )
  }, [focusRequest, flow, reducedMotion, nodes])

  // The reader moved the view by hand. The run that follows the space on
  // its own steps back, and the framing leaves the view alone.
  const handleGesture = useCallback(() => {
    chosen.current = true
    // The reader moved the view: the focus that was set before is no
    // longer a view the controls have to leave alone.
    focusView.current = false
    onGesture?.()
  }, [onGesture])

  // A move the canvas made on its own is not a view the reader chose.
  const handleMoveEnd = useCallback(
    (_event: unknown, viewport: Viewport) => {
      onView?.(viewport)
      lastView.current = viewport
      if (focusMove.current) {
        // The move of a focus is the one the reader (or the run that follows
        // the space) asked for: it is kept, but it is not a gesture.
        focusMove.current = false
        onViewportChange(viewport)
        return
      }
      if (programmaticMove.current) {
        programmaticMove.current = false
        if (programmaticTimer.current !== null) {
          window.clearTimeout(programmaticTimer.current)
          programmaticTimer.current = null
        }
        // A move that ends on another zoom than the one the canvas set is
        // the reader's own: it is written back as a view the reader chose.
        if (ownZoom.current !== null && Math.abs(ownZoom.current - viewport.zoom) < 0.001) return
      }
      onViewportChange(viewport)
      handleGesture()
    },
    [handleGesture, onViewportChange, onView],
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
      <ZoomLevel target={canvasRef} onBand={setBand} />
      <UniverseRouteMarkers />
      <DeepSpace />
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
        maxZoom={1.6}
        nodesDraggable={editable}
        nodesConnectable={editable}
        elementsSelectable
        // The delete key is handled by the surface, so the space reacts
        // the same way whether the canvas or the panel has the focus.
        deleteKeyCode={null}
        nodeDragThreshold={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant="lines" gap={160} size={1} color="var(--uni-grid)" />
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

// The micro stars of the deep space. They stand still in the sky and
// follow the drag at a quarter of its speed, so the board has a depth.
const STARS: readonly (readonly [number, number, number])[] = [
  [0.06, 0.14, 0.22], [0.15, 0.42, 0.14], [0.21, 0.78, 0.2], [0.28, 0.22, 0.12], [0.34, 0.61, 0.24],
  [0.41, 0.11, 0.18], [0.46, 0.85, 0.16], [0.53, 0.34, 0.25], [0.59, 0.71, 0.14], [0.64, 0.19, 0.22],
  [0.71, 0.48, 0.15], [0.76, 0.88, 0.2], [0.83, 0.27, 0.24], [0.89, 0.63, 0.13], [0.94, 0.15, 0.19],
  [0.11, 0.66, 0.15], [0.24, 0.08, 0.18], [0.38, 0.47, 0.12], [0.51, 0.92, 0.21], [0.67, 0.07, 0.16],
  [0.79, 0.74, 0.18], [0.91, 0.41, 0.22], [0.04, 0.89, 0.16], [0.44, 0.29, 0.13], [0.62, 0.56, 0.19],
]

function DeepSpace() {
  const ref = useRef<HTMLDivElement | null>(null)
  const stars = useRef<HTMLDivElement | null>(null)
  const painted = useRef({ w: 0, h: 0 })
  const { x, y } = useViewport()
  // The field of stars follows the drag at a quarter of its speed. The
  // place of the field is written outside of React, so a drag never
  // repaints the board.
  useEffect(() => {
    const el = stars.current
    if (!el) return
    el.style.backgroundPosition = x * 0.25 + 'px ' + y * 0.25 + 'px'
  }, [x, y])
  // Every star is one pixel, wherever the canvas is.
  useEffect(() => {
    const el = stars.current
    if (!el) return
    const paint = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      if (w === painted.current.w && h === painted.current.h) return
      painted.current = { w, h }
      const dots = STARS.map(([fx, fy, opacity]) =>
        '<rect x="' + (fx * w - 0.5).toFixed(2) + '" y="' + (fy * h - 0.5).toFixed(2) +
        '" width="1" height="1" fill="#D6DEFF" opacity="' + opacity + '"/>').join('')
      el.style.backgroundImage =
        'url("data:image/svg+xml,' +
        encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' + dots + '</svg>') +
        '")'
      el.style.backgroundSize = w + 'px ' + h + 'px'
    }
    paint()
    const observer = new ResizeObserver(paint)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <div className="uni-deep-space" ref={ref} aria-hidden="true">
      <div className="uni-stars" ref={stars} />
      <svg className="uni-equator" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path
          d="M 0 62 Q 52 28 100 44"
          fill="none"
          stroke="var(--uni-equator)"
          strokeWidth="1"
          strokeDasharray="4 6"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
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
