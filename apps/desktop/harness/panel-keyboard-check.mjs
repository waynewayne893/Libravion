// Dev-only: the keyboard behaviour of a floating panel.
//
// The panel is the status layer of the composer and of the agent dock. It
// is a disclosure: the chip keeps the focus and the panel carries the
// detail. Three questions decide whether the keyboard can use it:
//
//   - Does the focus reach the panel when the chip opens it?
//   - Does the Tab key stay inside the panel, or does it walk the page?
//   - Does Escape close it, and does the focus go back to the chip?
//
// The panel is rendered at the end of the document, so a panel that does
// not take the focus is only reachable after the whole page has been
// walked. The run counts that walk, because the number of presses is the
// cost of the defect.
//
//   node harness/panel-keyboard-check.mjs --url '/harness/index.html?view=session' --out <file>

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const desktopRoot = path.resolve(here, '..')
const require = createRequire(path.join(desktopRoot, 'package.json'))
require(path.join(desktopRoot, 'scripts/viteWindowsGuard.cjs'))
const { createServer } = await import(path.join(desktopRoot, '../../node_modules/vite/dist/node/index.js'))

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function argument(name, fallback) {
  const index = process.argv.indexOf('--' + name)
  return index === -1 ? fallback : process.argv[index + 1]
}

const url = argument('url', '/harness/index.html?view=session')
const outPath = argument('out', '')
// The control that opens the panel, and the panel it opens.
const trigger = argument('trigger', '.alpha2-agent-chip')
const panel = argument('panel', '.alpha2-agent-popover')
const label = argument('label', 'agent-dock')
// How many Tab presses the walk may spend before it has to give up.
const walkLimit = Number(argument('walk-limit', '120'))

const browsers = [
  process.env.LIBRAVION_CHECK_BROWSER,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean)
const browserPath = browsers.find(candidate => existsSync(candidate))
if (!browserPath) {
  console.error('No Chrome or Edge executable found. Set LIBRAVION_CHECK_BROWSER.')
  process.exit(2)
}

const profile = mkdtempSync(path.join(tmpdir(), 'lv-panel-keyboard-'))
const child = spawn(browserPath, [
  '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore' })

const portFile = path.join(profile, 'DevToolsActivePort')
for (let attempt = 0; attempt < 150 && !existsSync(portFile); attempt += 1) await sleep(100)
let portLines = []
for (let attempt = 0; attempt < 50; attempt += 1) {
  portLines = readFileSync(portFile, 'utf8').split(/\r?\n/)
  if (portLines.length >= 2 && portLines[1]) break
  await sleep(100)
}
if (!portLines[1]) {
  console.error('the browser did not report a debugging port')
  child.kill()
  process.exit(3)
}

const ws = new WebSocket('ws://127.0.0.1:' + portLines[0] + portLines[1])
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
let messageId = 0
const pending = new Map()
ws.onmessage = event => {
  const message = JSON.parse(String(event.data))
  if (message.id && pending.has(message.id)) {
    const entry = pending.get(message.id)
    pending.delete(message.id)
    message.error ? entry.reject(new Error(JSON.stringify(message.error))) : entry.resolve(message.result)
  }
}
const send = (method, params, sessionId) => {
  const id = ++messageId
  const payload = { id, method, params }
  if (sessionId) payload.sessionId = sessionId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify(payload))
  })
}

const server = await createServer({
  root: desktopRoot, configLoader: 'native', logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
})
await server.listen()
const origin = 'http://127.0.0.1:' + server.httpServer.address().port

const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
const call = (method, params) => send(method, params, sessionId)

const evaluate = async expression => {
  const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + (result.exceptionDetails.exception?.description || ''))
  return result.result.value
}

const press = async (key, code, vk) => {
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
  await sleep(40)
}

// Where the focus is, and whether it is inside the panel.
const readFocus = () => evaluate(`(() => {
  const panelEl = document.querySelector(${JSON.stringify(panel)})
  const triggerEl = document.querySelector(${JSON.stringify(trigger)})
  const active = document.activeElement
  const cls = active && typeof active.className === 'string' ? active.className.split(/\\s+/).slice(0, 3).join('.') : ''
  return {
    panelOpen: Boolean(panelEl),
    focusInsidePanel: Boolean(panelEl && active && panelEl.contains(active)),
    focusIsTrigger: Boolean(triggerEl && active === triggerEl),
    focusOnBody: active === document.body,
    focusTag: active ? active.tagName.toLowerCase() : null,
    focusCls: cls,
    focusLabel: active ? String(active.getAttribute('aria-label') || active.textContent || '').trim().slice(0, 60) : null,
    focusSelected: active ? active.getAttribute('aria-selected') : null,
    panelIsLastChild: Boolean(panelEl && panelEl.parentElement === document.body && document.body.lastElementChild === panelEl),
  }
})()`)

