// Dev-only: the native counterpart of scroll-container-audit.mjs.
//
// The browser audit walks the scroll containers of the shell in the browser
// engine. The gaps of the engine the macOS app ships with were found one
// surface at a time, by hand. This script runs the same inventory in
// WKWebView, over the same states, so the two engines can be compared
// instead of one of them being the blind one.
//
//   node harness/native-scroll-audit.mjs --out <dir>
//   node harness/native-scroll-audit.mjs --out <dir> --binary /tmp/webkit-keyboard
//
// The probe is compiled when the binary is missing. Node >= 22 is enough.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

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

const outDir = path.resolve(argument('out', path.join(desktopRoot, '..', '..', 'reports', 'native-scroll-audit')))
const binary = argument('binary', '/tmp/webkit-keyboard')
const only = argument('only', '')

// The states the user reaches. The same list as the browser audit, so the
// two engines are compared over the same surfaces.
const MANY = 'perf=60'
const clickChip = "(() => { const b = [...document.querySelectorAll('button.control-chip')].find(n => n.textContent.includes('工程')); if (!b) return false; b.click(); return true })()"
const clickPill = "(() => { const b = document.querySelector('button.alpha2-activity-pill'); if (!b) return false; b.click(); return true })()"

const STATES = [
  { name: 'shell-home', path: '/harness/index.html?' + MANY, expect: '.alpha2' },
  { name: 'shell-session', path: '/harness/index.html?view=session&turns=40&' + MANY, expect: '.alpha2-stream' },
  { name: 'shell-session-wide', path: '/harness/index.html?view=session&code=1', expect: '.lr-md-pre' },
  { name: 'shell-resources', path: '/harness/index.html?' + MANY, open: 'libravion:open-resources', expect: 'section.local-resources' },
  { name: 'shell-identity', path: '/harness/index.html?' + MANY, open: 'libravion:open-identity', expect: 'section.identity-page' },
  { name: 'shell-diagnostics', path: '/harness/index.html?' + MANY, open: 'libravion:open-diagnostics', expect: '.diagnostic-commands' },
  { name: 'shell-updates', path: '/harness/index.html?' + MANY, open: 'libravion:open-updates', expect: '.software-update-settings-card' },
  { name: 'shell-agents', path: '/harness/index.html?' + MANY, open: 'libravion:open-agent-settings', expect: 'section.agent-account' },
  { name: 'shell-search', path: '/harness/index.html?' + MANY, open: 'libravion:open-search', expect: 'dialog.session-search[open]', scope: 'dialog.session-search' },
  { name: 'shell-quota', path: '/harness/index.html?' + MANY, open: 'libravion:open-quota', expect: 'dialog.quota-dialog[open]', scope: 'dialog.quota-dialog' },
  { name: 'shell-engineering', path: '/harness/index.html?view=session&' + MANY, script: clickChip, expect: 'aside.eng-panel' },
  { name: 'shell-activity', path: '/harness/index.html?view=session&turns=40&' + MANY, script: clickPill, expect: 'aside.alpha2-drawer' },
  { name: 'fixture-session', path: '/harness/narrow-window.html?view=session&drawer=open', expect: '.alpha2-stream' },
  { name: 'fixture-project', path: '/harness/narrow-window.html?view=project&drawer=open', expect: '.alpha2-project' },
].filter(state => !only || state.name === only)

if (!existsSync(binary)) {
  console.log('compiling the probe: ' + binary)
  const build = spawnSync('swiftc', ['-O', path.join(here, 'webkit-keyboard.swift'), '-o', binary], { encoding: 'utf8' })
  if (build.status !== 0) {
    console.error(build.stderr || build.stdout || 'the probe did not compile')
    process.exit(2)
  }
}

const server = await createServer({
  root: desktopRoot, configLoader: 'native', logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
})
await server.listen()
const origin = 'http://127.0.0.1:' + server.httpServer.address().port

