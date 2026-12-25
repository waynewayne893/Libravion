// Design shell & component token consumption tests (LIBRAVION-STABLE-S01-WS03B / T6).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { closeComponentServer, loadDesktopModule, React, TestRenderer, act } from './componentHarness.mjs'
import { buildAgyManifest, buildDshManifest } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
}
globalThis.dispatchEvent = () => true
const { AgentPicker } = await loadDesktopModule('/src/AgentPicker.tsx')
after(closeComponentServer)

const srcDir = new URL('../src/', import.meta.url)
const readSrc = name => readFileSync(new URL(name, srcDir), 'utf8')
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '')

const tokensRaw = stripComments(readSrc('design-tokens.css'))
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const block = (selector, text) => {
  const match = text.match(new RegExp(escapeRegExp(selector) + '\\s*\\{([^}]*)\\}'))
  assert.ok(match, 'missing block for ' + selector)
  return match[1]
}
const parseVars = text => Object.fromEntries(
  [...text.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]),
)
const darkTokens = parseVars(block(':root', tokensRaw))
const lightTokens = parseVars(block(":root[data-theme='light']", tokensRaw))
const resolve = (name, theme, depth = 0) => {
  const raw = theme[name] ?? darkTokens[name]
  assert.ok(raw !== undefined, 'missing token ' + name)
  const ref = raw.match(/^var\((--[a-z0-9-]+)\)$/)
  return ref && depth < 8 ? resolve(ref[1], theme, depth + 1) : raw
}
const rgb = value => {
  const match = value.match(/^#([0-9a-fA-F]{6})$/)
  assert.ok(match, 'expected 6-digit hex colour, got ' + value)
  const n = parseInt(match[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const channel = c => {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
const contrast = (a, b) => {
  const l1 = luminance(rgb(a)), l2 = luminance(rgb(b))
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

test('WS-03B: zero hardcoded color literals remain outside design-tokens.css', () => {
  const files = readdirSync(srcDir).filter(f => (f.endsWith('.css') || f.endsWith('.tsx')) && f !== 'design-tokens.css')
  const colorRe = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g
  const hits = []
  for (const name of files) {
    const cleaned = stripComments(readSrc(name))
    const matches = cleaned.match(colorRe)
    if (matches) hits.push({ file: name, matches })
  }
  assert.deepEqual(hits, [], 'unexpected hardcoded color literals: ' + JSON.stringify(hits))
})

test('WS-03B: alpha2.css consumes frozen --lr-* elevation and scrim tokens', () => {
  const alpha2 = stripComments(readSrc('alpha2.css'))
  assert.match(block('.agent-picker-pop', alpha2), /box-shadow:\s*var\(--lr-elevation-dropdown\)/)
  assert.match(block('.alpha2-agent-popover', alpha2), /box-shadow:\s*var\(--lr-elevation-dropdown\)/)
  assert.match(block('.alpha2-overlay', alpha2), /background:\s*var\(--lr-surface-scrim\)/)
  for (const tok of ['--lr-elevation-dropdown', '--lr-elevation-toast', '--lr-elevation-drawer', '--lr-elevation-modal', '--lr-surface-scrim', '--lr-surface-inset', '--lr-surface-panel', '--lr-surface-row-hover', '--lr-border-subtle', '--lr-text-secondary']) {
    assert.ok(darkTokens[tok], 'dark missing ' + tok)
    assert.ok(lightTokens[tok], 'light missing ' + tok)
  }
})

test('WS-03B: locked AgentPicker items meet WCAG AA contrast without opacity washout', () => {
  const alpha2 = stripComments(readSrc('alpha2.css'))
  const locked = block('.agent-picker-item.is-locked', alpha2)
  assert.doesNotMatch(locked, /\bopacity\s*:/, 'locked items must not use opacity washout')
  assert.match(locked, /background:\s*var\(--lr-surface-inset\)/)
  assert.match(locked, /border:\s*1px solid var\(--lr-border-subtle\)/)
  assert.match(locked, /color:\s*var\(--lr-text-secondary\)/)
  for (const [name, theme] of [['dark', darkTokens], ['light', lightTokens]]) {
    const fg = resolve('--lr-text-secondary', theme)
    const insetBg = resolve('--lr-surface-inset', theme)
    const panelBg = resolve('--lr-surface-panel', theme)
    assert.ok(contrast(fg, insetBg) >= 4.5, `${name} fg/inset contrast too low: ${contrast(fg, insetBg).toFixed(2)}`)
    assert.ok(contrast(fg, panelBg) >= 4.5, `${name} fg/panel contrast too low: ${contrast(fg, panelBg).toFixed(2)}`)
  }
})

test('WS-03B: composer action rows wrap cleanly and keep send/stop buttons intact', () => {
  const alpha2 = stripComments(readSrc('alpha2.css'))
  const controlbar = block('.alpha2-controlbar', alpha2)
  assert.match(controlbar, /flex-wrap:\s*wrap/)
  assert.match(controlbar, /min-width:\s*0/)
  assert.match(block('.alpha2-controlbar > *', alpha2), /min-width:\s*0/)
  assert.match(block('.alpha2-send', alpha2), /flex:\s*0 0 auto/)
  assert.match(block('.alpha2-send', alpha2), /white-space:\s*nowrap/)
  assert.match(block('.alpha2-stop', alpha2), /flex:\s*0 0 auto/)
  assert.match(block('.alpha2-stop', alpha2), /white-space:\s*nowrap/)
  assert.match(block('.alpha2-session-actions', alpha2), /flex-wrap:\s*wrap/)
})

test('WS-03B: AgentPicker renders locked items with is-locked class and no bypass action', () => {
  const dsh = buildDshManifest({
    state: {
      label: 'DeepSeek Harness', connected: true, blocked: false, reason: null, runtime: null,
      transport: null, hello: null, jobActive: null, connecting: false, lastError: null,
      safeToStart: true, autoReconnectUsed: false, manualDisconnect: false, next: null,
      install: { available: true, detail: 'synthetic', probe: { state: 'ready', packageVersion: '0.3.0-rc.4' } },
      quota: { status: 'unknown', detail: 'n/a', buckets: [] },
    },
    catalog: {
      modelConfigId: 'model', effortConfigId: 'effort',
      models: [{ group: '', groupName: '', value: 'm1', name: 'M1' }],
      efforts: [], currentModel: 'm1', currentEffort: null,
    },
    installedVersion: '0.3.0-rc.4',
  })
  const agy = buildAgyManifest({ state: undefined, blockedReason: null, installAvailable: true })
  let selected = null
  let renderer
  act(() => {
    renderer = TestRenderer.create(
      React.createElement(AgentPicker, {
        manifests: [dsh, agy],
        agentId: 'deepseek-harness',
        modelId: 'm1',
        thinking: '',
        onAgentChange: id => { selected = id },
        onModelChange: () => {},
        onThinkingChange: () => {},
        idPrefix: 'ws03b',
      }),
    )
  })
  const trigger = renderer.root.findAll(n => n.type === 'button' && n.props.id === 'ws03b-agent')[0]
  assert.ok(trigger, 'agent trigger')
  act(() => { trigger.props.onClick() })
  const lockedNodes = renderer.root.findAll(n => typeof n.props?.className === 'string' && n.props.className.includes('agent-picker-item') && n.props.className.includes('is-locked'))
  assert.equal(lockedNodes.length, 1, 'expected exactly one locked agent item')
  assert.equal(lockedNodes[0].props.onClick, undefined, 'locked agent item must not have a selection handler')
  assert.equal(selected, null)
  act(() => { renderer.unmount() })
})
