// Production React and the real conversation surface. Synthetic bursts only.
// No desktop host, persisted profile, external URLs or provider.
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { UnifiedSessionView } from '../src/UnifiedSessionView'
import { buildCodexManifest } from '../src/agentCapability'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'

const root = createRoot(document.getElementById('root')!)
const noop = () => {}
const props = {
  agentId: 'codex' as const, manifest: buildCodexManifest({ models: [], connected: false,
    adapterBlocked: true, adapterWarning: null, capabilityState: { status: 'loading' } }),
  sessionKey: 'synthetic', title: 'Synthetic', messages: [], modelId: '', thinking: '', draft: '',
  canSend: false, sendHint: '', onModelChange: noop, onThinkingChange: noop, onDraftChange: noop, onSend: noop,
}
const line = '## 流式回答\n\n这一段包含 **强调**、`inline` 和中英文内容。Synthetic sample.\n\n- 验证事件顺序\n- 记录显示耗时\n\n'
const paced = import.meta.env.VITE_P0_PACED === '1'
const chunks = paced ? 96 : 512
const step = paced ? 16 : 64
const intervalMs = paced ? 20 : 0
const source = line.repeat(500).slice(0, chunks * step) + '\n\nEND-P0'
function render(value: string, live: boolean) {
  flushSync(() => root.render(<UnifiedSessionView {...props} streamingText={value} streaming={live}/>))
}
// A separate task per fragment, without WebKit's nested timer throttling.
const tasks = new MessageChannel()
const wait = () => new Promise<void>(resolve => {
  tasks.port1.onmessage = () => resolve()
  tasks.port2.postMessage(0)
})
const current = () => document.querySelector('.is-streaming .lr-md')
async function replay() {
  render('', false)
  await wait()
  let mutations = 0
  const observer = new MutationObserver(() => { mutations++ })
  const start = performance.now()
  render(source.slice(0, step), true)
  const first = current()
  if (!first?.textContent?.includes('流式回答')) throw new Error('missing initial text')
  const firstMs = performance.now() - start
  observer.observe(first, { subtree: true, childList: true, characterData: true })
  let maxGapMs = 0
  let maxLateMs = 0
  for (let i = 1; i < chunks; ++i) {
    const sent = performance.now()
    const due = start + i * intervalMs
    if (paced && due > sent) await new Promise(resolve => setTimeout(resolve, due - sent))
    else await wait()
    const arrived = performance.now()
    maxGapMs = Math.max(maxGapMs, arrived - sent)
    if (paced) maxLateMs = Math.max(maxLateMs, arrived - due)
    if (Math.max(maxGapMs, maxLateMs) > 250 || document.hidden) throw new Error('interrupted replay')
    render(source.slice(0, (i + 1) * step), true)
  }
  render(source, false)
  if (!current()?.textContent?.endsWith('END-P0')) throw new Error('missing terminal text')
  const final = current()!.innerHTML
  const elapsedMs = performance.now() - start
  observer.disconnect()
  await new Promise(resolve => setTimeout(resolve, 60))
  if (current()?.innerHTML !== final) throw new Error('stale write after terminal')
  render('', false)
  render(source, false)
  if (current()?.innerHTML !== final) throw new Error('final DOM differs from single render')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(final))
  const htmlDigest = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('')
  return { firstMs, elapsedMs, mutations, maxGapMs, maxLateMs, finalLength: final.length, htmlDigest }
}
async function run() {
  const samples = []
  for (let i = 0; i < 8; ++i) {
    document.documentElement.dataset.pass = String(i)
    const sample = await replay()
    if (i) samples.push(sample)
  }
  return { chunks, step, intervalMs, samples }
}
function finish(value: unknown) {
  document.documentElement.dataset.report = JSON.stringify(value)
}
run().then(finish, e => finish({ error: String(e) }))