const results = []
try {
  for (const state of STATES) {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'lv-native-audit-')), 'run.json')
    const args = [
      '--url', origin + state.path,
      '--audit', 'true',
      // The walk has to finish a full cycle of the focus order: with the
      // controls of the app in the order, a cycle is longer than the seven
      // stops it took before, and a walk that stops early calls a reachable
      // surface unreachable.
      '--tabs', '400',
      '--out', file,
    ]
    if (state.open) args.push('--open', state.open)
    if (state.script) args.push('--script', state.script)
    if (state.expect) args.push('--expect', state.expect)
    if (state.scope) args.push('--scope', state.scope)
    // The child is asynchronous on purpose: the page is served by the vite
    // server of this process, and a synchronous child would block it.
    const run = await new Promise(resolve => {
      // The probe runs in a temporary directory: a command line tool without
      // a bundle identifier can resolve its data container against the
      // working directory, and that folder has no business in the tree.
      const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], cwd: tmpdir() })
      let stderr = ''
      child.stderr.on('data', chunk => { stderr += String(chunk) })
      child.on('close', status => resolve({ status, stderr }))
    })
    let payload = null
    try {
      payload = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      payload = null
    }
    const mounted = Boolean(payload && payload.surface && payload.surface.mounted)
    const audit = (payload && payload.audit) || {}
    const containers = audit.containers || []
    const problems = audit.problems || []
    results.push({
      name: state.name,
      path: state.path,
      expect: state.expect || null,
      scope: state.scope || null,
      mounted,
      containers: containers.map(row => ({
        cls: row.tag + '.' + row.cls,
        scrollable: row.scrollable === true,
        tabIndex: row.tabIndex,
        role: row.role ?? null,
        label: row.label ?? null,
        focusableDescendants: row.focusableDescendants,
        focusableControllers: row.focusableControllers,
        mechanism: row.mechanism,
        inTabOrder: row.inTabOrder === true,
      })),
      problems: problems.map(row => row.tag + '.' + row.cls),
      // A walk that ran into the press limit did not finish a cycle of the
      // focus order, so the state says nothing about what it could reach.
      walkTruncated: audit.walkTruncated === true,
      tabStops: (audit.stops || []).map(stop => stop.cls || stop.key),
      tabStopDetail: (audit.stops || []).map(stop => ({
        tag: stop.tag || null,
        cls: stop.cls || null,
        label: stop.label || null,
      })),
      probeError: (payload && payload.auditError) || (run.status !== 0 ? 'the probe did not finish: ' + String(run.stderr || '').trim().split('\n')[0] : ''),
    })
    process.stdout.write((mounted ? 'ok   ' : 'MISS ') + state.name +
      ' containers=' + containers.length +
      ' scrollable=' + containers.filter(row => row.scrollable === true).length +
      ' unreachable=' + problems.length +
      ' stops=' + ((audit.stops || []).length) + '\n')
    for (const problem of problems) process.stdout.write('       ! ' + problem + '\n')
  }

  mkdirSync(outDir, { recursive: true })
  const unreachable = results.reduce((sum, state) => sum + state.problems.length, 0)
  writeFileSync(path.join(outDir, 'native-scroll-audit.json'), JSON.stringify({
    schema: 'libravion.native-scroll-audit.v1',
    engine: 'WKWebView (the engine the macOS app ships with)',
    probe: 'apps/desktop/harness/webkit-keyboard.swift --audit true, run by apps/desktop/harness/native-scroll-audit.mjs',
    mechanisms: {
      'tab-stop': 'the Tab key stops on the container',
      'focusable-children': 'the container holds children the user can tab into',
      'aria-controller': 'a focusable controller owns the container through aria-controls',
    },
    coverage: {
      states: results.length,
      mounted: results.filter(state => state.mounted).length,
      unmounted: results.filter(state => !state.mounted).length,
      unreachable,
      // A walk that ran into the press limit did not finish a cycle of the
      // focus order. Such a state says nothing about what it could reach.
      truncated: results.filter(state => state.walkTruncated).length,
      engine: '原生 WKWebView。本审计只量原生引擎；浏览器引擎的同名审计是 harness/scroll-container-audit.mjs。',
    },
    states: results,
  }, null, 1) + '\n')
  const truncated = results.filter(state => state.walkTruncated).length
  console.log('NATIVE_SCROLL_AUDIT states=' + results.length +
    ' unmounted=' + results.filter(state => !state.mounted).length +
    ' unreachable=' + unreachable +
    ' truncated=' + truncated +
    ' out=' + outDir)
  if (truncated > 0) {
    // The walk of these states did not finish a cycle, so "no unreachable
    // surface" is not a fact about them. The run says so instead of
    // reporting a clean number it cannot stand behind.
    console.error('the focus walk was truncated in ' + truncated + ' states: ' +
      results.filter(state => state.walkTruncated).map(state => state.name).join(', '))
    process.exitCode = 5
  }
} finally {
  await server.close()
}
