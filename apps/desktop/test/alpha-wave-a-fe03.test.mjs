// Wave A / FE-03: 2-step minimal local project creation and postponed project settings drawer.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'
import { buildCodexManifest } from '../src/agentCapability.ts'

const listeners = new Map()
globalThis.window = globalThis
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

const { cleanupDraftProject, CreateLocalProjectForm, folderBasename, resolveProjectNameFromFolder } = await loadDesktopModule('/src/ProjectFolderCard.tsx')
const { Alpha2App } = await loadDesktopModule('/src/Alpha2App.tsx')
after(closeComponentServer)

const capabilityState = {
  status: 'ready',
  capabilities: {
    version: 1,
    profiles: [{ profile: 'chatOnly', available: true }],
    nativeApproval: false, fileAccess: false, tools: false, engineeringDispatch: false,
    cancelActiveTurn: true, strictMediumVerified: false,
  },
}

test('FE-03: folderBasename and resolveProjectNameFromFolder handle auto-fill and preserve custom names', () => {
  assert.equal(folderBasename('/Users/demo/battery-carbon'), 'battery-carbon')
  assert.equal(folderBasename('D:\\work\\my-project\\'), 'my-project')

  assert.deepEqual(
    resolveProjectNameFromFolder('', '', '/Users/demo/lithium-lca'),
    { name: 'lithium-lca', autoName: 'lithium-lca' },
  )
  assert.deepEqual(
    resolveProjectNameFromFolder('lithium-lca', 'lithium-lca', '/Users/demo/carbon-study'),
    { name: 'carbon-study', autoName: 'carbon-study' },
  )
  assert.deepEqual(
    resolveProjectNameFromFolder('自定义研究项目', 'lithium-lca', '/Users/demo/carbon-study'),
    { name: '自定义研究项目', autoName: 'lithium-lca' },
  )
})

test('FE-03: CreateLocalProjectForm renders exactly 2 fields and primary 创建并开始 button', () => {
  let picks = 0
  let submits = 0
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(CreateLocalProjectForm, {
      name: '',
      onNameChange() {},
      folder: null,
      picking: false,
      busy: false,
      error: '',
      onPickFolder: () => { picks++ },
      onSubmit: () => { submits++ },
    }))
  })
  try {
    assert.equal(renderer.root.findAllByType('input').length, 1)
    assert.ok(renderer.root.findByProps({ 'aria-label': '项目名称' }))
    assert.ok(buttonByText(renderer.root, '选择本地文件夹'))
    const submitBtn = buttonByText(renderer.root, '创建并开始')
    assert.equal(submitBtn.props.disabled, true)

    act(() => { buttonByText(renderer.root, '选择本地文件夹').props.onClick() })
    assert.equal(picks, 1)

    act(() => {
      renderer.update(React.createElement(CreateLocalProjectForm, {
        name: 'lithium-lca',
        onNameChange() {},
        folder: { canonicalPath: '/Users/demo/lithium-lca', name: 'lithium-lca' },
        picking: false,
        busy: false,
        error: '',
        onPickFolder: () => { picks++ },
        onSubmit: () => { submits++ },
      }))
    })
    assert.equal(buttonByText(renderer.root, '创建并开始').props.disabled, false)
    assert.ok(textOf(renderer.root).includes('lithium-lca'))
    act(() => { renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }) })
    assert.equal(submits, 1)
  } finally {
    act(() => renderer.unmount())
  }
})

