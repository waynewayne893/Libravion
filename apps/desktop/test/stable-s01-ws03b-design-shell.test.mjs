// Product shell, Layer 3 component tokens & interaction tests (LIBRAVION-STABLE-S01-WS03B / T6 R2).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { closeComponentServer, loadDesktopModule, React, TestRenderer, act } from './componentHarness.mjs'
import { buildAgyManifest, buildDshManifest } from '../src/agentCapability.ts'
import { TERMINAL_ACTIVITY_STAGES } from '../src/stateContract.ts'

const listeners = new Map()
globalThis.window = globalThis
globalThis.HTMLElement = class {}
globalThis.Node = class {}
globalThis.Event = class { constructor(type) { this.type = type; this.defaultPrevented = false } preventDefault() { this.defaultPrevented = true } stopPropagation() {} }
globalThis.CustomEvent = class extends globalThis.Event { constructor(type, init = {}) { super(type); this.detail = init.detail } }
globalThis.addEventListener = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, new Set())
  listeners.get(type).add(fn)
}
globalThis.removeEventListener = (type, fn) => listeners.get(type)?.delete(fn)
globalThis.dispatchEvent = event => {
  for (const fn of [...(listeners.get(event.type) ?? [])]) fn(event)
  return true
}
globalThis.document = {
  documentElement: { dataset: {} },
  activeElement: null,
  title: '',
  addEventListener: globalThis.addEventListener,
  removeEventListener: globalThis.removeEventListener,
}

const { AgentPicker } = await loadDesktopModule('/src/AgentPicker.tsx')
const { Alpha2Sidebar } = await loadDesktopModule('/src/Alpha2Sidebar.tsx')
const { Alpha2Topbar } = await loadDesktopModule('/src/Alpha2Topbar.tsx')
const { GlobalActivityDrawer } = await loadDesktopModule('/src/GlobalActivityDrawer.tsx')
const { HomeComposer } = await loadDesktopModule('/src/HomeComposer.tsx')
const { UnifiedSessionView } = await loadDesktopModule('/src/UnifiedSessionView.tsx')
const { SettingsView } = await loadDesktopModule('/src/SettingsView.tsx')
const { AgentBottomDock } = await loadDesktopModule('/src/AgentBottomDock.tsx')
const { Alpha2App } = await loadDesktopModule('/src/Alpha2App.tsx')
after(closeComponentServer)

const srcDir = new URL('../src/', import.meta.url)
const readSrc = name => readFileSync(new URL(name, srcDir), 'utf8')
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, '')

