// Dev-only browser exercise. The test runner provides a pipe to an isolated
// Rust test and the two synthetic peers. Never replace a desktop IPC bridge.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'
import DesktopUniverse from '../src/universe/DesktopUniverse'
import { WorkflowPanel, type WorkflowPanelProps } from '../src/WorkflowPanel'
import { resolveDispatch } from '../src/workflow/destination'
import type { SessionChoice } from '../src/workflow/contract'
import type { UnifiedSession } from '../src/unifiedSession'

const test = window as unknown as {
  spacePeers: SessionChoice[]
  spaceRequest: (msg: unknown) => Promise<unknown>
  __TAURI_INTERNALS__: unknown
}

// The bridge to the isolated Rust test. The runner hands it over inside the
// page when it drives a Chromium mirror, and as an endpoint of the server
// when the page runs in a real WKWebView window. Both speak the same
// protocol, so the page does not know the difference.
async function peersOverHttp(): Promise<SessionChoice[]> {
  const response = await fetch('/space-peers')
  if (!response.ok) throw new Error('The peers are not available')
  return response.json()
}
async function requestOverHttp(msg: unknown): Promise<unknown> {
  const response = await fetch('/space-request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(msg),
  })
  if (!response.ok) throw new Error('The host did not answer')
  const payload = await response.json()
  if (payload && payload.error) throw new Error(String(payload.error))
  return payload.value
}

if (test.__TAURI_INTERNALS__) throw new Error('The page runs inside a real desktop already')

async function boot() {
  if (!test.spaceRequest || !test.spacePeers) {
    test.spacePeers = await peersOverHttp()
    test.spaceRequest = requestOverHttp
  }
  test.__TAURI_INTERNALS__ = {
    invoke: (op: string, args: object) => test.spaceRequest({ ...args, op }),
  }
  createRoot(document.getElementById('root')!).render(<Exercise />)
}
// The title carries the reason when the bridge is not there: a probe reads
// it without a console.
void boot().catch((error: unknown) => {
  document.title = 'BOOT FAILED: ' + String(error)
})

function Exercise() {
  // The page announces that it is up, so a probe does not start before the
  // surface is there.
  useEffect(() => {
    document.documentElement.dataset.harnessReady = '1'
  }, [])
  const [ledger, setLedger] = useState(false)
  const [opened, setOpened] = useState('')
  const [projectId, select] = useState(1)
  const [used, markUsed] = useState<string[]>([])
  const sessions = projectId === 1 ? test.spacePeers.map(s =>
    used.includes(s.agent + '/' + s.id) ? { ...s, empty: false } : s) : []
  const panel: WorkflowPanelProps = {
    sessions, projectId,
    energy: { projectId, slots: sessions.flatMap(s => s.target ? [{
      agent: s.agent, ready: true, samples: [], models: [s.target.model], resume: null,
      runtimeId: s.target.runtimeId, catalogEpoch: s.target.catalogEpoch, stoppable: 0,
    }] : []) },
    onOpenSession: (agent, id) => setOpened(agent + '/' + id),
    onDispatch: async input => {
      const { binding } = resolveDispatch(projectId, input, sessions)
      markUsed(prior => [...prior, input.preview.agent + '/' + input.preview.sessionId])
      await test.spaceRequest({ op: 'submit', projectId, request: { binding, prompt: input.preview.prompt } })
    },
  }
  const directory = sessions.map(({ id, agent, title }) => ({
    sourceId: id, agentId: agent, title, projectId, key: agent + ':' + id,
  })) as UnifiedSession[]
  return <>
    <header>
      <button onClick={() => setLedger(!ledger)}>{ledger ? '回到空间' : '切换工作台'}</button>
      <button onClick={() => select(projectId === 1 ? 2 : 1)}>切换项目</button>
      <output>{opened}</output>
    </header>
    <main className="alpha2-workbench">
      {ledger ? <WorkflowPanel {...panel} /> :
        <DesktopUniverse key={projectId} projectId={projectId} projectName="隔离工程"
          sessions={directory} openSession={s => setOpened(s.key)} workflowHost={panel} />}
    </main>
  </>
}
