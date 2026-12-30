// Dev-only: the same layout matrix as narrow-window-check.mjs, rendered by a
// real WKWebView instead of Chromium.
//
// The shipping macOS app renders in WebKit. There the classic scrollbar takes
// layout width, the font fallback differs and the boot order differs, so a
// Chromium pass cannot stand in for the native engine. This matrix measures
// the same pages in the engine the app actually uses.
//
//   node harness/webkit-matrix.mjs --out ../../reports/webkit --sizes 1440x900,1280x800,900x700
//
// Needs the Xcode command line tools for swiftc. No screen recording
// permission is needed: WebKit takes the picture of itself.

import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
require('../scripts/viteWindowsGuard.cjs')
const { createServer } = await import('vite')

const desktopRoot = fileURLToPath(new URL('../', import.meta.url))
const repoRoot = path.resolve(desktopRoot, '..', '..')
const swiftSource = path.join(desktopRoot, 'harness', 'webkit-snapshot.swift')

function argument(name, fallback) {
  const index = process.argv.indexOf('--' + name)
  return index === -1 ? fallback : process.argv[index + 1]
}
const label = argument('label', 'run')
const outDir = path.resolve(argument('out', path.join(repoRoot, 'reports', 'webkit', label)))
const sizes = (argument('sizes', '1440x900,1280x800,900x700')).split(',').map(item => {
  const [width, height] = item.split('x').map(Number)
  return { width, height }
})
const only = argument('only', null)
const settleMs = argument('settle-ms', '400')
// A running indicator pulses forever, so two pictures of the same state
// are not the same picture. Freezing the animation makes the comparison
// possible.
const freezeAnimations = process.argv.includes('--freeze-animations')
// The states can come from a file, for the surfaces that live in another
// branch: the workflow library belongs to the branch of Kody, so its states
// only mount in a tree that has it.
const statesFile = argument('states', null)

function buildTool() {
  const binary = path.join(tmpdir(), 'libravion-webkit-snapshot')
  const source = readFileSync(swiftSource, 'utf8')
  const stamp = path.join(tmpdir(), 'libravion-webkit-snapshot.stamp')
  if (existsSync(binary) && existsSync(stamp) && readFileSync(stamp, 'utf8') === source) return binary
  const build = spawnSync('swiftc', ['-O', swiftSource, '-o', binary], { encoding: 'utf8' })
  if (build.status !== 0) {
    console.error(build.stderr || 'swiftc failed')
    process.exit(2)
  }
  writeFileSync(stamp, source)
  return binary
}

// The moment the fixture is built around. The page reads it from the URL
// and the probe pins its clock to it, so the two agree.
const FIXTURE_NOW = 1767225600000

function builtInStates() {
  const list = []
  for (const size of sizes) {
    for (const view of ['home', 'session']) {
      for (const theme of ['dark', 'light']) {
        list.push({ size, view, theme, sidebar: 'expanded', drawer: 'open', notice: null, empty: null, now: FIXTURE_NOW })
      }
    }
  }
  // The boundary states a user meets when the host misbehaves.
  const first = sizes[0]
  for (const notice of ['pending', 'failed', 'disconnected', 'loading']) {
    list.push({ size: first, view: 'session', theme: 'dark', sidebar: 'expanded', drawer: 'closed', notice, empty: null, now: FIXTURE_NOW })
  }
  list.push({ size: first, view: 'session', theme: 'light', sidebar: 'expanded', drawer: 'closed', notice: null, empty: 'messages', now: FIXTURE_NOW })
  // The entry state of a fresh install: the environment admits no Agent, so
  // the guide answers instead of the composer. It lives on the app harness
  // page rather than on the fixture, and the engine the app ships on has to
  // show it as well: the guide is the first thing a new user meets.
  for (const size of sizes) {
    for (const theme of ['dark', 'light']) {
      list.push({
        size, theme, now: FIXTURE_NOW,
        name: 'entry-' + size.width + 'x' + size.height + '-' + theme,
        path: '/harness/index.html?agents=blocked',
        expect: '.workbench-entry',
      })
    }
  }
  return list
}

