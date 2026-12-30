// Scoped ambient declaration for @xyflow/react@13.1.0 so TypeScript's
// exactOptionalPropertyTypes remains enabled globally without skipLibCheck.
// Covers only the read-only surface used by src/workflow/TopologyGraph.tsx.

declare module '@xyflow/react/dist/style.css' {}

declare module '@xyflow/react' {
  import type { ComponentType, MouseEvent, ReactNode } from 'react'

  export const Position: {
    readonly Left: 'left'
    readonly Top: 'top'
    readonly Right: 'right'
    readonly Bottom: 'bottom'
  }
  export type Position = (typeof Position)[keyof typeof Position]

  export type XYPosition = { x: number; y: number }

  export type Node<Data extends Record<string, unknown> = Record<string, unknown>, NodeType extends string | undefined = string | undefined> = {
    id: string
    type?: NodeType | undefined
    position: XYPosition
    data: Data
    selected?: boolean | undefined
  }

  export type Edge = {
    id: string
    source: string
    target: string
    animated?: boolean | undefined
    style?: Record<string, string | number> | undefined
  }

  export type NodeProps<N extends Node<any, any> = Node> = {
    id: string
    data: N['data']
    selected?: boolean | undefined
  }

  export type NodeTypes = Record<string, ComponentType<any>>

  export type HandleProps = {
    type: 'source' | 'target'
    position: Position
    id?: string | undefined
  }
  export function Handle(props: HandleProps): ReactNode

  export type ReactFlowProps<N extends Node<any, any> = Node, E extends Edge = Edge> = {
    nodes: N[]
    edges: E[]
    nodeTypes?: NodeTypes | undefined
    fitView?: boolean | undefined
    fitViewOptions?: { padding?: number | undefined } | undefined
    nodesDraggable?: boolean | undefined
    nodesConnectable?: boolean | undefined
    elementsSelectable?: boolean | undefined
    proOptions?: { hideAttribution?: boolean | undefined } | undefined
    onNodeClick?: ((event: MouseEvent, node: N) => void) | undefined
    children?: ReactNode
  }
  export function ReactFlow<N extends Node<any, any> = Node, E extends Edge = Edge>(props: ReactFlowProps<N, E>): ReactNode

  export type BackgroundProps = { gap?: number | undefined; size?: number | undefined }
  export function Background(props: BackgroundProps): ReactNode

  export type ControlsProps = { showInteractive?: boolean | undefined }
  export function Controls(props: ControlsProps): ReactNode
}
