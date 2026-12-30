// Dev-only engine-cost probe.
//
// Mounts the real <Desktop/> shell with the Tauri IPC layer stubbed, so the
// driver (harness/perf-probe.mjs) can measure what the shell costs in a real
// browser engine while its one-second clock keeps committing.
//
// The page can switch the application's own one-second clock off
// (?clock=off). The clock is installed at render time, so suppressing the
// one-second interval before the first paint gives a same-view, same-data
// baseline: the difference between the two runs is the cost of the clock.
//
// The stub is asked for the shipped provider transport (?transport=provider),
// so the shell really connects and the clock really starts. Without it the
// harness stays disconnected and there is no clock to measure.
//
// React 19 removed the Profiler timer from the regular react-dom build, so
// the cost is read from the browser engine's own metrics instead of from a
// React callback.
//
// StrictMode is intentionally absent. The shipped bundle runs production
// React, where StrictMode does not double-render.
//
// Engine note: Chromium headless over CDP. NOT the native macOS WKWebView;
// native acceptance stays pending.
import { createRoot } from 'react-dom/client'
import './stub.js'
import '../src/design-tokens.css'
import '../src/styles.css'
import '../src/alpha2-narrow-window.css'
import '../src/workbench.css'
import '../src/patterns.css'
import { Desktop } from '../src/Desktop'

const perf = { mounted: false, suppressedIntervals: 0 }
;(window as unknown as { __perf: typeof perf }).__perf = perf

const clock = new URLSearchParams(window.location.search).get('clock')
if (clock === 'off') {
  const original = window.setInterval.bind(window)
  window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    if (timeout === 1000) {
      perf.suppressedIntervals += 1
      return 0
    }
    return original(handler, timeout, ...args)
  }) as typeof window.setInterval
}

createRoot(document.getElementById('root')!).render(<Desktop />)

// Two frames: the shell has painted at least once when this flips.
requestAnimationFrame(() => requestAnimationFrame(() => { perf.mounted = true }))
