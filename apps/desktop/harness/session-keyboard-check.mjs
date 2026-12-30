// Dev-only keyboard check for the scroll panes of the Alpha.2 shell.
//
// Whether a scroll container can be reached with the Tab key is an engine
// decision, and the decision depends on what the container holds: a scroll
// container that has no focusable descendant joins the sequential focus
// order, one that has one is left out. The panes of this shell always hold
// focusable descendants (the rail its rows, the drawer its controls, the
// conversation the disclosure of the execution log), so the engine default
// never rescues them. WebKit has no such default at all.
//
// So the attribute is not the fact - the fact is where the Tab key actually
// stops, and whether the arrow keys move the conversation once it has the
// focus.
//
// This script drives a headless Chromium over the DevTools protocol and
// records, for the page under test:
//   - the attributes of the three scroll panes of the shell,
//   - the elements the Tab key stops at, in order, and which panes it reaches,
//   - whether the arrow keys scroll the conversation pane once it has focus.
//
// With --rule it measures the engine instead of the app: a synthetic page
// holds scroll containers that differ only in what they contain, so the rule
// the engine follows is named rather than guessed.
//
// Node >= 22 is enough: it brings its own WebSocket, so no browser-automation
// dependency is added.
//
//   node harness/session-keyboard-check.mjs \
//     --url '/harness/index.html?view=session&turns=40' --out /tmp/kb-shell.json
//   node harness/session-keyboard-check.mjs \
//     --url '/harness/narrow-window.html?view=session&drawer=open' --out /tmp/kb-fixture.json
//   node harness/session-keyboard-check.mjs --rule --out /tmp/kb-rule.json
//
// The browser is taken from LIBRAVION_CHECK_BROWSER, then from the usual
// install paths.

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

