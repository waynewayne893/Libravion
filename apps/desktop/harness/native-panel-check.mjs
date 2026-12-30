// Dev-only: the keyboard behaviour of a floating panel in the engine the
// macOS app ships with.
//
// The browser probe (panel-keyboard-check.mjs) measures the same panel in
// Chromium. This one measures it in WKWebView, by sending real key events
// to the web view and reading what the page reports afterwards: where the
// focus is when the panel opens, whether the Tab key stays inside it,
// whether Escape closes it, and how many presses it takes to reach a panel
// that does not take the focus.
//
// It needs no screen recording permission: the window is transparent and
// the page is measured, not photographed.
//
//   node harness/native-panel-check.mjs --out <file>

import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
require('../scripts/viteWindowsGuard.cjs')
const { createServer } = await import('vite')

const desktopRoot = fileURLToPath(new URL('../', import.meta.url))
const swiftSource = path.join(desktopRoot, 'harness', 'webkit-keyboard.swift')

function argument(name, fallback) {
  const index = process.argv.indexOf('--' + name)
  return index === -1 ? fallback : process.argv[index + 1]
}

const outPath = argument('out', '')
const label = argument('label', 'agent-dock')
const urlPath = argument('url', '/harness/index.html?view=session&turns=40&perf=60')
const trigger = argument('trigger', '.alpha2-agent-chip')
const panel = argument('panel', '.alpha2-agent-popover')

function buildTool() {
  const binary = path.join(tmpdir(), 'libravion-webkit-keyboard')
  const source = readFileSync(swiftSource, 'utf8')
  const stamp = path.join(tmpdir(), 'libravion-webkit-keyboard.stamp')
  if (existsSync(binary) && existsSync(stamp) && readFileSync(stamp, 'utf8') === source) return binary
  const build = spawnSync('swiftc', ['-O', swiftSource, '-o', binary], { encoding: 'utf8' })
  if (build.status !== 0) {
    console.error(build.stderr || 'swiftc failed')
    process.exit(2)
  }
  writeFileSync(stamp, source)
  return binary
}

const binary = buildTool()
const server = await createServer({
  root: desktopRoot,
  configLoader: 'native',
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
})
await server.listen()
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const measurementPath = path.join(tmpdir(), 'libravion-native-panel-' + label + '.json')

const child = spawn(binary, [
  '--url', origin + urlPath,
  '--out', measurementPath,
  '--panel', 'true',
  '--panel-trigger', trigger,
  '--panel-panel', panel,
  '--width', '1440',
  '--height', '900',
  // The probe runs in a temporary directory: a command line tool without a
  // bundle identifier can resolve its data container against the working
  // directory, and that folder has no business in the tree.
], { cwd: tmpdir() })

let stderr = ''
child.stderr.on('data', chunk => { stderr += String(chunk) })
const code = await new Promise(resolve => {
  const timer = setTimeout(() => { child.kill('SIGKILL'); resolve('timeout') }, 120_000)
  child.on('close', value => { clearTimeout(timer); resolve(value) })
})
await server.close()

if (code !== 0) {
  console.error('the native probe failed with code ' + code + ': ' + stderr)
  process.exit(3)
}

const measurement = JSON.parse(readFileSync(measurementPath, 'utf8'))
const result = {
  schema: 'libravion.native-panel.v1',
  engine: 'WKWebView (the engine the macOS app ships with)',
  label,
  url: urlPath,
  trigger,
  panel,
  panel: measurement.panel,
  dialogs: measurement.dialogs,
  panesReached: measurement.panesReached,
  tabPresses: measurement.tabPresses,
}
if (outPath) {
  mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
  writeFileSync(outPath, JSON.stringify(result, null, 1) + '\n')
}
rmSync(measurementPath, { force: true })
console.log(JSON.stringify(result, null, 1))
