// The free canvas of one space.
//
// React Flow provides the interaction: dragging, panning, zooming, selecting
// and connecting. The space stays the only source of truth, so every change
// on the canvas is written back into the document.

import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type EdgeChangeset,
  type NodeChangeset,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { UniversePlanetNode, planetNodeData, type UniverseFlowNode } from './Planet'
import { UniverseRouteEdge, routeEdgeData, type UniverseFlowEdge } from './Route'
import { PLANET_SIZE } from './layout'
import type { PlanetStatus, RouteKind, RouteStatus, Space, Viewport } from './model.ts'

const nodeTypes = { universePlanet: UniversePlanetNode }
const edgeTypes = { universeRoute: UniverseRouteEdge }

export type SpaceCanvasProps = {
  space: Space
  statuses: Record<string, PlanetStatus>
  routeStatuses: Record<string, RouteStatus>
  selectedPlanetId: string | null
  selectedRouteId: string | null
  connectKind: RouteKind
  reducedMotion: boolean
  focusRequest: { id: string; nonce: number } | null
  onGestureStart: () => void
  onSelectPlanet: (id: string | null) => void
  onSelectRoute: (id: string | null) => void
  onMovePlanet: (id: string, x: number, y: number, transient: boolean) => void
  onConnect: (source: string, target: string) => void
  onRemovePlanets: (ids: string[]) => void
  onRemoveRoutes: (ids: string[]) => void
  onViewportChange: (viewport: Viewport) => void
}

function CanvasInner({
  space,
  statuses,
  routeStatuses,
  selectedPlanetId,
  selectedRouteId,
  focusRequest,
  onGestureStart,
  onSelectPlanet,
  onSelectRoute,
  onMovePlanet,
  onConnect,
  onRemovePlanets,
  onRemoveRoutes,
  onViewportChange,
}: SpaceCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<UniverseFlowNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<UniverseFlowEdge>([])
  const flow = useReactFlow()
  const focusSeen = useRef(0)

  // The nodes follow the space. An instance keeps its identity while the
  // space is rebuilt, so a running session stays attached to its instance.
  useEffect(() => {
    setNodes((current) => {
      const byId = new Map(current.map((node) => [node.id, node]))
      return space.planets.map((planet) => {
        const status = statuses[planet.id] ?? 'unlinked'
        const selected = planet.id === selectedPlanetId
        const existing = byId.get(planet.id)
        if (existing) {
          const sameData = existing.data.planet === planet && existing.data.status === status
          const samePlace = existing.position.x === planet.x && existing.position.y === planet.y
          if (sameData && samePlace && existing.selected === selected) return existing
          return {
            ...existing,
            position: { x: planet.x, y: planet.y },
            data: sameData ? existing.data : planetNodeData(planet, status),
            selected,
          }
        }
        return {
          id: planet.id,
          type: 'universePlanet' as const,
          position: { x: planet.x, y: planet.y },
          data: planetNodeData(planet, status),
          selected,
        }
      })
    })
  }, [space.planets, statuses, selectedPlanetId])

  useEffect(() => {
    setEdges((current) => {
      const byId = new Map(current.map((edge) => [edge.id, edge]))
      return space.routes.map((route) => {
        const status = routeStatuses[route.id] ?? 'planned'
        const label = route.label ?? ''
        const selected = route.id === selectedRouteId
        const existing = byId.get(route.id)
        if (existing) {
          const sameData = existing.data?.route === route && existing.data?.status === status
          if (sameData && existing.selected === selected) return existing
          return {
            ...existing,
            selected,
            data: sameData ? existing.data : routeEdgeData(route, status, label),
          }
        }
        return {
          id: route.id,
          type: 'universeRoute' as const,
          source: route.sourcePlanetId,
          target: route.targetPlanetId,
          selected,
          data: routeEdgeData(route, status, label),
        }
      })
    })
  }, [space.routes, routeStatuses, selectedRouteId])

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

  // A focus request centres one instance without changing the layout.
  useEffect(() => {
    if (!focusRequest || focusRequest.nonce === focusSeen.current) return
    focusSeen.current = focusRequest.nonce
    const node = flow.getNode(focusRequest.id)
    if (!node) return
    void flow.setCenter(node.position.x + PLANET_SIZE / 2, node.position.y + PLANET_SIZE / 2, {
      zoom: 1,
      duration: 320,
    })
  }, [focusRequest, flow])

  const markers = useMemo(
    () => (
      <svg className="uni-markers" aria-hidden="true" focusable="false">
        <defs>
          <marker id="uni-arrow-dependency" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--lr-status-running-fg)" />
          </marker>
          <marker id="uni-arrow-handoff" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--lr-color-brand-violet)" />
          </marker>
          <marker id="uni-arrow-reference" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--lr-border-strong)" />
          </marker>
        </defs>
      </svg>
    ),
    [],
  )

  return (
    <div className="uni-canvas" role="region" aria-label="协作空间画布">
      {markers}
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
          onSelectPlanet(null)
          onSelectRoute(null)
        }}
        onNodeDragStart={onGestureStart}
        onMoveEnd={(_, viewport) => onViewportChange(viewport)}
        defaultViewport={space.viewport}
        minZoom={0.25}
        maxZoom={2.2}
        nodesDraggable
        nodesConnectable
        elementsSelectable
        deleteKeyCode={['Backspace', 'Delete']}
        nodeDragThreshold={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={28} size={1} color="var(--lr-border-subtle)" />
        <Controls showInteractive={false} />
      </ReactFlow>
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
