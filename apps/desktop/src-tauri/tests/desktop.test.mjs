import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const read = path => readFileSync(new URL('../' + path, import.meta.url))
const config = JSON.parse(read('tauri.conf.json'))

test('only the production frontend is embedded, without a dev server', () => {
  assert.deepEqual(config.build, { frontendDist: '../dist' })
  const html = read('../dist/index.html').toString()
  const assets = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), m => m[1])
  assert.ok(assets.some(asset => asset.endsWith('.js')))
  for (const asset of assets) {
    assert.match(asset, /^\.\/assets\/[\w.-]+$/)
    assert.ok(read('../dist/' + asset).length > 0)
  }
  const built = readdirSync(new URL('../../dist/assets/', import.meta.url))
  assert.ok(built.some(name => name.endsWith('.woff2')), 'expected bundled woff2 math fonts')
  assert.equal(built.some(name => name.endsWith('.woff') || name.endsWith('.ttf')), false, 'unexpected legacy woff/ttf fonts in bundle')
})

test('the only declared capability grants no plugin permissions', () => {
  const { windows, withGlobalTauri, security } = config.app
  assert.deepEqual(windows, []) // Rust creates the window with navigation guards.
  assert.equal(withGlobalTauri, false)
  assert.equal(security.capabilities.length, 1)
  const [capability] = security.capabilities
  assert.deepEqual(capability.windows, ['main'])
  assert.deepEqual(capability.permissions, [])
  assert.equal(capability.remote, undefined)
  assert.equal(security.assetProtocol?.enable ?? false, false)
  const directives = security.csp.split(';').map(d => d.trim())
  for (const name of ['default-src', 'frame-src', 'form-action']) {
    assert.ok(directives.includes(name + " 'none'"))
  }
  assert.ok(directives.includes("script-src 'self'"))
  assert.ok(directives.includes("style-src 'self'"))
  assert.ok(directives.includes("style-src-attr 'unsafe-inline'"))
  assert.ok(directives.includes("font-src 'self'"))
  assert.ok(directives.includes('connect-src ipc: https://ipc.localhost'))
  assert.equal(config.bundle.externalBin, undefined)
})

test('the Windows application icon contains the standard DPI sizes', () => {
  const ico = read('icons/icon.ico')
  assert.equal(ico.readUInt16LE(2), 1)
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16] || 256)
  for (const px of [16, 24, 32, 48, 64, 256]) assert.ok(sizes.includes(px), String(px))
})