const url = argument('url', '/harness/index.html?view=session&turns=40')
const outPath = argument('out', '')
const maxPresses = Number(argument('presses', '300'))
// The scroll surface under test: the conversation by default, a code block
// or a table when the reading surface is the subject.
const paneSelector = argument('pane', '.alpha2-stream')
// A surface can be made to overflow on purpose, so the focus contract of a
// surface that does not overflow today can still be measured.
const widenSelector = argument('widen', '')
const widenWidth = Number(argument('width', '2400'))
// Focus a child of the surface instead of the surface itself: a container
// that holds focusable children is scrolled by the engine when one of them
// holds the focus.
const focusChild = process.argv.includes('--focus-child')
// A screenshot of the focused surface, so the focus ring can be looked at.
const shotPath = argument('shot', '')
// The key the arrow test presses. A code block scrolls sideways, the
// conversation scrolls down.
const arrowKey = argument('arrow', 'ArrowDown')
// How often the arrow key is pressed. A short list stays inside the visible
// box, so a surface that only scrolls past the fold needs more presses.
const arrowPresses = Number(argument('arrow-presses', '5'))
// A surface can be opened before the measurement, the way the native probe
// does it, so both engines measure the same surface.
const openEvent = argument('open', '')
const expectSelector = argument('expect', '')
// Focus a controller instead of the surface itself (the combobox pattern).
const focusSelector = argument('focus', '')
// A surface that only overflows with a lot of data can be constrained, so
// its contract can be measured in the state the product is in when the data
// is long.
const forceOverflowSelector = argument('force-overflow', '')
const ARROW_KEYS = {
  ArrowDown: { windows: 40, native: 125 },
  ArrowUp: { windows: 38, native: 126 },
  ArrowRight: { windows: 39, native: 124 },
  ArrowLeft: { windows: 37, native: 123 },
}
const ruleOnly = process.argv.includes('--rule')
// The inventory of the controls of the page: how many there are, which of
// them declare a place in the focus order, and which of them the user
// cannot see. The native walk says where the Tab key stops; this says what
// it had to stop at.
const controlsOnly = process.argv.includes('--controls')
const CONTROL_PROBE = `(() => {
  const selector = 'button, a[href], input, select, textarea, summary, [role="button"], [tabindex]'
  const rows = []
  for (const el of document.querySelectorAll(selector)) {
    if (el.hasAttribute('disabled')) continue
    if (el.getAttribute('aria-hidden') === 'true') continue
    if (el.closest('[inert]')) continue
    const style = getComputedStyle(el)
    const rects = el.getClientRects()
    const cls = typeof el.className === 'string' ? el.className : ''
    rows.push({
      tag: el.tagName.toLowerCase(),
      cls: cls.split(/\\s+/).slice(0, 3).join('.'),
      label: el.getAttribute('aria-label') || '',
      tabIndexAttr: el.getAttribute('tabindex'),
      visible: rects.length > 0 && style.display !== 'none' && style.visibility !== 'hidden',
      painted: Number(style.opacity) > 0.05,
      size: rects.length > 0 ? [Math.round(rects[0].width), Math.round(rects[0].height)] : [0, 0],
    })
  }
  const byTag = {}
  for (const row of rows) byTag[row.tag] = (byTag[row.tag] || 0) + 1
  const withoutIndex = rows.filter(row => row.tabIndexAttr === null)
  const invisible = rows.filter(row => !row.visible || !row.painted)
  const zeroSized = rows.filter(row => row.visible && row.size[0] === 0 && row.size[1] === 0)
  return {
    total: rows.length,
    rows: rows.map(row => ({ tag: row.tag, cls: row.cls, label: row.label, tabIndexAttr: row.tabIndexAttr, visible: row.visible, painted: row.painted })),
    byTag,
    withoutExplicitIndex: withoutIndex.length,
    withoutExplicitIndexSample: withoutIndex.slice(0, 10).map(row => row.tag + '.' + row.cls),
    invisible: invisible.length,
    invisibleSample: invisible.slice(0, 6).map(row => row.tag + '.' + row.cls + ' visible=' + row.visible + ' painted=' + row.painted),
    zeroSized: zeroSized.length,
    zeroSizedSample: zeroSized.slice(0, 6).map(row => row.tag + '.' + row.cls),
  }
})()`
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

// The three scroll panes of the shell. The conversation is the reading
// surface; the rail carries the session and project lists; the drawer carries
// the activity record.
const PANES = [
  ['conversation', '.alpha2-stream'],
  ['rail', '.alpha2-side-scroll'],
  ['activity', '.alpha2-drawer-body'],
]
const PANES_JSON = JSON.stringify(PANES)

