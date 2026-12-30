// Dev-only: inventory every scroll container of the shell and check whether
// the keyboard can reach it.
//
// The panes of the Alpha.2 shell were fixed one by one. The shell has more
// than those three: every list that grows with the workspace is a scroll
// container of its own. Whether such a container can be scrolled with the
// keyboard depends on the engine and on what it holds, so the inventory is
// measured instead of assumed:
//   - the container is marked with a number before the walk,
//   - the Tab key is pressed until the focus comes back to where it started,
//   - every stop is matched against the marked containers.
//
// A container is reachable when one of three mechanisms holds:
//   - tab-stop: the Tab key stops on the container itself,
//   - focusable-children: it holds children the user can really tab into
//     (visible, not inert, not disabled),
//   - aria-controller: a focusable controller owns it through aria-controls,
//     which is the combobox pattern. That mechanism is only claimed by the
//     wiring; whether the controller really scrolls the container is measured
//     separately, by the keyboard probe.
//
// Every state names the surface it means to open, and the walk refuses to
// report on a surface that did not mount:
//   - prepare opens the surface (an event the shell already listens for),
//   - expect must be on the page before the walk starts,
//   - scope limits the inventory to one overlay, because a modal keeps the
//     Tab key inside itself and the rest of the page is not reachable then.
//
//   node harness/scroll-container-audit.mjs --out <dir>
//   LIBRAVION_CHECK_BROWSER=<chrome> node harness/scroll-container-audit.mjs --out <dir>

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

const outDir = path.resolve(argument('out', path.join(desktopRoot, '..', '..', 'reports', 'scroll-audit')))
const maxPresses = Number(argument('presses', '300'))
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

const openEvent = name => "window.dispatchEvent(new Event('" + name + "'))"

// A long session list, so the lists of the shell really overflow. The
// harness grows the list of the host store; the visual matrix does not use
// this parameter, so the delivered pixels stay reproducible.
const MANY = 'perf=60'

// The states the user actually reaches. The shell answers the first five
// states without a click; every other state opens the surface it audits.
const STATES = [
  { name: 'shell-home', path: '/harness/index.html', expect: '.alpha2' },
  { name: 'shell-session', path: '/harness/index.html?view=session&turns=40', expect: '.alpha2-stream' },
  // An answer with a code block and a table that overflow their own box.
  { name: 'shell-session-wide', path: '/harness/index.html?view=session&code=1', expect: '.lr-md-pre' },
  { name: 'fixture-session', path: '/harness/narrow-window.html?view=session&drawer=open', expect: '.alpha2-stream' },
  { name: 'fixture-project', path: '/harness/narrow-window.html?view=project&drawer=open', expect: '.alpha2-project' },
  {
    name: 'shell-resources',
    path: '/harness/index.html?' + MANY,
    prepare: openEvent('libravion:open-resources'),
    expect: 'section.local-resources',
    note: '本地资源库',
  },
  {
    name: 'shell-identity',
    path: '/harness/index.html?' + MANY,
    prepare: openEvent('libravion:open-identity'),
    expect: 'section.identity-page',
    note: '主账户页',
  },
  {
    name: 'shell-diagnostics',
    path: '/harness/index.html?' + MANY,
    prepare: openEvent('libravion:open-diagnostics'),
    expect: '.diagnostic-commands',
    note: '开发者诊断',
  },
  {
    name: 'shell-updates',
    path: '/harness/index.html?' + MANY,
    prepare: openEvent('libravion:open-updates'),
    expect: '.software-update-settings-card',
    note: '软件更新',
  },
  {
    name: 'shell-agents',
    path: '/harness/index.html?' + MANY,
    prepare: openEvent('libravion:open-agent-settings'),
    expect: 'section.agent-account',
    note: 'Agent 与账户（浏览器外壳下落在设置页的 agents 标签）',
  },
  {
    name: 'shell-search',
    path: '/harness/index.html?' + MANY,
    prepare: openEvent('libravion:open-search'),
    expect: 'dialog.session-search[open]',
    scope: 'dialog.session-search',
    note: '会话搜索浮层（模态，Tab 被留在浮层内）',
  },
  {
    name: 'shell-quota',
    path: '/harness/index.html?' + MANY,
    prepare: openEvent('libravion:open-quota'),
    expect: 'dialog.quota-dialog[open]',
    scope: 'dialog.quota-dialog',
    note: '额度中心（模态）',
  },
  {
    name: 'shell-engineering',
    path: '/harness/index.html?view=session&' + MANY,
    prepare: "(() => { const b = [...document.querySelectorAll('button.control-chip')].find(node => node.textContent.includes('工程')); if (!b) return false; b.click(); return true })()",
    expect: 'aside.eng-panel',
    note: '原生工程工作台（会话页顶栏的「工程」入口）',
  },
  {
    name: 'shell-activity',
    path: '/harness/index.html?view=session&turns=40&' + MANY,
    prepare: "(() => { const b = document.querySelector('button.alpha2-activity-pill'); if (!b) return false; b.click(); return true })()",
    expect: 'aside.alpha2-drawer',
    note: '全局 Agent 活动抽屉',
  },
]