const tokensRaw = stripComments(readSrc('design-tokens.css'))
const compRaw = stripComments(readSrc('component-tokens.css'))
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
const compTokens = parseVars(block(':root', compRaw))
const resolve = (name, theme, depth = 0) => {
  const raw = compTokens[name] ?? theme[name] ?? darkTokens[name]
  assert.ok(raw !== undefined, 'missing token ' + name)
  const ref = raw.match(/^var\((--[a-z0-9-]+)\)$/)
  return ref && depth < 12 ? resolve(ref[1], theme, depth + 1) : raw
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

function makeReadyDsh() {
  return buildDshManifest({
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
}

function makeLockedAgy() {
  return buildAgyManifest({ state: undefined, blockedReason: null, installAvailable: true })
}

test('WS-03B R2: zero hardcoded color literals or color-mix() remain outside design-tokens.css across CSS/TSX/TS', () => {
  const files = readdirSync(srcDir).filter(f => (f.endsWith('.css') || f.endsWith('.tsx') || f.endsWith('.ts')) && f !== 'design-tokens.css')
  const colorRe = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/g
  const hits = []
  for (const name of files) {
    const cleaned = stripComments(readSrc(name)).replace(/\/\/[^\n]*/g, '')
    const matches = cleaned.match(colorRe)
    if (matches) hits.push({ file: name, matches })
  }
  assert.deepEqual(hits, [], 'unexpected hardcoded color expressions: ' + JSON.stringify(hits))
})

test('WS-03B R2: Layer 3 component-tokens.css uses pure --lr-* aliases and eliminates raw z-index literals', () => {
  assert.ok(Object.keys(compTokens).length >= 25, 'expected comprehensive --lr-comp-* catalog')
  for (const [k, v] of Object.entries(compTokens)) {
    assert.match(k, /^--lr-comp-/, 'unexpected token name ' + k)
    assert.match(v, /^var\(--lr-[a-z0-9-]+\)$/, `component token ${k} must alias a frozen --lr-* token, got ${v}`)
    const ref = v.slice(4, -1)
    assert.ok(darkTokens[ref], `component token ${k} references missing token ${ref}`)
  }
  const alpha2 = stripComments(readSrc('alpha2.css'))
  assert.match(alpha2, /@import\s+'\.\/component-tokens\.css';/)
  for (const file of ['alpha2.css', 'engineering.css', 'styles.css']) {
    const css = stripComments(readSrc(file))
    const rawZ = [...css.matchAll(/z-index\s*:\s*(\d+)/g)].map(m => m[0])
    assert.deepEqual(rawZ, [], `${file} still has raw numeric z-index: ${rawZ.join(', ')}`)
  }
  assert.match(block('.agent-picker-pop', alpha2), /box-shadow:\s*var\(--lr-comp-popover-shadow\)/)
  assert.match(block('.alpha2-overlay', alpha2), /background:\s*var\(--lr-comp-scrim-bg\)/)
  assert.match(block('.software-update-banner.is-warning', alpha2), /border-color:\s*var\(--lr-comp-status-warn-border\)/)
  assert.match(block('.software-update-banner.is-error', alpha2), /border-color:\s*var\(--lr-comp-status-danger-border\)/)
})

test('WS-03B R2: locked AgentPicker items use component tokens and meet WCAG AA contrast without opacity', () => {
  const alpha2 = stripComments(readSrc('alpha2.css'))
  const locked = block('.agent-picker-item.is-locked', alpha2)
  assert.doesNotMatch(locked, /\bopacity\s*:/, 'locked items must not use opacity washout')
  assert.match(locked, /background:\s*var\(--lr-comp-locked-bg\)/)
  assert.match(locked, /border:\s*1px solid var\(--lr-comp-locked-border\)/)
  assert.match(locked, /color:\s*var\(--lr-comp-locked-fg\)/)
  for (const [name, theme] of [['dark', darkTokens], ['light', lightTokens]]) {
    const fg = resolve('--lr-comp-locked-fg', theme)
    const insetBg = resolve('--lr-comp-locked-bg', theme)
    const panelBg = resolve('--lr-surface-panel', theme)
    assert.ok(contrast(fg, insetBg) >= 4.5, `${name} fg/inset contrast too low: ${contrast(fg, insetBg).toFixed(2)}`)
    assert.ok(contrast(fg, panelBg) >= 4.5, `${name} fg/panel contrast too low: ${contrast(fg, panelBg).toFixed(2)}`)
  }
})

test('WS-03B R2: composer tail container keeps send/stop right-aligned when wrapped', () => {
  const alpha2 = stripComments(readSrc('alpha2.css'))
  assert.match(block('.alpha2-controlbar', alpha2), /flex-wrap:\s*wrap/)
  assert.match(block('.alpha2-controlbar', alpha2), /min-width:\s*0/)
  assert.match(block('.alpha2-controlbar-tail', alpha2), /margin-left:\s*auto/)
  assert.match(block('.alpha2-controlbar-tail', alpha2), /flex:\s*0 0 auto/)
  assert.match(block('.alpha2-send', alpha2), /white-space:\s*nowrap/)
  assert.match(block('.alpha2-stop', alpha2), /white-space:\s*nowrap/)

  const dsh = makeReadyDsh()
  let homeRenderer, sessionRenderer
  act(() => {
    homeRenderer = TestRenderer.create(React.createElement(HomeComposer, {
      manifests: [dsh], agentId: 'deepseek-harness', modelId: 'm1', thinking: '',
      onAgentChange: () => {}, onModelChange: () => {}, onThinkingChange: () => {},
      text: '', onTextChange: () => {}, onSubmit: () => {}, canSubmit: false, submitHint: '',
      projects: [], projectId: null, onProjectChange: () => {}, light: false,
    }))
    sessionRenderer = TestRenderer.create(React.createElement(UnifiedSessionView, {
      manifest: dsh, title: 'S', messages: [], modelId: 'm1', thinking: '',
      onModelChange: () => {}, onThinkingChange: () => {}, agentId: 'deepseek-harness',
      draft: '', onDraftChange: () => {}, onSend: () => {}, canSend: false, sendHint: '',
      streaming: true, onStop: () => {},
    }))
  })
  assert.equal(homeRenderer.root.findAllByProps({ className: 'alpha2-controlbar-tail' }).length, 1)
  assert.equal(sessionRenderer.root.findAllByProps({ className: 'alpha2-controlbar-tail' }).length, 1)
  act(() => { homeRenderer.unmount(); sessionRenderer.unmount() })
})

test('WS-03B R2: GlobalActivityDrawer uses frozen stateContract terminal stages', () => {
  const src = readSrc('GlobalActivityDrawer.tsx')
  assert.match(src, /from '\.\/stateContract'/)
  assert.match(src, /activityStageIsActive\(stage\)/)
  assert.ok(TERMINAL_ACTIVITY_STAGES.has('completed'))
  const now = Date.now()
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(GlobalActivityDrawer, {
      open: true, onClose: () => {},
      running: [{
        key: 'r1', agentId: 'deepseek-harness', sourceId: '1', title: 'Active task',
        status: 'running', projectId: null, updatedAt: now, stopToken: 'tok',
        activity: { stage: 'replying', startedAt: now - 4000, finishedAt: null },
      }],
      pending: [],
      recent: [{
        key: 'r2', agentId: 'codex', sourceId: '2', title: 'Done task',
        status: 'idle', projectId: null, updatedAt: now, stopToken: null,
        activity: { stage: 'completed', startedAt: now - 6000, finishedAt: now - 2000 },
      }],
      onOpenSession: () => {}, onStopSession: () => {}, onOpenInbox: () => {},
    }))
  })
  try {
    const text = JSON.stringify(renderer.toJSON())
    assert.match(text, /正在处理 · \d+ 秒/)
    assert.match(text, /已完成 · 4 秒/)
  } finally {
    act(() => { renderer.unmount() })
  }
})

