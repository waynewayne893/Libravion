// Narrow-window containment regression (Track A). The layout numbers come from
// harness/narrow-window-check.mjs in a real browser; these tests keep the
// invariants that can be read without one, so `npm test` fails first.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'
import {
  ACTIVE_SESSION_KEY,
  LONG_ERROR,
  LONG_PATH,
  LONG_ZH_TITLE,
  fixtureGroups,
  fixturePendingDecisions,
  fixtureSessions,
} from '../harness/narrow-window-fixture.ts'
import { buildAgyManifest, buildCodexManifest, buildDshManifest } from '../src/agentCapability.ts'

globalThis.window = globalThis
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
}
globalThis.dispatchEvent = () => true
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
const { Alpha2App } = await loadDesktopModule('/src/Alpha2App.tsx')
after(closeComponentServer)

const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8')
const sheet = source('alpha2-narrow-window.css').replace(/\/\*[\s\S]*?\*\//g, '')
const tokenSheet = source('design-tokens.css')
const tokenValue = name => {
  const match = tokenSheet.match(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*([^;]+);'))
  assert.ok(match, 'token ' + name)
  return match[1].trim()
}
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const declarations = selector => {
  const match = sheet.match(new RegExp(escapeRegExp(selector) + '\\s*\\{([^}]*)\\}'))
  assert.ok(match, 'rule for ' + selector)
  return match[1]
}
// Every block that targets the selector, joined: a selector may be extended in
// more than one place of the sheet (a layout rule and a control recipe).
const allDeclarations = selector => [...sheet.matchAll(new RegExp(escapeRegExp(selector) + '\\s*\\{([^}]*)\\}', 'g'))]
  .map(match => match[1]).join('\n')
  || assert.fail('no rule for ' + selector)

test('the containment sheet loads with the global sheet and ahead of the shell sheets', () => {
  assert.match(source('main.tsx'), /import '\.\/styles\.css'\s*\r?\nimport '\.\/alpha2-narrow-window\.css'/)
  // The dev harness has its own entry and must keep the same order, or a
  // browser check on the real shell would quietly measure the old layout.
  const harness = readFileSync(new URL('../harness/main.tsx', import.meta.url), 'utf8')
  assert.match(harness, /import '\.\.\/src\/styles\.css'[\s\S]*?import '\.\.\/src\/alpha2-narrow-window\.css'[\s\S]*?from '\.\.\/src\/Desktop'/)
  // Every selector starts at the shell root with at least two classes: the
  // sheet precedes alpha2.css and must never depend on source order.
  const selectors = (sheet.match(/([^{}]+)\{/g) ?? [])
    .map(text => text.slice(0, -1).trim())
    .filter(text => text && !text.startsWith('@'))
  assert.ok(selectors.length >= 20)
  for (const selector of selectors) {
    assert.match(selector, /^\.alpha2[ :]/, selector)
    assert.ok((selector.match(/\.[a-z0-9-]+/g) ?? []).length >= 2, 'two classes or more: ' + selector)
  }
})

test('long content is contained: the drawer track cannot grow, actions never shrink', () => {
  const body = declarations('.alpha2 .alpha2-drawer-body')
  assert.match(body, /grid-template-columns:\s*minmax\(0, 1fr\)/)
  assert.match(body, /overflow-x:\s*hidden/)
  assert.match(body, /overflow-wrap:\s*anywhere/)
  const link = declarations('.alpha2 .alpha2-drawer .control-link')
  assert.match(link, /flex:\s*0 0 auto/)
  assert.match(link, /white-space:\s*nowrap/)
  assert.match(declarations('.alpha2 .alpha2-drawer .alpha2-activity-actions'), /flex:\s*0 0 auto/)
  assert.match(declarations('.alpha2 .alpha2-drawer .alpha2-recent-row'), /max-width:\s*100%/)
  // A line clamp shortens the box; without hidden overflow the rest of a long
  // path or error line is painted over the card below it.
  assert.match(declarations('.alpha2 .alpha2-drawer .alpha2-activity-card > .alpha2-activity-title'), /overflow:\s*hidden/)
  assert.match(declarations('.alpha2 .alpha2-drawer .alpha2-activity-card > small'), /overflow:\s*hidden/)
})

test('the title gives way before the top bar actions', () => {
  assert.match(declarations('.alpha2 .alpha2-topbar-left'), /flex:\s*1 1 0/)
  assert.match(declarations('.alpha2 .alpha2-topbar-title'), /min-width:\s*0/)
  assert.match(declarations('.alpha2 .alpha2-topbar-right'), /flex:\s*0 0 auto/)
  assert.match(declarations('.alpha2 .alpha2-topbar-right > *'), /white-space:\s*nowrap/)
  assert.match(declarations('.alpha2 .alpha2-topbar .alpha2-activity-pill'), /white-space:\s*nowrap/)
})

test('below 1024px the rail and the drawer keep their own space instead of covering the chat', () => {
  const narrow = sheet.slice(sheet.indexOf('@media (max-width: 1023px)'))
  assert.ok(narrow, 'narrow block')
  assert.match(narrow, /\.alpha2 \.alpha2-sidebar \{\s*position:\s*static;/)
  assert.match(narrow, /\.alpha2 \.alpha2-drawer \{\s*--alpha2-drawer:[^;]+;\s*position:\s*static;/)
  assert.match(narrow, /\.alpha2:not\(\.is-collapsed\) \{ --alpha2-rail: clamp\(\d+px, \d+vw, \d+px\); \}/)
})

test('a long conversation scrolls inside its stream and leaves the composer in place', () => {
  assert.match(declarations('.alpha2 .alpha2-session'), /height:\s*100%/)
  assert.match(declarations('.alpha2 .alpha2-inline'), /overflow-wrap:\s*anywhere/)
  assert.match(declarations('.alpha2 .alpha2-compose-hint'), /overflow-wrap:\s*anywhere/)
  assert.match(declarations('.alpha2 .alpha2-drawer-body'), /scroll-padding-block:\s*4px/)
})

test('a notice longer than the conversation pane scrolls inside itself and keeps its text column', () => {
  assert.match(declarations('.alpha2 .alpha2-stream'), /container-type:\s*size/)
  const notice = declarations('.alpha2 .alpha2-inline')
  assert.match(notice, /max-height:\s*100cqh/)
  assert.match(notice, /overflow-y:\s*auto/)
  assert.match(notice, /flex-wrap:\s*wrap/)
  const text = declarations('.alpha2 .alpha2-inline > div')
  assert.match(text, /flex:\s*1 1 6rem/)
  assert.match(text, /min-width:\s*6rem/)
  const actions = declarations('.alpha2 .alpha2-inline > :is(.alpha2-inline-actions, .control-chip)')
  assert.match(actions, /flex:\s*0 0 auto/)
  assert.match(actions, /margin-left:\s*auto/)
  assert.match(declarations('.alpha2 .alpha2-inline :is(button, a):focus-visible'), /outline-offset:\s*-2px/)
})

test('the shell controls share one hit area, radius and type scale; the dock and composer are left alone', () => {
  const link = allDeclarations('.alpha2 .alpha2-drawer .control-link')
  assert.match(link, /min-height:\s*24px/)
  assert.match(link, /padding:\s*3px 2px/)
  assert.match(link, /margin:\s*-3px -2px/)
  const brand = declarations('.alpha2 .alpha2-brand-button')
  assert.match(brand, /min-height:\s*30px/)
  assert.match(brand, /border-radius:\s*var\(--lr-radius-md\)/)
  const radius = declarations('.alpha2 :is(.icon, .primary, .control-link):not(.alpha2-agent-dock *, .alpha2-composer *)')
  assert.match(radius, /border-radius:\s*var\(--lr-radius-md\)/)
  assert.match(declarations('.alpha2 .alpha2-inbox-badge'), /font-size:\s*var\(--lr-type-11\)/)
  assert.match(declarations('.alpha2 :is(.alpha2-drawer, .alpha2-palette) :is(.alpha2-risk-badge, .alpha2-activity-risk, .alpha2-activity-card-foot)'), /font-size:\s*var\(--lr-type-11\)/)
  // The rule reads the scale, and the scale still means 11px.
  assert.equal(tokenValue('--lr-type-11'), '11px')
})

test('state, empty states and hints take the secondary ink, one size, and a stronger floating edge', () => {
  const empty = declarations('.alpha2 :is(.alpha2-side-empty, .alpha2-drawer-empty, .alpha2-stream-empty)')
  assert.match(empty, /font-size:\s*var\(--lr-type-12-5\)/)
  assert.equal(tokenValue('--lr-type-12-5'), '12.5px')
  assert.match(empty, /line-height:\s*1\.6/)
  assert.match(empty, /color:\s*var\(--sub\)/)
  assert.match(declarations('.alpha2 :is(.alpha2-side-hint, .alpha2-drawer-foot, .alpha2-activity-risk, .alpha2-activity-card-foot > span:first-child)'), /color:\s*var\(--sub\)/)
  assert.match(declarations('.alpha2 :is(.alpha2-inline-warn, .alpha2-inline-error) small'), /color:\s*var\(--sub\)/)
  assert.match(declarations('.alpha2 .alpha2-overlay .alpha2-palette'), /border-color:\s*var\(--border\)/)
})

test('the offline fixture is long, unbroken and carries nothing from a real machine', () => {
  const sessions = fixtureSessions()
  assert.ok(sessions.length >= 55, 'a list long enough to scroll')
  assert.ok(sessions.some(item => item.key === ACTIVE_SESSION_KEY))
  for (const hostile of [LONG_ZH_TITLE, LONG_PATH, LONG_ERROR]) {
    // 50 CJK characters already run to 600px: twice the widest drawer.
    assert.ok(hostile.length >= 50)
    assert.doesNotMatch(hostile, /\s/, 'no break opportunity')
  }
  assert.doesNotMatch(LONG_PATH + LONG_ERROR, /Users|Home|86191/)
  const groups = fixtureGroups(sessions)
  const lastGroup = groups[groups.length - 1]
  assert.equal(lastGroup.label, '更早')
  assert.ok(lastGroup.items.slice(-2).some(item => item.key === ACTIVE_SESSION_KEY), 'current session near the end')
  const running = sessions.filter(item => item.status === 'running')
  assert.equal(running.length, 3)
  assert.ok(running.every(item => item.stopToken), 'every running row can be stopped')
  assert.equal(fixturePendingDecisions().length, 3)
})

const capabilityState = {
  status: 'ready',
  capabilities: {
    version: 1,
    profiles: [
      { profile: 'chatOnly', available: true },
      { profile: 'engineeringReadOnly', available: false },
      { profile: 'controlledWorkspaceWrite', available: false },
      { profile: 'controlledToolExecution', available: false },
    ],
    nativeApproval: false,
    fileAccess: false,
    tools: false,
    engineeringDispatch: false,
    cancelActiveTurn: true,
    strictMediumVerified: false,
  },
}

function baseProps(overrides = {}) {
  const state = {
    label: 'Fixture', connected: true, blocked: false, reason: null, runtime: 'rt', transport: 'acp',
    hello: null, jobActive: 1, connecting: false, lastError: null, safeToStart: true,
    autoReconnectUsed: false, manualDisconnect: false, next: null,
    install: { available: true }, quota: { status: 'unknown', detail: '', buckets: [] },
  }
  const catalog = { modelConfigId: 'model', effortConfigId: 'effort', models: [], efforts: [], currentModel: null, currentEffort: null }
  const sessions = fixtureSessions(1_700_000_000_000)
  return {
    light: false,
    onToggleTheme() {},
    manifests: [
      buildCodexManifest({ models: [], capabilityState, adapterBlocked: false, adapterWarning: null, connected: true }),
      buildDshManifest({ state, catalog, installedVersion: '0.3.0-rc.4' }),
      buildAgyManifest({ state, catalog, isolation: { safe: true, proven: true } }),
    ],
    sessions,
    groups: fixtureGroups(sessions, 1_700_000_000_000),
    activeSessionKey: ACTIVE_SESSION_KEY,
    onSelectSession() {},
    projects: [{ id: 1, name: 'Libravion' }],
    activeProjectId: 1,
    onSelectProject() {},
    onCreateProject() {},
    onSendCodex: async () => true,
    onSendPreview: async () => true,
    onStartCodexSession: async () => true,
    onStartPreviewSession: async () => true,
    onStopCodex() {},
    onStopPreview() {},
    onPreviewConnect() {},
    onPreviewDisconnect() {},
    onPreviewResume() {},
    onPreviewReconcile() {},
    onPreviewRecheckConfig() {},
    onCheckStatus() {},
    onReconnect() {},
    onOpenDiagnostics() {},
    codexView: null,
    previewView: null,
    previewNotice: null,
    onCodexDraftChange() {},
    onPreviewDraftChange() {},
    onCodexModelChange() {},
    onPreviewModelChange() {},
    pendingDecisions: fixturePendingDecisions(),
    onCopyDiagnosticBundle() {},
    diagnosticCopyState: '',
    agentAccountPanel: null,
    diagnosticsPanel: null,
    projectPanel: null,
    capabilityState,
    previewSnapshot: null,
    projectName: null,
    ...overrides,
  }
}

// Every ref-backed element answers scrollIntoView and records who asked.
async function mount(props, calls = []) {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Alpha2App, props), {
      createNodeMock: element => ({
        focus() { calls.push({ element, focus: true }) },
        scrollIntoView(arg) { calls.push({ element, arg }) },
      }),
    })
  })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  return renderer
}

const button = (renderer, label) =>
  renderer.root.findAll(node => node.type === 'button' && node.props['aria-label'] === label)[0]
const railScrolls = calls => calls.filter(call =>
  call.arg?.block === 'nearest' && call.element.type === 'button' &&
  typeof call.element.props.className === 'string' && call.element.props.className.includes('alpha2-session-row is-active'))

test('the rail brings the current session into view whenever the list is shown', async () => {
  const calls = []
  const r = await mount(baseProps(), calls)
  try {
    assert.equal(railScrolls(calls).length, 1, 'on first show')
    await act(async () => button(r, '收起侧栏').props.onClick())
    assert.equal(railScrolls(calls).length, 1, 'a hidden list does not scroll')
    await act(async () => button(r, '展开侧栏').props.onClick())
    assert.equal(railScrolls(calls).length, 2, 'the list is rebuilt on expand and scrolls again')
    const active = r.root.findAll(node => node.type === 'button' && node.props['aria-current'] === true &&
      typeof node.props.className === 'string' && node.props.className.includes('alpha2-session-row'))
    assert.equal(active.length, 1)
    assert.match(active[0].props.className, /alpha2-session-row is-active/)
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('the rail leaves the list alone when nothing is current', async () => {
  const calls = []
  const r = await mount(baseProps({ activeSessionKey: null }), calls)
  try {
    assert.equal(railScrolls(calls).length, 0)
    assert.equal(r.root.findAll(node => node.props['aria-current'] === true).length, 1, 'only the project row is current')
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('the current project row is marked the same way as the current session row', async () => {
  const r = await mount(baseProps(), [])
  try {
    const rows = r.root.findAll(node => node.type === 'button' && typeof node.props.className === 'string' &&
      node.props.className.startsWith('alpha2-project-row'))
    const current = rows.filter(node => node.props['aria-current'] === true)
    assert.equal(current.length, 1)
    assert.match(current[0].props.className, /is-active/)
    assert.match(textOf(current[0]), /Libravion/)
  } finally {
    await act(async () => { r.unmount() })
  }
})

test('Escape inside the activity drawer closes it and returns focus to its entry', async () => {
  let handler = null
  const original = { add: document.addEventListener, remove: document.removeEventListener }
  document.addEventListener = (type, fn) => { if (type === 'keydown') handler = fn }
  document.removeEventListener = (type, fn) => { if (handler === fn) handler = null }
  const calls = []
  try {
    const r = await mount(baseProps(), calls)
    const drawers = () => r.root.findAll(node => node.type === 'aside' && node.props['aria-label'] === '全局 Agent 活动')
    const entry = () => r.root.findAll(node => node.type === 'button' && node.props['aria-label']?.startsWith('全局 Agent 活动'))[0]
    assert.equal(handler, null, 'nothing listens while the drawer is closed')
    await act(async () => entry().props.onClick())
    assert.equal(drawers().length, 1)
    assert.equal(typeof handler, 'function')
    await act(async () => handler({ key: 'Escape', defaultPrevented: false, target: { closest: () => null } }))
    assert.equal(drawers().length, 1, 'Escape in the conversation is not meant for the drawer')
    let stopped = false
    await act(async () => handler({
      key: 'Escape', defaultPrevented: false,
      target: { closest: selector => selector === '.alpha2-drawer' ? {} : null },
      stopPropagation() { stopped = true },
    }))
    assert.equal(drawers().length, 0)
    assert.equal(stopped, true, 'the overlay never also closes a palette behind it')
    assert.equal(handler, null, 'the listener leaves with the drawer')
    assert.equal(calls.filter(call => call.focus && call.element.type === 'button' &&
      typeof call.element.props.className === 'string' && call.element.props.className.includes('alpha2-activity-pill')).length, 1)
  } finally {
    document.addEventListener = original.add
    document.removeEventListener = original.remove
  }
})
