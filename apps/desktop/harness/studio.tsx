// Dev-only entry for the workspace interaction harness. It mounts the real
// Studio surface on stubbed IPC. Not referenced by index.html.
import { createRoot } from 'react-dom/client'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'
import Studio from '../src/studio/Studio'
import type { AgentCapabilityManifest } from '../src/agentCapability'

// The studio reads the same manifests the composer does, so the harness hands
// it the same shape: four agents that can be driven and one the host keeps
// closed.
const capability = {
  plainTextChat: true,
  attachments: false,
  workspaceWriteAdmitted: false,
  cloudRelayAdmitted: false,
  autoDispatchAdmitted: false,
  quotaReporting: 'unknown' as const,
}
const manifests: AgentCapabilityManifest[] = [
  { agentId: 'codex', displayName: 'Codex', badgeCode: 'CX', availability: 'ready', executionScope: 'local', models: [], capabilities: capability },
  { agentId: 'deepseek-harness', displayName: 'DeepSeek Harness', badgeCode: 'DS', availability: 'ready', executionScope: 'local', models: [], capabilities: capability },
  { agentId: 'antigravity', displayName: 'Antigravity', badgeCode: 'AG', availability: 'ready', executionScope: 'local', models: [], capabilities: capability },
  { agentId: 'minimax-code', displayName: 'MiniMax Code', badgeCode: 'MM', availability: 'ready', executionScope: 'local', models: [], capabilities: capability },
  {
    agentId: 'grok-build', displayName: 'Grok Build', badgeCode: 'GB', availability: 'blocked_by_gate',
    blockReasonUserCopy: '本机连接与安全隔离尚未验证，暂不可用。',
    executionScope: 'local', models: [], capabilities: capability,
  },
]

const field = () => document.getElementById('draft') as HTMLTextAreaElement | null

// The draft of the harness is a plain field, so the reference can be read
// back from the page.
const append = (text: string) => {
  const target = field()
  if (!target) return false
  if (target.value.length + text.length > 10000) return false
  target.value += text
  return true
}

document.getElementById('external')?.addEventListener('click', () => {
  const studio = (window as unknown as { __studio: { externalChange: () => void } }).__studio
  studio.externalChange()
})

createRoot(document.getElementById('root')!).render(
  <Studio project={1} projectName="临时项目" manifests={manifests} append={append} workflow={() => {}} resources={() => {}} />,
)
