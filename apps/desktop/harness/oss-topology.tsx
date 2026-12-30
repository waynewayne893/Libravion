// Dev-only entry for the AGY component preview. It mounts the ported
// workflow topology on its own page: the component is real, the data is a
// fixture, and no product surface is touched.
//
// URL parameters:
//   theme=light | dark (default), nodes=4..32 (default 7),
//   selected=<node id> (default the first approval node)

import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/patterns.css'
import '../src/workflow/panel.css'
import { TopologyGraph } from '../src/workflow/TopologyGraph'
import type { NodeRun, NodeSpec, NodeState } from '../src/workflow/contract'

const params = new URLSearchParams(window.location.search)
const theme = params.get('theme') === 'light' ? 'light' : 'dark'
const nodeCount = Math.min(32, Math.max(4, Number(params.get('nodes') || 7) || 7))
document.documentElement.dataset.theme = theme

const STATES: NodeState[] = ['done', 'running', 'waiting', 'submitted', 'failed', 'unknown', 'stopped', 'pending', 'blocked']

function fixture(count: number): { specs: NodeSpec[]; runs: NodeRun[] } {
  const specs: NodeSpec[] = []
  const runs: NodeRun[] = []
  for (let index = 0; index < count; index += 1) {
    const kind = index % 3 === 0 ? 'agent' : index % 3 === 1 ? 'approval' : 'human'
    const id = 'node-' + index
    specs.push({
      id,
      title: index === 0 ? '核对需求与边界' : '节点 ' + (index + 1),
      kind,
      agent: kind === 'agent' ? 'codex' : null,
      dependsOn: index < 3 ? [] : ['node-' + (index - 3)],
      goal: '把这个节点的产出交出去',
      context: '',
      acceptance: '人工核对通过',
      priority: 5,
      links: [],
    } as unknown as NodeSpec)
    runs.push({
      id,
      state: STATES[index % STATES.length]!,
      detail: '',
      attempt: 1,
      result: '',
      evidence: [],
      sessionId: null,
      requestId: null,
      allowed: [],
    })
  }
  return { specs, runs }
}

function Preview() {
  const { specs, runs } = useMemo(() => fixture(nodeCount), [])
  const [selected, setSelected] = useState(params.get('selected') || 'node-1')
  return (
    <main style={{ padding: 20, display: 'grid', gap: 16, maxWidth: 960, margin: '0 auto' }}>
      <header>
        <h1 style={{ fontSize: 18, margin: 0 }}>AGY 工作流拓扑 · 隔离预览</h1>
        <p style={{ color: 'var(--lr-text-secondary)', margin: '4px 0 0' }}>
          只读投影：点节点只是选中，不派发、不审批、不改动任何状态。
        </p>
      </header>
      <TopologyGraph nodes={specs} runs={runs} selected={selected} choose={setSelected} />
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Preview />)
