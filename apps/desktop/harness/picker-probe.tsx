// Dev-only: the Agent picker on its own.
//
// The session view locks the agent, so its picker cannot be opened there,
// and the home view of the harness has no connected agent, so the composer
// never appears. This page mounts the real picker with the offline fixture
// manifests, so the keyboard contract of the panel it opens can be
// measured in the engine the app ships with and in the browser engine.
//
// It is not part of the shipped desktop bundle and never imported by src/.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AgentPicker } from '../src/AgentPicker'
import { fixtureManifests } from './narrow-window-fixture'
import { isAgentSelectable } from '../src/agentCapability'
import type { AgentId } from '../src/agentCapability'

import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/desktop.css'
import '../src/alpha2.css'
import '../src/composer.css'
import '../src/agentAccount.css'
import '../src/engineering.css'
import '../src/executionVisibility.css'
import '../src/localResources.css'
import '../src/workbench.css'
import '../src/patterns.css'

const manifests = fixtureManifests()
// The picker opens on the agent that is selected, so the probe starts on an
// agent a person could actually pick.
const initial = manifests.find(item => isAgentSelectable(item)) ?? manifests[0]

function Probe() {
  const [agentId, setAgentId] = useState<AgentId>(initial.agentId)
  const [modelId, setModelId] = useState(initial.models[0]?.id ?? '')
  const [thinking, setThinking] = useState('')
  // The page announces that it is ready after the first render, so a probe
  // never measures a page that has not mounted.
  useEffect(() => {
    document.documentElement.dataset.harnessReady = '1'
  }, [])
  return (
    <div className="alpha2">
      <div className="alpha2-composer">
        <AgentPicker
          manifests={manifests}
          agentId={agentId}
          modelId={modelId}
          thinking={thinking}
          onAgentChange={setAgentId}
          onModelChange={setModelId}
          onThinkingChange={setThinking}
          idPrefix="probe"
        />
      </div>
    </div>
  )
}

// A page that fails while it renders has to say so, or a probe waits for
// a page that never mounts.
window.addEventListener('error', event => {
  document.documentElement.dataset.harnessError = String(event.message || event.error || 'error')
})
window.addEventListener('unhandledrejection', event => {
  document.documentElement.dataset.harnessError = String(event.reason || 'rejection')
})

try {
  createRoot(document.getElementById('root')!).render(<Probe />)
} catch (error) {
  document.documentElement.dataset.harnessError = String(error)
}