test('WS-03B R2: Alpha2Sidebar localizes status tooltips and keeps inbox reachable when collapsed', () => {
  const sessions = [
    { key: 's1', agentId: 'codex', sourceId: '1', title: 'Idle one', status: 'idle', projectId: null, updatedAt: 1, stopToken: null },
    { key: 's2', agentId: 'deepseek-harness', sourceId: '2', title: 'Needs human', status: 'needs_human', projectId: null, updatedAt: 2, stopToken: null },
  ]
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Alpha2Sidebar, {
      collapsed: false, light: false, onToggleCollapsed: () => {},
      groups: [{ label: '今天', items: sessions }], activeKey: 's1',
      onSelectSession: () => {}, onNewSession: () => {}, onOpenSearch: () => {},
      onOpenInbox: () => {}, inboxCount: 2, projects: [], activeProjectId: null,
      onSelectProject: () => {}, onCreateProject: () => {},
    }))
  })
  const dots = renderer.root.findAll(n => typeof n.props?.className === 'string' && n.props.className.includes('status-dot'))
  const titles = dots.map(d => d.props.title)
  assert.deepEqual(titles, ['空闲', '需要你处理'])
  assert.ok(!titles.some(t => ['idle', 'running', 'needs_human', 'error'].includes(t)))
  act(() => { renderer.unmount() })

  let collapsedInboxClicks = 0
  act(() => {
    renderer = TestRenderer.create(React.createElement(Alpha2Sidebar, {
      collapsed: true, light: false, onToggleCollapsed: () => {},
      groups: [], activeKey: null, onSelectSession: () => {}, onNewSession: () => {},
      onOpenSearch: () => {}, onOpenInbox: () => { collapsedInboxClicks++ }, inboxCount: 3,
      projects: [], activeProjectId: null, onSelectProject: () => {}, onCreateProject: () => {},
    }))
  })
  const inboxBtn = renderer.root.findAll(n => n.type === 'button' && String(n.props['aria-label'] || '').includes('收件箱'))[0]
  assert.ok(inboxBtn, 'collapsed rail must keep inbox button')
  act(() => { inboxBtn.props.onClick() })
  assert.equal(collapsedInboxClicks, 1)
  act(() => { renderer.unmount() })
})