test('FE-03: project settings drawer hides engineering configs by default and toggles from topbar', () => {
  const codex = buildCodexManifest({
    models: [{ model: 'gpt-6', displayName: 'GPT-6', reasoningCapability: 'none', supportedReasoningEfforts: [] }],
    capabilityState, adapterBlocked: false, adapterWarning: null, connected: true,
  })
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Alpha2App, {
      light: false, onToggleTheme() {}, manifests: [codex],
      sessions: [], groups: [], activeSessionKey: null,
      destination: { view: 'project', projectId: 10 },
      workbench: { bySession: new Map(), canStop: () => false, stillOwnsStop: () => false },
      execution: null,
      onSelectSession() {},
      projects: [{ id: 10, name: '锂电碳足迹' }], activeProjectId: 10,
      onSelectProject() {}, onCreateProject() {},
      onSendCodex: async () => true, onSendPreview: async () => true,
      onStartCodexSession: async () => true, onStartPreviewSession: async () => true,
      onStopCodex() {}, onStopPreview() {}, onPreviewConnect() {},
      onPreviewDisconnect() {}, onPreviewResume() {}, onPreviewReconcile() {},
      onPreviewRecheckConfig() {}, onCheckStatus() {}, onReconnect() {},
      onOpenDiagnostics() {}, codexView: null, previewView: null, previewNotice: null,
      onCodexDraftChange() {}, onPreviewDraftChange() {},
      onCodexModelChange() {}, onPreviewModelChange() {},
      pendingDecisions: [], onCopyDiagnosticBundle() {}, diagnosticCopyState: '',
      agentAccountPanel: null, diagnosticsPanel: null,
      projectPanel: React.createElement('div', null, 'project-home-minimal'),
      projectSettingsPanel: React.createElement('div', null, 'project-advanced-settings'),
      capabilityState, previewSnapshot: null, projectName: '锂电碳足迹',
    }))
  })
  try {
    assert.ok(textOf(renderer.root).includes('project-home-minimal'))
    assert.equal(textOf(renderer.root).includes('project-advanced-settings'), false)

    const toggle = renderer.root.findByProps({ 'aria-label': '项目设置（高级）' })
    assert.equal(toggle.props['aria-expanded'], false)
    act(() => { toggle.props.onClick() })
    assert.equal(toggle.props['aria-expanded'], true)
    assert.ok(textOf(renderer.root).includes('project-advanced-settings'))

    const closeBtn = renderer.root.findByProps({ 'aria-label': '关闭项目设置' })
    act(() => { closeBtn.props.onClick() })
    assert.equal(textOf(renderer.root).includes('project-advanced-settings'), false)
  } finally {
    act(() => renderer.unmount())
  }
})

test('FE-03: cleanupDraftProject unbinds folder when bound and archives uncommitted draft without leaving orphans', async () => {
  const calls = []
  const fakeInvoke = async (command, args) => {
    calls.push({ command, args })
    return null
  }

  assert.equal(
    await cleanupDraftProject({
      projectId: null,
      projectName: '新建本地项目',
      archiveRevision: 0,
      hasFolder: false,
      invoke: fakeInvoke,
    }),
    false,
  )
  assert.equal(calls.length, 0)

  assert.equal(
    await cleanupDraftProject({
      projectId: 42,
      projectName: '新建本地项目',
      archiveRevision: 2,
      hasFolder: false,
      invoke: fakeInvoke,
    }),
    true,
  )
  assert.deepEqual(calls, [
    {
      command: 'workspace',
      args: {
        edit: {
          kind: 'projectArchive',
          id: 42,
          expectedName: '新建本地项目',
          expectedRevision: 2,
          archived: true,
        },
      },
    },
  ])

  calls.length = 0
  assert.equal(
    await cleanupDraftProject({
      projectId: 43,
      projectName: '临时项目',
      archiveRevision: 0,
      hasFolder: true,
      invoke: fakeInvoke,
    }),
    true,
  )
  assert.deepEqual(calls, [
    { command: 'unbind_project_folder', args: { projectId: 43 } },
    {
      command: 'workspace',
      args: {
        edit: {
          kind: 'projectArchive',
          id: 43,
          expectedName: '临时项目',
          expectedRevision: 0,
          archived: true,
        },
      },
    },
  ])

  // Even if unbind throws, the draft must still be archived.
  const fallbackCalls = []
  await cleanupDraftProject({
    projectId: 44,
    projectName: '临时项目2',
    archiveRevision: 0,
    hasFolder: true,
    invoke: async (command, args) => {
      fallbackCalls.push(command)
      if (command === 'unbind_project_folder') throw new Error('unbind failed')
      return args
    },
  })
  assert.deepEqual(fallbackCalls, ['unbind_project_folder', 'workspace'])
})

test('FE-03: CreateLocalProjectForm renders cancel button and fires onCancel', () => {
  let cancelled = 0
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(CreateLocalProjectForm, {
      name: '临时项目',
      onNameChange() {},
      folder: null,
      picking: false,
      busy: false,
      error: '',
      onPickFolder() {},
      onSubmit() {},
      onCancel: () => { cancelled++ },
    }))
  })
  try {
    const cancelBtn = buttonByText(renderer.root, '取消')
    assert.equal(cancelBtn.props.disabled, false)
    act(() => { cancelBtn.props.onClick() })
    assert.equal(cancelled, 1)
  } finally {
    act(() => renderer.unmount())
  }
})