// A synthetic page for the engine rule: the containers differ only in what
// they hold, so the order the Tab key produces names the rule.
const RULE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
  .box { height: 120px; overflow-y: auto; border: 1px solid #ccc; }
  .tall { height: 600px; }
  .flexcol { display: flex; flex-direction: column; height: 200px; }
  .flexcol > .box { flex: 1; min-height: 0; }
</style></head><body>
  <div class="box" id="plain"><div class="tall">A</div></div>
  <div class="box" id="withbutton"><button id="inner">b</button><div class="tall">B</div></div>
  <div class="box" id="container" style="container-type: size"><div class="tall">C</div></div>
  <div class="flexcol"><div class="box" id="flexchild"><div class="tall">D</div></div></div>
  <div class="box" id="explicit" tabindex="0"><div class="tall">E</div></div>
  <div class="box" id="nested"><div class="box" id="inner-scroller"><div class="tall">F</div></div></div>
  <button id="after">z</button>
</body></html>`

const RULE_PROBE = `(() => {
  const out = { containers: {}, userAgent: navigator.userAgent }
  for (const id of ['plain', 'withbutton', 'container', 'flexchild', 'explicit', 'nested', 'inner-scroller']) {
    const el = document.getElementById(id)
    if (!el) continue
    out.containers[id] = {
      tabIndex: el.tabIndex,
      scrollable: el.scrollHeight > el.clientHeight + 1,
      focusableDescendants: [...el.querySelectorAll('*')].filter(child => child.tabIndex >= 0).length,
    }
  }
  return out
})()`

// ---------------------------------------------------------------- the browser

const profile = mkdtempSync(path.join(tmpdir(), 'lv-session-keyboard-'))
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

const readPanes = () => evaluate(`(() => {
  const panes = {}
  for (const [name, selector] of ${PANES_JSON}) {
    const el = document.querySelector(selector)
    if (!el) { panes[name] = null; continue }
    // The engine counts every focusable descendant, not only the elements a
    // shortcut selector would find: a disclosure (summary) is focusable too.
    const descendants = [...el.querySelectorAll('*')].filter(child => child.tabIndex >= 0)
    panes[name] = {
      tabIndex: el.tabIndex,
      tabIndexAttr: el.getAttribute('tabindex'),
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label'),
      scrollable: el.scrollHeight > el.clientHeight + 1,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      focusableDescendants: descendants.length,
      focusableDescendantSample: descendants.slice(0, 4).map(child => {
        const cls = typeof child.className === 'string' ? child.className : ''
        return child.tagName.toLowerCase() + '.' + cls.split(/\\s+/).slice(0, 2).join('.')
      }),
    }
  }
  return panes
})()`)

// The focus walk reads the element that actually holds the focus. Each element
// gets a stable number for the run, so the walk can tell "the focus came back
// to where it started" from "the focus landed on another element that looks
// the same".
const readFocus = () => evaluate(`(() => {
  const el = document.activeElement
  if (!el) return { key: 'none', terminal: true }
  if (el === document.body) return { key: 'body', terminal: true }
  const store = window.__libravionKeyboard || (window.__libravionKeyboard = { ids: new WeakMap(), seq: 0 })
  if (!store.ids.has(el)) { store.seq += 1; store.ids.set(el, store.seq) }
  const cls = typeof el.className === 'string' ? el.className : ''
  const panes = ${PANES_JSON}
  const pane = panes.find(([, selector]) => el.matches(selector))
  return {
    key: 'e' + store.ids.get(el),
    tag: el.tagName.toLowerCase(),
    cls: cls.split(/\\s+/).slice(0, 3).join('.'),
    label: el.getAttribute('aria-label') || '',
    pane: pane ? pane[0] : null,
    terminal: false,
  }
})()`)

const focusPane = selector => evaluate(`(() => {
  const el = document.querySelector(${JSON.stringify(selector)})
  if (!el) return null
  const controller = ${focusSelector ? 'document.querySelector(' + JSON.stringify(focusSelector) + ')' : 'null'}
  const child = ${focusChild} ? el.querySelector('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])') : null
  const target = controller || child || el
  target.focus({ preventScroll: true })
  el.scrollTop = 0
  el.scrollLeft = 0
  return {
    focused: document.activeElement === target,
    focusedThePaneItself: document.activeElement === el,
    focusedTag: target.tagName.toLowerCase() + '.' + String(target.className || '').split(' ')[0],
    scrollTop: el.scrollTop,
    scrollLeft: el.scrollLeft,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollable: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
  }
})()`)

const readScroll = selector => evaluate(`(() => {
  const el = document.querySelector(${JSON.stringify(selector)})
  return el ? { scrollTop: el.scrollTop, scrollLeft: el.scrollLeft } : null
})()`)

const pressTab = async () => {
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
  await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
  await sleep(25)
}

const releaseFocus = () => evaluate(`(() => {
  const el = document.activeElement
  if (el && el !== document.body && typeof el.blur === 'function') el.blur()
  return true
})()`)

try {
  await call('Page.enable')
  await call('Runtime.enable')

  if (ruleOnly) {
    const frameId = (await call('Page.getFrameTree')).frameTree.frame.id
    await call('Page.setDocumentContent', { frameId, html: RULE_PAGE })
    await sleep(300)
    const rule = await evaluate(RULE_PROBE)
    await releaseFocus()
    const order = []
    for (let press = 0; press < 24; press += 1) {
      await pressTab()
      const where = await evaluate(`(() => {
        const el = document.activeElement
        if (!el) return 'none'
        if (el === document.body) return 'body'
        return el.id || el.tagName.toLowerCase()
      })()`)
      order.push(where)
      if (order.filter(item => item === where).length > 1) break
    }
    const result = { schema: 'libravion.session-keyboard.v1', mode: 'engine-rule', engine: 'Chromium headless', rule, tabOrder: order }
    if (outPath) writeFileSync(outPath, JSON.stringify(result, null, 1) + '\n')
    console.log(JSON.stringify({ mode: 'engine-rule', rule, tabOrder: order }))
  } else {
    // The app branch is a function of its own, so a measurement that is
    // done here can stop here without leaving the browser behind.
    await (async () => {
    await call('Page.navigate', { url: origin + url })
    // The page announces its own readiness, or the shell has to have mounted.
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
    await sleep(400)

    if (controlsOnly) {
      const controls = await evaluate(CONTROL_PROBE)
      const result = { schema: 'libravion.session-keyboard.v1', mode: 'controls', url, engine: 'Chromium headless', controls }
      if (outPath) writeFileSync(outPath, JSON.stringify(result, null, 1) + '\n')
      console.log(JSON.stringify({ mode: 'controls', controls }))
      return
    }

    // The surface under test is opened first, and the run refuses to go on
    // when it did not mount: a walk on the wrong surface is not evidence.
    let surfaceMounted = true
    if (openEvent) {
      await evaluate(`(() => { window.dispatchEvent(new Event(${JSON.stringify(openEvent)})); return true })()`)
      if (expectSelector) {
        surfaceMounted = false
        for (let attempt = 0; attempt < 60 && !surfaceMounted; attempt += 1) {
          surfaceMounted = await evaluate('!!document.querySelector(' + JSON.stringify(expectSelector) + ')').catch(() => false)
          if (!surfaceMounted) await sleep(100)
        }
      }
      if (!surfaceMounted) {
        const missing = new Error('the surface did not mount: ' + expectSelector)
        missing.code = 'SURFACE_MISSING'
        throw missing
      }
      await sleep(400)
    }

    if (forceOverflowSelector) {
      // A surface that only overflows with a lot of data can be measured by
      // constraining it, so the contract can be checked in the state the
      // product is in when the data is long.
      await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(forceOverflowSelector)})
        if (!el) return false
        el.style.maxHeight = '120px'
        el.style.overflowY = 'auto'
        return true
      })()`)
      await sleep(700)
    }

    if (widenSelector) {
      // The surface is made to overflow on purpose, so its focus contract can
      // be measured even when the fixture fits.
      await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(widenSelector)})
        if (el) el.style.width = ${JSON.stringify(widenWidth + 'px')}
        return !!el
      })()`)
      await sleep(400)
    }

    const panes = await readPanes()

    // The walk starts from a clean slate: whatever held the focus is released
    // first, so the order that follows is the order the Tab key produces.
    // A surface with a controller keeps that focus, so both engines start
    // the walk from the same place.
    if (focusSelector) { await focusPane(paneSelector) } else { await releaseFocus() }

    const stops = []
    const panesReached = []
    let firstKey = null
    for (let press = 0; press < maxPresses; press += 1) {
      await pressTab()
      const stop = await readFocus()
      if (stop.terminal) { stops.push(stop); continue }
      // The first element the walk reaches is the one it has to come back to.
      if (firstKey === null) { firstKey = stop.key; stops.push(stop); continue }
      if (stop.key === firstKey) { stops.push(stop); break }
      stops.push(stop)
      if (stop.pane && !panesReached.includes(stop.pane)) panesReached.push(stop.pane)
    }

    // The arrow keys are the reason the pane has to be focusable: once it
    // holds the focus, the keys have to move the conversation.
    const arrow = { pane: 'conversation', selector: paneSelector }
    const before = await focusPane(arrow.selector)
    if (before && before.scrollable) {
      const key = ARROW_KEYS[arrowKey] || ARROW_KEYS.ArrowDown
      for (let press = 0; press < arrowPresses; press += 1) {
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key: arrowKey, code: arrowKey, windowsVirtualKeyCode: key.windows, nativeVirtualKeyCode: key.native })
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key: arrowKey, code: arrowKey, windowsVirtualKeyCode: key.windows, nativeVirtualKeyCode: key.native })
        await sleep(60)
      }
      const after = await readScroll(arrow.selector)
      arrow.before = before
      arrow.after = after
      arrow.key = arrowKey
      arrow.moved = after ? (after.scrollTop > before.scrollTop || after.scrollLeft > before.scrollLeft) : false
    } else {
      arrow.before = before
      arrow.after = null
      arrow.moved = false
      arrow.note = before ? 'the pane does not scroll in this state' : 'the pane is not on this page'
    }
    if (shotPath) {
      // The surface is brought into view and focused, so the ring around it
      // is on the picture.
      await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(paneSelector)})
        if (!el) return false
        el.scrollIntoView({ block: 'center', inline: 'center' })
        el.focus({ preventScroll: true })
        return document.activeElement === el
      })()`)
      await sleep(400)
      const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      writeFileSync(shotPath, Buffer.from(shot.data, 'base64'))
      console.log('SHOT ' + shotPath)
    }
    // The page is left as it was found: the scroll position and the focus.
    await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(paneSelector)})
      if (el) { el.scrollTop = 0; el.scrollLeft = 0; el.blur() }
      return true
    })()`)

    const result = {
      schema: 'libravion.session-keyboard.v1',
      mode: 'app',
      url,
      engine: 'Chromium headless',
      panes,
      tabOrder: {
        presses: stops.length,
        panesReached,
        conversationReached: panesReached.includes('conversation'),
        stops: stops.map(stop => ({
          key: stop.key,
          tag: stop.tag || null,
          cls: stop.cls || null,
          label: stop.label || null,
          pane: stop.pane || null,
        })),
      },
      arrowScroll: arrow,
    }
    if (outPath) writeFileSync(outPath, JSON.stringify(result, null, 1) + '\n')
    console.log(JSON.stringify({
      url,
      panes: Object.fromEntries(Object.entries(panes).map(([name, value]) => [name, value ? {
        tabIndex: value.tabIndex, role: value.role, label: value.label,
        scrollable: value.scrollable, focusableDescendants: value.focusableDescendants,
      } : null])),
      tabOrder: { presses: result.tabOrder.presses, panesReached },
      arrowScroll: { moved: arrow.moved, before: before?.scrollTop ?? null, after: arrow.after?.scrollTop ?? null },
    }))
  })()
  }
} catch (error) {
  // A surface that did not mount is a finding of its own: the run says so
  // and stops, instead of walking a page that is not the one under test.
  if (error && error.code === 'SURFACE_MISSING') {
    const result = { schema: 'libravion.session-keyboard.v1', mode: 'app', url, engine: 'Chromium headless',
      surface: { expected: expectSelector, mounted: false } }
    if (outPath) writeFileSync(outPath, JSON.stringify(result, null, 1) + '\n')
    console.error(String(error.message || error))
    process.exitCode = 4
  } else {
    throw error
  }
} finally {
  ws.close()
  child.kill()
  // The browser may still be writing to its profile, so the removal is
  // retried and never fails the run.
  await sleep(300)
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch {
    // The profile lives in the temporary directory; the system cleans it up.
  }
  await server.close()
}