const MARK = 'data-lv-scroll-audit'

const profile = mkdtempSync(path.join(tmpdir(), 'lv-scroll-audit-'))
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

// Every element the engine treats as a scroll container, marked with a number
// the walk can read back. A scoped state only looks inside its overlay.
const markScript = scope => `(() => {
  document.querySelectorAll('[' + ${JSON.stringify(MARK)} + ']').forEach(el => el.removeAttribute(${JSON.stringify(MARK)}))
  const root = ${scope ? "document.querySelector(" + JSON.stringify(scope) + ")" : "document"}
  if (!root) return { missingScope: true, containers: [] }
  const focusable = node => {
    if (node.tabIndex < 0) return false
    if (node.hasAttribute('inert') || node.closest('[inert]')) return false
    if (node.getAttribute('aria-hidden') === 'true') return false
    if (typeof node.disabled === 'boolean' && node.disabled) return false
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    return node.getClientRects().length > 0
  }
  const found = []
  let index = 0
  for (const el of root.querySelectorAll('*')) {
    const style = getComputedStyle(el)
    const scrolls = style.overflowX === 'auto' || style.overflowX === 'scroll' ||
      style.overflowY === 'auto' || style.overflowY === 'scroll'
    if (!scrolls) continue
    if (style.display === 'none' || style.visibility === 'hidden') continue
    if (el.getClientRects().length === 0) continue
    index += 1
    el.setAttribute(${JSON.stringify(MARK)}, String(index))
    const descendants = [...el.querySelectorAll('*')].filter(focusable)
    const controllers = el.id
      ? [...document.querySelectorAll('[aria-controls]')].filter(node => node.getAttribute('aria-controls') === el.id)
      : []
    const focusableControllers = controllers.filter(focusable)
    found.push({
      index,
      tag: el.tagName.toLowerCase(),
      cls: (typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(Boolean).slice(0, 3).join('.'),
      id: el.id || null,
      scrollable: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      tabIndex: el.tabIndex,
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label'),
      focusableDescendants: descendants.length,
      focusableDescendantSample: descendants.slice(0, 3).map(child => {
        const cls = typeof child.className === 'string' ? child.className : ''
        return child.tagName.toLowerCase() + '.' + cls.split(/\s+/).slice(0, 2).join('.')
      }),
      controllers: controllers.length,
      focusableControllers: focusableControllers.length,
      controllerSample: focusableControllers.slice(0, 2).map(node => {
        const cls = typeof node.className === 'string' ? node.className : ''
        return node.tagName.toLowerCase() + '.' + cls.split(/\s+/).slice(0, 2).join('.')
      }),
    })
  }
  return { missingScope: false, containers: found }
})()`

// The walk: every stop is matched against the marked containers.
const walkScript = `(() => {
  const el = document.activeElement
  if (!el || el === document.body) return { key: 'body', marked: null }
  const store = window.__libravionAudit = window.__libravionAudit || { ids: new WeakMap(), seq: 0 }
  if (!store.ids.has(el)) { store.seq += 1; store.ids.set(el, store.seq) }
  const cls = typeof el.className === 'string' ? el.className : ''
  return {
    key: 'e' + store.ids.get(el),
    marked: el.getAttribute(${JSON.stringify(MARK)}),
    cls: cls.split(/\s+/).slice(0, 3).join('.'),
  }
})()`

