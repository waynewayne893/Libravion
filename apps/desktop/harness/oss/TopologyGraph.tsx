// Workflow topology, ported from AGY PR #72 (MIT) into an isolated area for
// evaluation. It is a strictly read-only projection: clicking a node selects
// it, and nothing here dispatches, approves or mutates a workflow.
// The layout and the node card are AGY; the styling is Meridian Atelier.
// Nothing from PR #72 other than this file and its stylesheet is taken.
//

// Interactive workflow topology visualization backed by @xyflow/react (MIT) and
// @dagrejs/dagre (MIT). Strictly read-only projection over Libravion's own
// workflow definition, run ledger, and human governance state: clicking a node
// selects it in NodeDetail; it never dispatches, approves, or mutates state.

import { useMemo } from 'react'
import * as dagre from '@dagrejs/dagre'
import { ReactFlow, Background, Controls, type Edge, type Node, type NodeProps, Handle, Position } from '@xyflow/react'
import './topology.css'
import type { NodeRun, NodeSpec, NodeState } from '../../src/workflow/contract'
import { agentName, executor } from '../../src/workflow/model'

const NODE_WIDTH = 216
const NODE_HEIGHT = 76

const STATE_LABEL: Record<NodeState, string> = {
  pending: '未开始',
  blocked: '等待上游',
  waiting: '等待中',
  running: '运行中',
  submitted: '待验收',
  stopped: '已停止',
  unknown: '状态未知',
  failed: '失败',
  done: '已完成',
}

export type TopologyNodeData = {
  index: number
  title: string
  executorLabel: string
  state: NodeState
  stateLabel: string
  approval: boolean
  selected: boolean
  agentLabel: string | null
}

export type TopologyGraphLayout = {
  nodes: Node<TopologyNodeData>[]
  edges: Edge[]
}

/**
 * Compute deterministic left-to-right DAG node coordinates and dependency edges
 * using @dagrejs/dagre. Tolerates missing runs or orphan dependency IDs safely.
 */
export function buildWorkflowTopology(
  specs: readonly NodeSpec[],
  runs: readonly NodeRun[] | undefined,
  selectedId: string,
): TopologyGraphLayout {
  const runById = new Map((runs ?? []).map(r => [r.id, r]))
  const knownIds = new Set(specs.map(s => s.id))
  const graph = new dagre.graphlib.Graph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({ rankdir: 'LR', ranksep: 56, nodesep: 28, marginx: 16, marginy: 16 })

  for (const spec of specs) {
    graph.setNode(spec.id, { width: NODE_WIDTH, height: NODE_HEIGHT })
  }

  const edges: Edge[] = []
  for (const spec of specs) {
    for (const depId of spec.dependsOn) {
      if (!knownIds.has(depId) || depId === spec.id) continue
      graph.setEdge(depId, spec.id)
      const upstreamState = runById.get(depId)?.state ?? 'pending'
      edges.push({
        id: `${depId}->${spec.id}`,
        source: depId,
        target: spec.id,
        animated: upstreamState === 'running',
        style: {
          stroke: upstreamState === 'done'
            ? 'var(--lr-status-success-fg)'
            : upstreamState === 'running'
              ? 'var(--lr-status-running-fg)'
              : upstreamState === 'failed' || upstreamState === 'unknown'
                ? 'var(--lr-status-danger-fg)'
                : 'var(--lr-border-strong)',
          strokeWidth: upstreamState === 'running' ? 2 : 1.5,
        },
      })
    }
  }

  try {
    dagre.layout(graph)
  } catch {
    // Fallback deterministic grid if upstream graph contains an unexpected cycle.
    specs.forEach((spec, i) => {
      graph.setNode(spec.id, {
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        x: (i % 3) * (NODE_WIDTH + 48) + NODE_WIDTH / 2,
        y: Math.floor(i / 3) * (NODE_HEIGHT + 36) + NODE_HEIGHT / 2,
      })
    })
  }

  const nodes: Node<TopologyNodeData>[] = specs.map((spec, idx) => {
    const pos = graph.node(spec.id) ?? { x: NODE_WIDTH / 2, y: idx * (NODE_HEIGHT + 24) + NODE_HEIGHT / 2 }
    const run = runById.get(spec.id)
    const state: NodeState = run?.state ?? 'pending'
    const approval = spec.kind === 'approval'
    const label = state === 'waiting' && approval ? '待批准' : STATE_LABEL[state]
    return {
      id: spec.id,
      type: 'libravionWorkflowNode',
      position: { x: Math.round(pos.x - NODE_WIDTH / 2), y: Math.round(pos.y - NODE_HEIGHT / 2) },
      selected: spec.id === selectedId,
      data: {
        index: idx + 1,
        title: spec.title.trim() || '未命名节点',
        executorLabel: executor(spec),
        state,
        stateLabel: label,
        approval,
        selected: spec.id === selectedId,
        agentLabel: spec.agent ? agentName(spec.agent) : null,
      },
    }
  })

  return { nodes, edges }
}

function WorkflowNodeCard({ data }: NodeProps<Node<TopologyNodeData>>) {
  return (
    <div
      className={`wf-topo-node is-${data.state}${data.selected ? ' is-selected' : ''}${data.approval ? ' is-approval' : ''}`}
      data-node-state={data.state}
    >
      <Handle type="target" position={Position.Left} />
      <div className="wf-topo-node-head">
        <strong>{data.index}. {data.title}</strong>
      </div>
      <div className="wf-topo-node-meta">
        <span>{data.executorLabel}</span>
        <span className={`lr-status is-${data.state === 'done' ? 'ready' : data.state === 'failed' ? 'danger' : data.state === 'waiting' && data.approval ? 'governance' : data.state === 'running' ? 'running' : data.state === 'submitted' ? 'governance' : data.state === 'unknown' ? 'unknown' : 'neutral'}`}>
          {data.stateLabel}
        </span>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}

const nodeTypes = { libravionWorkflowNode: WorkflowNodeCard }

function canMountFlowCanvas(): boolean {
  return typeof window !== 'undefined' && typeof ResizeObserver === 'function'
}

export type TopologyGraphProps = {
  nodes: readonly NodeSpec[]
  runs?: readonly NodeRun[]
  selected: string
  choose: (id: string) => void
}

export function TopologyGraph({ nodes, runs, selected, choose }: TopologyGraphProps) {
  const layout = useMemo(() => buildWorkflowTopology(nodes, runs, selected), [nodes, runs, selected])

  return (
    <div className="wf-topo-wrap" role="region" aria-label="工作流拓扑图">
      {canMountFlowCanvas() ? (
        <div className="wf-topo-canvas">
          <ReactFlow
            nodes={layout.nodes}
            edges={layout.edges}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            proOptions={{ hideAttribution: true }}
            onNodeClick={(_, node) => choose(node.id)}
          >
            <Background gap={16} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      ) : (
        <div className="wf-topo-fallback">
          <small>当前环境显示简化拓扑列表，点击节点查看详情。</small>
        </div>
      )}
      <nav className="wf-topo-kblist" aria-label="拓扑节点键盘导航">
        {layout.nodes.map(node => (
          <button
            tabIndex={0}
            type="button"
            key={node.id}
            className="wf-topo-chip"
            aria-pressed={node.id === selected}
            onClick={() => choose(node.id)}
          >
            <span>{node.data.index}. {node.data.title}</span>
            <small>{node.data.stateLabel}</small>
          </button>
        ))}
      </nav>
    </div>
  )
}