// The states of a file replace the built-in ones. The file exports an
// array, or a function that builds one from the sizes of the run.
async function states() {
  if (!statesFile) return builtInStates()
  const file = path.resolve(statesFile)
  const mod = await import(pathToFileURL(file).href)
  const list = typeof mod.states === 'function' ? await mod.states(sizes) : mod.states
  if (!Array.isArray(list)) throw new Error('the states file does not export an array: ' + file)
  return list
}

function name(state) {
  // A state with its own name keeps it, so a surface of another branch
  // cannot overwrite the picture of a built-in state.
  if (state.name) return state.size.width + 'x' + state.size.height + '_' + state.name
  const parts = [
    state.size.width + 'x' + state.size.height,
    state.view,
    'sb-' + state.sidebar,
    'dw-' + state.drawer,
    state.theme,
  ]
  if (state.notice) parts.push(state.notice)
  if (state.empty) parts.push('empty-' + state.empty)
  return parts.join('_')
}

function url(origin, state) {
  // A state can point at a page of its own.
  if (state.path) return origin + state.path
  const params = new URLSearchParams({
    view: state.view,
    theme: state.theme,
    sidebar: state.sidebar,
    drawer: state.drawer,
  })
  if (state.notice) params.set('notice', state.notice)
  if (state.empty) params.set('empty', state.empty)
  // The clock of the fixture is pinned: the times of the fixture are
  // relative to the moment of the run, and a picture of the same state has
  // to be the same picture the next day.
  params.set('now', '1767225600000')
  return origin + '/harness/narrow-window.html?' + params.toString()
}

// The page is served by the Vite server in this same process, so the tool has
// to run without blocking the event loop.
function shoot(binary, target, state) {
  const png = path.join(outDir, name(state) + '.png')
  const json = path.join(outDir, name(state) + '.json')
  return new Promise(resolve => {
    const args = [
      '--url', target,
      '--out', png,
      '--json', json,
      '--width', String(state.size.width),
      '--height', String(state.size.height),
      '--wait-ms', '12000',
      '--settle-ms', String(settleMs),
    ]
    // A state can need a click before its surface is on the page, and it
    // names the surface it means: a state whose surface never opens fails
    // instead of producing a picture of a shell that stayed closed.
    if (state.script) args.push('--script', state.script)
    if (state.expect) args.push('--expect', state.expect)
    if (state.afterScript) args.push('--after-script', state.afterScript)
    if (state.expectTimeoutMs) args.push('--expect-timeout-ms', String(state.expectTimeoutMs))
    if (state.lag) args.push('--lag', 'true')
    if (state.watch) args.push('--watch', state.watch)
    if (state.theme) args.push('--theme', state.theme)
    // The clock of the page is pinned, so a picture of a running task
    // carries the same number of seconds every time.
    if (state.now) args.push('--now', String(state.now))
    if (freezeAnimations || state.freezeAnimations) args.push('--freeze-animations', 'true')
    if (state.sampleMs) args.push('--sample-ms', String(state.sampleMs))
    const child = spawn(binary, args, {
      // The probe runs in a temporary directory: a command line tool without
      // a bundle identifier can resolve its data container against the
      // working directory, and that folder has no business in the tree.
      cwd: tmpdir(),
    })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += String(chunk) })
    const timer = setTimeout(() => { child.kill('SIGKILL') }, 120_000)
    child.on('close', code => {
      clearTimeout(timer)
      // The measurement is read even when the run failed: a state whose
      // surface never opened still says how far it got.
      let measurement = null
      try {
        measurement = JSON.parse(readFileSync(json, 'utf8'))
      } catch {
        measurement = null
      }
      rmSync(json, { force: true })
      if (code !== 0) {
        resolve({
          name: name(state),
          error: (stderr.trim() || 'the snapshot tool failed with code ' + code),
          measurement: measurement || null,
        })
        return
      }
      if (!measurement) {
        resolve({ name: name(state), error: 'the snapshot tool wrote no measurement' })
        return
      }
      // A timing reading is only a reading when the engine saw the page
      // as visible: a hidden page has its timers throttled to one tick per
      // second, and the gap would be the throttling.
      const lag = measurement.lag || {}
      const expectedTicks = state.sampleMs ? Math.round(state.sampleMs / 50) : 0
      // The tick count is the proof that the page was not throttled: a
      // hidden page gets one tick per second instead of twenty.
      const lagComparable = !state.lag ||
        (expectedTicks === 0 || (lag.ticks || 0) >= expectedTicks * 0.9)
      resolve({ name: name(state), file: path.basename(png), lagComparable, requestedTheme: state.theme || null, ...measurement })
    })
  })
}