test('WS-03B R2: Alpha2Topbar shows warning dot when pendingCount > 0 and nothing running', () => {
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Alpha2Topbar, {
      collapsed: false, onToggleCollapsed: () => {}, light: false, onToggleTheme: () => {},
      title: 'T', runningCount: 0, pendingCount: 2, activityOpen: false, onToggleActivity: () => {},
    }))
  })
  const dot = renderer.root.find(n => typeof n.props?.className === 'string' && n.props.className.includes('status-dot'))
  assert.match(dot.props.className, /is-warning/)
  act(() => { renderer.unmount() })
})

test('WS-03B R2: SettingsView uses Flight Deck copy and AgentBottomDock accepts Ctrl+, and Meta+,', () => {
  const dsh = makeReadyDsh()
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(SettingsView, {
      tab: 'general', onTabChange: () => {}, light: false, onToggleTheme: () => {},
      manifests: [dsh], capabilityState: { liveChatAdmitted: true, detail: '' },
      previewSnapshot: null, agentAccountPanel: null, diagnosticsPanel: null,
      onCopyDiagnosticBundle: () => {}, diagnosticCopyState: '',
    }))
  })
  const text = JSON.stringify(renderer.toJSON())
  assert.match(text, /Deep Space Flight Deck/)
  assert.doesNotMatch(text, /Cobalt Anchor/)
  act(() => { renderer.unmount() })

  let settingsCalls = 0
  act(() => {
    renderer = TestRenderer.create(React.createElement(AgentBottomDock, {
      manifests: [dsh], onSettings: () => { settingsCalls++ }, onAgentSettings: () => {},
    }))
  })
  act(() => {
    globalThis.dispatchEvent(Object.assign(new globalThis.Event('keydown'), { key: ',', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false }))
    globalThis.dispatchEvent(Object.assign(new globalThis.Event('keydown'), { key: ',', ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, isComposing: false, repeat: false }))
  })
  assert.equal(settingsCalls, 2)
  act(() => { renderer.unmount() })
})

