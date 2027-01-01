// Local User Timing only. No message text, account, path or session identifier
// goes into entries. Unsupported engines simply omit the affected signal.
type Metric = 'workspace' | 'sessionSwitch' | 'firstText' | 'status' | 'frameGap'

export function measureLocal(metric: Metric, start: number, end = performance.now()) {
  const name = 'libravion.' + metric
  if (end < start) return
  try {
    if (performance.getEntriesByName(name, 'measure').length >= 64) performance.clearMeasures(name)
    const heap = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize
    performance.measure(name, { start, end, detail: { jsHeapBytes: heap ?? null } })
  } catch { /* Diagnostics must never block rendering or status reconciliation. */ }
}

// Sample frame gaps only during initial display and short interaction windows.
// A background / suspended webview is not evidence of a slow frame.
let until = 0
let sampling = false
let startupOnly = false
export function watchFrames(reason: 'workspace' | 'interaction' = 'interaction') {
  if (typeof requestAnimationFrame !== 'function' || typeof document === 'undefined' ||
      document.visibilityState !== 'visible') return
  let previous = performance.now()
  until = previous + 750
  if (sampling) {
    if (reason === 'interaction') startupOnly = false
    return
  }
  sampling = true
  startupOnly = reason === 'workspace'
  let steady = 0
  function sample() {
    const now = performance.now()
    if (document.visibilityState !== 'visible') { sampling = false; return }
    if (now - previous >= 50) measureLocal('frameGap', previous, now)
    // A stationary shell needs no continuous frame loop. A slow frame
    // restarts the settling period. A real interaction keeps the full window.
    steady = now - previous <= 34 ? steady + 1 : 0
    previous = now
    if (now < until && (!startupOnly || steady < 6)) requestAnimationFrame(sample)
    else sampling = false
  }
  requestAnimationFrame(sample)
}

export function observeWorkspace(root: HTMLElement) {
  const observer = new MutationObserver(() => {
    if (!root.querySelector('.alpha2-main')) return
    observer.disconnect()
    clearTimeout(timeout)
    measureLocal('workspace', 0)
    watchFrames('workspace')
  })
  const timeout = setTimeout(() => observer.disconnect(), 60_000)
  observer.observe(root, { childList: true, subtree: true })
}

let selection: { key: string; start: number } | undefined

export function selectSession(key: string) {
  selection = { key, start: performance.now() }
  watchFrames()
}

export function sessionMounted(editorKey: string) {
  const start = selection
  if (!start) return
  selection = undefined
  let key = editorKey
  // ACP editors are also scoped to the current native binding.
  if (key.startsWith('[')) {
    try {
      const [agent, id] = JSON.parse(key)
      key = agent + ':' + id
    } catch { return }
  }
  if (key === start.key && performance.now() - start.start < 10_000) measureLocal('sessionSwitch', start.start)
}