const results = []
const unmounted = []
try {
  await call('Page.enable')
  await call('Runtime.enable')

  for (const state of STATES) {
    await call('Page.navigate', { url: origin + state.path })
    let ready = false
    for (let attempt = 0; attempt < 200 && !ready; attempt += 1) {
      ready = await evaluate(`(() => {
        const flag = document.documentElement.dataset.harnessReady
        if (flag === '1') return true
        if (document.documentElement.dataset.harnessError !== undefined) return true
        return !!document.querySelector('.alpha2-app, .alpha2-sidebar, .alpha2-stream')
      })()`).catch(() => false)
      if (!ready) await sleep(100)
    }
    if (!ready) throw new Error('the page did not mount: ' + state.name)

    if (state.prepare) {
      await evaluate('(() => { ' + state.prepare + ' ; return true })()').catch(() => false)
    }

    // The surface must be on the page before the walk means anything.
    let mounted = false
    for (let attempt = 0; attempt < 60 && !mounted; attempt += 1) {
      mounted = await evaluate('!!document.querySelector(' + JSON.stringify(state.expect) + ')').catch(() => false)
      if (!mounted) await sleep(100)
    }
    if (!mounted) {
      unmounted.push({ name: state.name, expect: state.expect, note: state.note ?? null })
      process.stdout.write('MISS ' + state.name + ' expected ' + state.expect + '\n')
      results.push({
        name: state.name,
        path: state.path,
        note: state.note ?? null,
        mounted: false,
        expect: state.expect,
        scope: state.scope ?? null,
        containers: [],
        problems: [],
        tabPresses: 0,
      })
      continue
    }
    await sleep(500)

    const marked = await evaluate(markScript(state.scope ?? null))
    if (marked.missingScope) throw new Error('the scope of ' + state.name + ' is not on the page: ' + state.scope)
    const containers = marked.containers

    // The focus is released first, so the order that follows is the order the
    // Tab key produces.
    await evaluate(`(() => {
      const el = document.activeElement
      if (el && el !== document.body && typeof el.blur === 'function') el.blur()
      return true
    })()`)

    const stops = []
    const reached = []
    let firstKey = null
    for (let press = 0; press < maxPresses; press += 1) {
      await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
      await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
      await sleep(20)
      const stop = await evaluate(walkScript)
      if (stop.key === 'body') { stops.push(stop); continue }
      if (firstKey === null) { firstKey = stop.key; stops.push(stop); continue }
      if (stop.key === firstKey) { stops.push(stop); break }
      stops.push(stop)
      if (stop.marked && !reached.includes(stop.marked)) reached.push(stop.marked)
    }

    // The marks are only for the walk; the page is left as it was found.
    await evaluate(`(() => {
      document.querySelectorAll('[' + ${JSON.stringify(MARK)} + ']').forEach(el => el.removeAttribute(${JSON.stringify(MARK)}))
      const el = document.activeElement
      if (el && el !== document.body && typeof el.blur === 'function') el.blur()
      return true
    })()`)

    const rows = containers.map(container => {
      const mechanism = reached.includes(String(container.index)) ? 'tab-stop'
        : container.focusableDescendants > 0 ? 'focusable-children'
        : container.focusableControllers > 0 ? 'aria-controller'
        : null
      return {
        ...container,
        inTabOrder: reached.includes(String(container.index)),
        mechanism,
        keyboardReachable: mechanism !== null,
      }
    })
    const problems = rows.filter(row => row.scrollable && !row.keyboardReachable)
    results.push({
      name: state.name,
      path: state.path,
      note: state.note ?? null,
      mounted: true,
      expect: state.expect,
      scope: state.scope ?? null,
      containers: rows,
      problems,
      tabPresses: stops.length,
    })
    process.stdout.write(`ok   ${state.name} containers=${rows.length} scrollable=${rows.filter(r => r.scrollable).length} unreachable=${problems.length} presses=${stops.length}\n`)
    for (const problem of problems) {
      process.stdout.write(`       ! ${problem.tag}.${problem.cls} tabIndex=${problem.tabIndex} role=${problem.role} label=${problem.label}\n`)
    }
    for (const row of rows.filter(item => item.scrollable && item.mechanism === 'aria-controller')) {
      process.stdout.write(`       ~ ${row.tag}.${row.cls} is driven by ${row.controllerSample.join(', ')}\n`)
    }
  }

  mkdirSync(outDir, { recursive: true })
  writeFileSync(path.join(outDir, 'scroll-container-audit.json'), JSON.stringify({
    schema: 'libravion.scroll-container-audit.v1',
    engine: 'Chromium headless',
    probe: 'apps/desktop/harness/scroll-container-audit.mjs',
    mechanisms: {
      'tab-stop': 'the Tab key stops on the container',
      'focusable-children': 'the container holds children the user can tab into',
      'aria-controller': 'a focusable controller owns the container through aria-controls',
    },
    coverage: {
      states: STATES.length,
      mounted: results.filter(row => row.mounted).length,
      unmounted: unmounted.length,
      engine: '浏览器引擎（Chromium headless）。原生 WKWebView 未跑本审计，原生缺口由 webkit-keyboard.swift 单独发现。',
    },
    unmounted,
    states: results,
  }, null, 1) + '\n')
  const total = results.reduce((sum, state) => sum + state.problems.length, 0)
  console.log('SCROLL_AUDIT states=' + results.length + ' unmounted=' + unmounted.length + ' unreachable=' + total + ' out=' + outDir)
  if (unmounted.length) {
    for (const row of unmounted) console.log('       ! ' + row.name + ' did not mount (' + row.expect + ')')
  }
} finally {
  ws.close()
  child.kill()
  await sleep(300)
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch {
    // The profile lives in the temporary directory; the system cleans it up.
  }
  await server.close()
}