test('WS-03B R2: AgentPicker renders locked items without bypass and Alpha2App wires search, Ctrl/Cmd+N, aria-modal & Inbox jump', () => {
  const dsh = makeReadyDsh()
  const agy = makeLockedAgy()
  let selected = null
  let pickerRenderer
  act(() => {
    pickerRenderer = TestRenderer.create(React.createElement(AgentPicker, {
      manifests: [dsh, agy], agentId: 'deepseek-harness', modelId: 'm1', thinking: '',
      onAgentChange: id => { selected = id }, onModelChange: () => {}, onThinkingChange: () => {},
      idPrefix: 'ws03b',
    }))
  })
  const trigger = pickerRenderer.root.findAll(n => n.type === 'button' && n.props.id === 'ws03b-agent')[0]
  act(() => { trigger.props.onClick() })
  const lockedNodes = pickerRenderer.root.findAll(n => typeof n.props?.className === 'string' && n.props.className.includes('agent-picker-item') && n.props.className.includes('is-locked'))
  assert.equal(lockedNodes.length, 1)
  assert.equal(lockedNodes[0].props.onClick, undefined)
  assert.equal(selected, null)
  act(() => { pickerRenderer.unmount() })

  const session = {
    key: 'dsh:s1', agentId: 'deepseek-harness', sourceId: 's1', title: 'Target Session',
    status: 'needs_human', projectId: null, updatedAt: 1, stopToken: null,
  }
  let selectedKey = null
  let appRenderer
  act(() => {
    appRenderer = TestRenderer.create(React.createElement(Alpha2App, {
      light: false, onToggleTheme: () => {}, manifests: [dsh, agy],
      sessions: [session], groups: [{ label: '今天', items: [session] }], activeSessionKey: null,
      onSelectSession: s => { selectedKey = s.key }, projects: [], activeProjectId: null,
      onSelectProject: () => {}, onCreateProject: () => {},
      onSendCodex: async () => false, onSendPreview: async () => false,
      onStartCodexSession: async () => false, onStartPreviewSession: async () => false,
      onStopCodex: () => {}, onStopPreview: () => {}, onPreviewConnect: () => {},
      onPreviewDisconnect: () => {}, onPreviewResume: () => {}, onPreviewReconcile: () => {},
      onPreviewRecheckConfig: () => {}, onCheckStatus: () => {}, onReconnect: () => {},
      onOpenDiagnostics: () => {}, codexView: null, previewView: null, previewNotice: null,
      onCodexDraftChange: () => {}, onPreviewDraftChange: () => {},
      onCodexModelChange: () => {}, onPreviewModelChange: () => {},
      pendingDecisions: [{ id: session.key, typeLabel: '待确认', risk: '需人工', title: 'Check outcome', source: 'Target Session', agentId: 'deepseek-harness' }],
      onCopyDiagnosticBundle: () => {}, diagnosticCopyState: '',
      agentAccountPanel: null, diagnosticsPanel: null, projectPanel: null,
      capabilityState: { liveChatAdmitted: true, detail: '' }, previewSnapshot: null, projectName: null,
    }))
  })

  // libravion:open-search opens aria-modal dialog and Enter selects first session.
  try {
    act(() => { globalThis.dispatchEvent(new globalThis.CustomEvent('libravion:open-search')) })
    const searchDialog = appRenderer.root.find(n => n.type === 'dialog' && n.props['aria-label'] === '搜索会话')
    assert.equal(searchDialog.props['aria-modal'], 'true')
    const searchInput = appRenderer.root.find(n => n.type === 'input' && n.props['aria-label'] === '搜索会话')
    act(() => { searchInput.props.onKeyDown({ key: 'Enter', currentTarget: { value: '' },
      nativeEvent: { isComposing: true }, preventDefault() {} }) })
    assert.equal(selectedKey, null)
    act(() => { searchInput.props.onKeyDown({ key: 'Enter', currentTarget: { value: '' },
      nativeEvent: { isComposing: false }, preventDefault() {} }) })
    assert.equal(selectedKey, 'dsh:s1')

    // Meta+N / Ctrl+N returns to HomeComposer.
    act(() => {
      globalThis.dispatchEvent(Object.assign(new globalThis.Event('keydown'), { key: 'n', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false }))
    })
    assert.equal(appRenderer.root.findAllByProps({ className: 'alpha2-home' }).length, 1)

    // Inbox dialog has aria-modal and jump button to matching session.
    const nodeText = v => typeof v === 'string' ? v : Array.isArray(v) ? v.map(nodeText).join('') : (v && typeof v === 'object' && v.props ? nodeText(v.props.children) : '')
    const inboxTrigger = appRenderer.root.findAll(n => n.type === 'button' && nodeText(n.props.children).includes('收件箱'))[0]
    assert.ok(inboxTrigger, 'expected inbox button')
    act(() => { inboxTrigger.props.onClick() })
    const inboxDialog = appRenderer.root.find(n => n.props?.role === 'dialog' && n.props['aria-label'] === '收件箱')
    assert.equal(inboxDialog.props['aria-modal'], 'true')
    const jumpBtn = inboxDialog.find(n => n.type === 'button' && n.props.children === '前往会话')
    selectedKey = null
    act(() => { jumpBtn.props.onClick() })
    assert.equal(selectedKey, 'dsh:s1')
  } finally {
    act(() => { appRenderer.unmount() })
  }
})