async function main() {
  const watchdog = setTimeout(() => {
    console.error('webkit-matrix exceeded its budget')
    process.exit(4)
  }, 40 * 60_000)
  mkdirSync(outDir, { recursive: true })
  const binary = buildTool()
  const server = await createServer({
    root: desktopRoot,
    configLoader: 'native',
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const results = {
    label,
    engine: 'WKWebView (WebKit) — the engine the macOS app renders in',
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    sizes,
    states: [],
  }
  try {
    for (const state of await states()) {
      if (only && !name(state).includes(only)) continue
      let shot = await shoot(binary, url(origin, state), state)
      // A state whose timing could not be read is run again: the engine
      // hides the page of an app that is not in front, and a hidden page
      // has its timers throttled.
      let attempts = 1
      while (shot.lagComparable === false && attempts < 3) {
        attempts += 1
        shot = await shoot(binary, url(origin, state), state)
      }
      shot.attempts = attempts
      results.states.push(shot)
      if (shot.error) {
        console.log('FAIL ' + shot.name + '  ' + shot.error)
        continue
      }
      console.log(
        'ok   ' + shot.name +
        '  dpr=' + shot.devicePixelRatio +
        '  overflowX=' + (shot.scrollWidth > shot.clientWidth) +
        '  elements=' + shot.overflowCount +
        '  scrollbar=' + shot.scrollbarWidth +
        '  ready=' + shot.harnessReady +
        '  visible=' + (shot.visibilityAtSample || shot.visibilityState) +
        (shot.lagComparable === false ? '  (timing not comparable)' : '') +
        (shot.harnessError ? '  error=' + shot.harnessError : ''),
      )
    }
  } finally {
    await server.close()
  }
  writeFileSync(path.join(outDir, 'webkit-matrix.json'), JSON.stringify(results, null, 2))
  const failed = results.states.filter(state =>
    state.error || state.overflowCount > 0 || state.scrollWidth > state.clientWidth ||
    state.harnessError ||
    // The picture has to carry the theme the run asked for. The probe writes
    // the preference before the shell reads it, so a picture of the wrong
    // theme means the write did not reach the page, and the run says so
    // instead of filing a dark picture under the name of a light one.
    (state.requestedTheme && state.theme !== state.requestedTheme) ||
    // The fixture page announces its readiness. The real shell does not, so
    // there the mounted shell is the proof that the page came up.
    (state.harnessReady !== '1' && !state.shellPresent) ||
    (state.surface && state.surface.mounted === false))
  console.log('WEBKIT_MATRIX states=' + results.states.length + ' failed=' + failed.length + ' out=' + outDir)
  clearTimeout(watchdog)
  if (failed.length) {
    for (const state of failed) console.log('  failed: ' + state.name + ' ' + JSON.stringify(state.error || state.overflow))
    process.exit(1)
  }
}

await main()