try {
  await call('Page.enable')
  await call('Runtime.enable')
  await call('Page.navigate', { url: origin + url })
  let ready = false
  for (let attempt = 0; attempt < 200 && !ready; attempt += 1) {
    ready = await evaluate(`(() => {
      const flag = document.documentElement.dataset.harnessReady
      if (flag === '1') return true
      if (document.documentElement.dataset.harnessError !== undefined) return true
      return !!document.querySelector('.alpha2-stream, .alpha2-side-scroll')
    })()`).catch(() => false)
    if (!ready) await sleep(100)
  }
  if (!ready) throw new Error('the page did not mount in time')
  await sleep(500)

  // The control is focused and opened with the keyboard, the way a person
  // without a mouse would do it.
  const opened = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(trigger)})
    if (!el) return { found: false }
    el.focus({ preventScroll: true })
    const focused = document.activeElement === el
    el.click()
    return { found: true, focused }
  })()`)
  await sleep(400)
  const afterOpen = await readFocus()

  // One Tab press: does the focus stay in the panel, or does it walk away?
  await press('Tab', 'Tab', 9)
  await sleep(120)
  const afterTab = await readFocus()

  // The arrow key of a list: the option that is selected has to keep it.
  await press('ArrowDown', 'ArrowDown', 40)
  await sleep(120)
  const afterArrow = await readFocus()

  // Escape is the key that has to close a panel like this.
  await press('Escape', 'Escape', 27)
  await sleep(300)
  const afterEscape = await readFocus()

  // The walk: the panel is rendered at the end of the document, so a panel
  // that does not take the focus is only reached after the whole page has
  // been walked. The number of presses is the cost of that - and it is
  // zero when the panel takes the focus when it opens.
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(trigger)})
    if (el) { el.focus({ preventScroll: true }); el.click() }
    return true
  })()`)
  await sleep(400)
  let walkPresses = null
  let walkTookTheFocus = false
  const openedReading = await readFocus()
  if (openedReading.focusInsidePanel) {
    walkPresses = 0
    walkTookTheFocus = true
  } else {
    for (let press_ = 1; press_ <= walkLimit; press_ += 1) {
      await press('Tab', 'Tab', 9)
      const reading = await readFocus()
      if (reading.focusInsidePanel) {
        walkPresses = press_
        break
      }
    }
  }

  const result = {
    schema: 'libravion.panel-keyboard.v2',
    engine: 'Chromium headless (the browser engine; the native one is measured by the Swift probe)',
    label,
    url,
    trigger,
    panel,
    opened,
    afterOpen,
    afterTab,
    afterArrow,
    afterEscape,
    walk: { limit: walkLimit, presses: walkPresses, tookTheFocus: walkTookTheFocus },
    reading: [
      afterOpen.focusInsidePanel
        ? 'the focus goes into the panel when it opens'
        : 'the focus stays on the control that opened the panel',
      afterTab.focusInsidePanel
        ? 'the Tab key stays inside the panel'
        : 'the Tab key walks away from the panel',
      walkPresses === null
        ? 'the panel was not reached within ' + walkLimit + ' Tab presses'
        : walkPresses === 0
          ? 'the panel takes the focus when it opens, there is nothing to walk'
          : 'the panel is reached after ' + walkPresses + ' Tab presses',
      afterEscape.panelOpen
        ? 'Escape does not close the panel'
        : 'Escape closes the panel',
      afterEscape.focusIsTrigger
        ? 'the focus goes back to the control that opened the panel'
        : 'the focus does not go back to the control that opened the panel',
    ],
  }
  if (outPath) writeFileSync(outPath, JSON.stringify(result, null, 1) + '\n')
  console.log(JSON.stringify(result, null, 1))
} finally {
  ws.close()
  child.kill()
  await sleep(300)
  try {
    rmSync(profile, { recursive: true, force: true, maxBuffer: 8 * 1024 * 1024, maxRetries: 10, retryDelay: 200 })
  } catch {
    // the profile lives in the temporary directory; the system cleans it up
  }
  await server.close()
}
