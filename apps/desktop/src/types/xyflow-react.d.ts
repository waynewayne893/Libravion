// Scoped ambient declaration for @xyflow/react@13.1.0 so TypeScript's
// exactOptionalPropertyTypes remains enabled globally without skipLibCheck.
// Covers the surface used by src/workflow/TopologyGraph.tsx and the interactive
// canvas of src/universe/SpaceCanvas.tsx.

declare module '@xyflow/react/dist/style.css' {}

declare module '@xyflow/react' {
  import type {
    ComponentType,
    CSSProperties,
    Dispatch,
    MouseEvent,
    ReactNode,
    SetStateAction,
    SVGAttributes,
  } from 'react'

  export const Position: {
    readonly Left: 'left'
    readonly Top: 'top'
    readonly Right: 'right'
    readonly Bottom: 'bottom'
  }
  export type Position = (typeof Position)[keyof typeof Position]

  export type XYPosition = { x: number; y: number }

  export type Viewport = { x: number; y: number; zoom: number }

  export type Node<Data extends Record<string, unknown> = Record<string, unknown>, NodeType extends string | undefined = string | undefined> = {
    id: string
    type?: NodeType | undefined
    position: XYPosition
    data: Data
    selected?: boolean | undefined
    dragging?: boolean | undefined
    draggable?: boolean | undefined
    selectable?: boolean | undefined
    connectable?: boolean | undefined
    deletable?: boolean | undefined
    hidden?: boolean | undefined
    sourcePosition?: Position | undefined
    targetPosition?: Position | undefined
    style?: CSSProperties | undefined
    className?: string | undefined
  }

  export type Edge<Data extends Record<string, unknown> = Record<string, unknown>> = {
    id: string
    source: string
    target: string
    type?: string | undefined
    animated?: boolean | undefined
    label?: ReactNode | undefined
    data?: Data | undefined
    style?: Record<string, string | number> | undefined
    selected?: boolean | undefined
    selectable?: boolean | undefined
    deletable?: boolean | undefined
    markerEnd?: string | undefined
    markerStart?: string | undefined
  }

  export type NodeProps<N extends Node<any, any> = Node> = {
    id: string
    data: N['data']
    type?: string | undefined
    selected?: boolean | undefined
    dragging?: boolean | undefined
    positionAbsoluteX?: number | undefined
    positionAbsoluteY?: number | undefined
    xPos?: number | undefined
    yPos?: number | undefined
  }

  export type EdgeProps<E extends Edge<any> = Edge> = {
    id: string
    source: string
    target: string
    type?: string | undefined
    sourceX: number
    sourceY: number
    targetX: number
    targetY: number
    sourcePosition?: Position | undefined
    targetPosition?: Position | undefined
    data?: E['data'] | undefined
    style?: Record<string, string | number> | undefined
    selected?: boolean | undefined
    animated?: boolean | undefined
    markerEnd?: string | undefined
    label?: ReactNode | undefined
  }

  export type NodeTypes = Record<string, ComponentType<any>>
  export type EdgeTypes = Record<string, ComponentType<any>>

  export type HandleProps = {
    type: 'source' | 'target'
    position: Position
    id?: string | undefined
    className?: string | undefined
    style?: CSSProperties | undefined
  }
  export function Handle(props: HandleProps): ReactNode

  export type Connection = {
    source: string
    target: string
    sourceHandle?: string | null | undefined
    targetHandle?: string | null | undefined
  }
  export type OnConnect = (connection: Connection) => void

  export type NodeChange =
    | { id: string; type: 'position'; position?: XYPosition | undefined; dragging?: boolean | undefined }
    | { id: string; type: 'select'; selected: boolean }
    | { id: string; type: 'remove' }
    | { id: string; type: 'dimensions'; dimensions?: { width?: number | undefined; height?: number | undefined } | undefined }
    | { id: string; type: 'add'; item: Node }
  export type EdgeChange =
    | { id: string; type: 'select'; selected: boolean }
    | { id: string; type: 'remove' }
    | { id: string; type: 'add'; item: Edge }

  export type NodeChangeset<NodeType extends Node<any, any> = Node<any, any>> = {
    toArray: () => NodeChange[]
    getByType: (changeType: NodeChange['type']) => NodeChange[]
    applyTo: (nodes: NodeType[]) => NodeType[]
    isEmpty: () => boolean
  }
  export type EdgeChangeset<EdgeType extends Edge<any> = Edge<any>> = {
    toArray: () => EdgeChange[]
    getByType: (changeType: EdgeChange['type']) => EdgeChange[]
    applyTo: (edges: EdgeType[]) => EdgeType[]
    isEmpty: () => boolean
  }
  export function useNodesState<NodeType extends Node<any, any> = Node<any, any>>(
    initialNodes: NodeType[],
  ): [NodeType[], Dispatch<SetStateAction<NodeType[]>>, (changes: NodeChangeset<NodeType>) => void]
  export function useEdgesState<EdgeType extends Edge<any> = Edge<any>>(
    initialEdges: EdgeType[],
  ): [EdgeType[], Dispatch<SetStateAction<EdgeType[]>>, (changes: EdgeChangeset<EdgeType>) => void]