test('AgentPicker keyboard navigation resolves portal listbox, skips locked items, scopes to widget, and restores focus on Escape', () => {
  const prevDoc = globalThis.document
  const listeners = new Map()
  const focusLog = []

  const makeEl = (tag, attrs = {}) => {
    const el = {
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      attrs,
      children: [],
      contains(target) {
        if (target === el) return true
        return el.children.some(c => typeof c.contains === 'function' && c.contains(target))
      },
      focus() {
        mockDoc.activeElement = el
        focusLog.push(el.id || el.attrs.label || el.tagName)
      },
      querySelector() { return null },
      querySelectorAll() { return [] },
    }
    return el
  }

  const triggerEl = makeEl('button', { id: 'portal-test-agent' })
  const rootEl = makeEl('div', { id: 'picker-root' })
  rootEl.children = [triggerEl]

  const opt1 = makeEl('button', { id: 'opt-dsh', role: 'option', label: 'DSH' })
  const opt2 = makeEl('button', { id: 'opt-codex', role: 'option', label: 'Codex' })
  const lockedDiv = makeEl('div', { id: 'locked-agy', label: 'AGY' })
  const lockedLink = makeEl('button', { id: 'locked-reason', label: '查看原因' })
  const outsideInput = makeEl('textarea', { id: 'outside-composer' })

  // Portal listbox lives OUTSIDE rootEl (mirrors FloatingPanel createPortal -> document.body).
  let portalListId = null
  const portalListbox = makeEl('div', { role: 'listbox' })
  portalListbox.children = [opt1, opt2, lockedDiv, lockedLink]
  portalListbox.querySelectorAll = sel => {
    if (sel === 'button[role="option"]:not([disabled])') return [opt1, opt2]
    return []
  }

  const mockDoc = {
    body: null, // keep FloatingPanel inline for TestRenderer while mockDoc.getElementById simulates detached portal
    activeElement: triggerEl,
    getElementById(id) { return id === portalListId ? portalListbox : null },
    addEventListener(type, fn) { listeners.set(type, fn) },
    removeEventListener(type) { listeners.delete(type) },
  }
  globalThis.document = mockDoc

  const makeManifest = (agentId, displayName, ready, selectable = true) => ({
    agentId, badgeCode: agentId.slice(0, 2).toUpperCase(), displayName,
    state: ready ? 'ready' : 'blocked',
    connection: { state: ready ? 'connected' : 'disconnected', detail: ready ? 'ok' : 'blocked' },
    session: { state: 'ready' },
    account: { state: 'unknown', label: '' },
    admission: { liveChat: selectable, detail: selectable ? '' : 'blocked' },
    models: [{ id: 'm1', label: 'M1', supportsThinkingEffort: false, effortOptions: [] }],
  })

  try {
    let renderer
    act(() => {
      renderer = TestRenderer.create(React.createElement(AgentPicker, {
        manifests: [
          makeManifest('deepseek-harness', 'DSH', true, true),
          makeManifest('codex', 'Codex', true, true),
          makeManifest('antigravity', 'AGY', false, false),
        ],
        agentId: 'deepseek-harness', modelId: 'm1', thinking: '',
        onAgentChange: () => {}, onModelChange: () => {}, onThinkingChange: () => {},
        idPrefix: 'portal-test',
      }), {
        createNodeMock(el) {
          if (el.props?.className === 'agent-picker') return rootEl
          if (el.props?.id === 'portal-test-agent') return triggerEl
          return null
        },
      })
    })
    const triggerBtn = renderer.root.find(n => n.type === 'button' && n.props.id === 'portal-test-agent')
    act(() => { triggerBtn.props.onClick() })
    portalListId = renderer.root.find(n => n.props?.role === 'listbox').props.id
    assert.ok(portalListId, 'expected aria-controls / listbox id')
    assert.equal(rootEl.contains(portalListbox), false, 'portal listbox must be detached from root')

    const fireKey = (key, target) => {
      let prevented = false
      const handler = listeners.get('keydown')
      assert.ok(handler, 'expected document keydown listener while open')
      act(() => {
        handler({ key, target, preventDefault() { prevented = true } })
      })
      return prevented
    }

    // Outside-widget focus must be ignored (no hijacking).
    mockDoc.activeElement = outsideInput
    assert.equal(fireKey('ArrowDown', outsideInput), false)
    assert.equal(mockDoc.activeElement, outsideInput)

    // Inside widget: ArrowDown -> opt1 -> opt2 -> wrap opt1 -> ArrowUp wrap opt2 -> Home opt1 -> End opt2.
    mockDoc.activeElement = triggerEl
    assert.equal(fireKey('ArrowDown', triggerEl), true)
    assert.equal(mockDoc.activeElement, opt1)
    assert.equal(fireKey('ArrowDown', opt1), true)
    assert.equal(mockDoc.activeElement, opt2)
    assert.equal(fireKey('ArrowDown', opt2), true)
    assert.equal(mockDoc.activeElement, opt1)
    assert.equal(fireKey('ArrowUp', opt1), true)
    assert.equal(mockDoc.activeElement, opt2)
    assert.equal(fireKey('Home', opt2), true)
    assert.equal(mockDoc.activeElement, opt1)
    assert.equal(fireKey('End', opt1), true)
    assert.equal(mockDoc.activeElement, opt2)
    assert.equal(focusLog.includes('AGY'), false)
    assert.equal(focusLog.includes('查看原因'), false)

    // Escape closes listbox and restores focus to trigger.
    assert.equal(fireKey('Escape', opt2), true)
    assert.equal(mockDoc.activeElement, triggerEl)
    assert.equal(renderer.root.findAll(n => n.type === 'div' && n.props?.role === 'listbox').length, 0)
    act(() => { renderer.unmount() })
  } finally {
    globalThis.document = prevDoc
  }
})
