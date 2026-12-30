// Dev-only entry for the Universe surface. It mounts the real component on
// synthetic data, so the space can be exercised without a host, a project or
// an account. Not referenced by index.html.
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'
import { UniverseView } from '../src/universe/Universe'
import {
  browserStorage,
  clearUniverse,
  saveUniverse,
  UNIVERSE_STORAGE_KEY,
} from '../src/universe/persistence'
import { CONSTELLATION_KEY } from '../src/universe/templates'
import type { UniverseDocument } from '../src/universe/model'

const counters = { space: 0, planet: 0, route: 0 }
const planets = [
  { id: 'planet-1', agent: 'codex', name: '架构规划', role: 'planner', sessionId: null, goal: '产出接口与数据结构方案', x: 60, y: 120 },
  { id: 'planet-2', agent: 'codex', name: '实现执行', role: 'executor', sessionId: 'demo-session-2', goal: '按方案实现并通过测试', x: 420, y: 40 },
  { id: 'planet-3', agent: 'antigravity', name: '设计复核', role: 'auditor', sessionId: 'demo-session-3', goal: '复核一致性并给出修订意见', x: 420, y: 300 },
  { id: 'planet-4', agent: 'minimax-code', name: '文档整合', role: 'integrator', sessionId: null, goal: '汇总为交付说明', x: 780, y: 160 },
]

const seed: UniverseDocument = {
  version: 1,
  spaces: [
    {
      id: 'space-1',
      projectId: 1,
      name: '软件开发',
      planets,
      routes: [
        { id: 'route-1', sourcePlanetId: 'planet-1', targetPlanetId: 'planet-2', kind: 'dependency', label: '任务依赖' },
        { id: 'route-2', sourcePlanetId: 'planet-2', targetPlanetId: 'planet-3', kind: 'handoff', label: '上下文交接' },
        { id: 'route-3', sourcePlanetId: 'planet-3', targetPlanetId: 'planet-4', kind: 'reference', label: '成果引用' },
      ],
      viewport: { x: 0, y: 0, zoom: 0.85 },
      workflow: null,
      version: 1,
      createdAt: 0,
      updatedAt: 0,
      archived: false,
    },
  ],
  activeSpaceId: 'space-1',
  counters,
}

// The local layout store of the harness: the first visit seeds it, every
// later visit restores it, exactly like the desktop surface does.
//
// A reset has to survive the flush the surface writes when the page unloads,
// so the request is carried over and the record is cleared again after the
// new page has taken over.
const storage = browserStorage()
if (sessionStorage.getItem('harness:reset') === '1') {
  sessionStorage.removeItem('harness:reset')
  clearUniverse(storage)
  storage?.removeItem(CONSTELLATION_KEY)
}
if (storage && !storage.getItem(UNIVERSE_STORAGE_KEY)) saveUniverse(storage, seed)

function Harness() {
  const [reduced, setReduced] = useState(false)
  const [narrow, setNarrow] = useState(false)
  return (
    <div className="harness">
      <div className="harness-tools">
        <label>
          <input
            type="checkbox"
            checked={reduced}
            onChange={(event) => setReduced(event.target.checked)}
          />
          减少动态效果
        </label>
        <label>
          <input
            type="checkbox"
            checked={narrow}
            onChange={(event) => setNarrow(event.target.checked)}
          />
          窄窗
        </label>
        <button
          type="button"
          onClick={() => {
            sessionStorage.setItem('harness:reset', '1')
            clearUniverse(storage)
            storage?.removeItem(CONSTELLATION_KEY)
            window.location.reload()
          }}
        >
          重置演示数据
        </button>
      </div>
      <div className="harness-surface">
        <UniverseView
          projectId={1}
          projectName="临时项目"
          storage={storage}
          reducedMotion={reduced}
          narrow={narrow}
          onNotice={(message) => {
            const node = document.getElementById('notice')
            if (node) node.textContent = message
          }}
          onOpenSession={(sessionId) => {
            const node = document.getElementById('notice')
            if (node) node.textContent = '打开会话：' + sessionId
          }}
        />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Harness />)