  export type ReactFlowProps<N extends Node<any, any> = Node, E extends Edge<any> = Edge> = {
    nodes: N[]
    edges: E[]
    nodeTypes?: NodeTypes | undefined
    edgeTypes?: EdgeTypes | undefined
    onNodesChange?: ((changes: NodeChangeset<N>) => void) | undefined
    onEdgesChange?: ((changes: EdgeChangeset<E>) => void) | undefined
    onConnect?: OnConnect | undefined
    onNodeClick?: ((event: MouseEvent, node: N) => void) | undefined
    onEdgeClick?: ((event: MouseEvent, edge: E) => void) | undefined
    onPaneClick?: ((event: MouseEvent) => void) | undefined
    onNodeDragStart?: ((event: MouseEvent, node: N) => void) | undefined
    onNodeDragStop?: ((event: MouseEvent, node: N) => void) | undefined
    onMoveEnd?: ((event: MouseEvent, viewport: Viewport) => void) | undefined
    fitView?: boolean | undefined
    fitViewOptions?: { padding?: number | undefined; maxZoom?: number | undefined } | undefined
    defaultViewport?: Viewport | undefined
    nodesDraggable?: boolean | undefined
    nodesConnectable?: boolean | undefined
    elementsSelectable?: boolean | undefined
    deleteKeyCode?: string | string[] | null | undefined
    minZoom?: number | undefined
    maxZoom?: number | undefined
    panOnDrag?: boolean | undefined
    zoomOnScroll?: boolean | undefined
    zoomOnPinch?: boolean | undefined
    nodeDragThreshold?: number | undefined
    elevateNodesOnSelect?: boolean | undefined
    proOptions?: { hideAttribution?: boolean | undefined } | undefined
    children?: ReactNode
  }
  export function ReactFlow<N extends Node<any, any> = Node, E extends Edge<any> = Edge>(props: ReactFlowProps<N, E>): ReactNode

  export function ReactFlowProvider(props: { children?: ReactNode }): ReactNode

  export type ReactFlowInstance = {
    fitView: (options?: { padding?: number | undefined; maxZoom?: number | undefined; duration?: number | undefined }) => Promise<boolean>
    setCenter: (x: number, y: number, options?: { zoom?: number | undefined; duration?: number | undefined }) => Promise<boolean>
    getNode: (id: string) => Node | undefined
    screenToFlowPosition: (position: { x: number; y: number }) => { x: number; y: number }
    flowToScreenPosition: (position: { x: number; y: number }) => { x: number; y: number }
  }
  export function useReactFlow(): ReactFlowInstance
  export function useViewport(): Viewport

  export type BackgroundProps = {
    gap?: number | undefined
    size?: number | undefined
    color?: string | undefined
    variant?: 'dots' | 'lines' | 'cross' | undefined
  }
  export function Background(props: BackgroundProps): ReactNode

  export type ControlsProps = { showInteractive?: boolean | undefined }
  export function Controls(props: ControlsProps): ReactNode

  export type BaseEdgeProps = Omit<SVGAttributes<SVGPathElement>, 'd' | 'path' | 'markerStart' | 'markerEnd'> & {
    id?: string | undefined
    path: string
    labelX?: number | undefined
    labelY?: number | undefined
    label?: ReactNode | undefined
    labelStyle?: CSSProperties | undefined
    labelShowBg?: boolean | undefined
    labelBgStyle?: CSSProperties | undefined
    labelBgPadding?: [number, number] | undefined
    labelBgBorderRadius?: number | undefined
    interactionWidth?: number | undefined
    markerEnd?: string | undefined
    markerStart?: string | undefined
  }
  export function BaseEdge(props: BaseEdgeProps): ReactNode

  export function EdgeLabelRenderer(props: { children?: ReactNode }): ReactNode

  export type GetBezierPathParams = {
    sourceX: number
    sourceY: number
    sourcePosition?: Position | undefined
    targetX: number
    targetY: number
    targetPosition?: Position | undefined
    curvature?: number | undefined
  }
  export function getBezierPath(params: GetBezierPathParams): [string, number, number]

  export type GetSmoothStepPathParams = {
    sourceX: number
    sourceY: number
    sourcePosition?: Position | undefined
    targetX: number
    targetY: number
    targetPosition?: Position | undefined
    borderRadius?: number | undefined
    offset?: number | undefined
  }
  export function getSmoothStepPath(params: GetSmoothStepPathParams): [string, number, number, number, number]
}
