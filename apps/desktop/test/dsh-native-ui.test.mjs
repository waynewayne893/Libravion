import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { loadDesktopModule, closeComponentServer, textOf, React, TestRenderer, act } from './componentHarness.mjs'
import { dshAdmissionView, dshEvidenceLine, dshFixtureNotice, dshModelLabel } from '../src/dshNativeModel.ts'
import { readFileSync } from 'node:fs'

globalThis.window = globalThis
const options = JSON.parse(readFileSync(new URL('../src-tauri/src/dsh_native_fixture_config.json', import.meta.url), 'utf8'))
const model = options.find(o => o.id === 'model')
const effort = options.find(o => o.id === 'reasoning_effort')
const catalog = {
  modelConfigId: 'model', effortConfigId: 'reasoning_effort',
  models: model.options.flatMap(g => g.options.map(o => ({ group: g.group, groupName: g.name, value: o.value, name: o.name, description: o.description ?? null }))),
  efforts: effort.options.map(o => ({ value: o.value, name: o.name, description: o.description ?? null })),
  currentModel: model.currentValue, currentEffort: effort.currentValue,
}
const probe = { cliPath: 'C:/fixture/cli.js', executablePath: 'C:/fixture/Harness.exe', packageVersion: '0.3.0-rc.3', evidenceVersion: '0.3.0-rc.2', versionMatchesEvidence: false, state: 'version_drift', detail: 'installed DSH 0.3.0-rc.3 differs from evidence 0.3.0-rc.2' }
const status = { probe, evidenceVersion: '0.3.0-rc.2', liveAdmitted: false, liveBlockedReason: 'version drift or missing DSH evidence blocks live admission', adapterCapabilities: {}, fixtureCatalog: catalog, fixtureOnly: true }
function emptySnapshot() { return { schema: 1, sessions: [], fixtureCatalog: catalog, productionLiveAdmitted: false } }
function session(id, title, withMessage) {
  return { id, runtimeId: 'dsh-fixture-runtime-' + id, nativeSessionId: 'fixture-native-' + id, title, agentKind: 'dsh-native-acp', fixture: true, cwd: 'fixture://workspace', selectedModel: catalog.currentModel, selectedEffort: catalog.currentEffort, messages: withMessage ? [{ id: 'm0', requestId: null, role: 'system', text: '离线合成 fixture：不连接 DSH 进程。', state: 'fixture-only', stopReason: null, stopConfirmed: false, textChunks: 0, usageUpdates: [], permissionRequested: false, note: 'fixture' }] : [] }
}
let fake = null
globalThis.__TAURI_INTERNALS__ = { async invoke(cmd, args) { return fake(cmd, args) } }
let calls = []
fake = async (cmd, args) => {
  calls.push([cmd, args])
  if (cmd === 'dsh_native_status') return status
  if (cmd === 'dsh_native_snapshot') return snapshot
  if (cmd === 'dsh_native_fixture_seed') { snapshot = { ...emptySnapshot(), sessions: [session('dsh-fixture-tab-1', 'DSH Native · 合成 fixture', true), session('dsh-fixture-tab-2', 'DSH Native · 新 fixture tab', false)] }; return snapshot }
  if (cmd === 'dsh_native_fixture_set_config') { snapshot = structuredClone(snapshot); const s=snapshot.sessions.find(x=>x.id===args.sessionId); if(args.configId==='model') s.selectedModel=args.value; else if(args.configId==='reasoning_effort') s.selectedEffort=args.value; return snapshot }
  if (cmd === 'dsh_native_fixture_send') { snapshot = structuredClone(snapshot); const s=snapshot.sessions.find(x=>x.id===args.sessionId); s.messages.push({ id:'m-user', requestId:'r1', role:'user', text:args.prompt, state:'fixture-sent', stopReason:null, stopConfirmed:false, textChunks:1, usageUpdates:[], permissionRequested:false, note:null }, { id:'m-ai', requestId:'r1', role:'assistant', text:'[OFFLINE FIXTURE] ' + args.prompt, state:'fixture-reply', stopReason:'end_turn', stopConfirmed:false, textChunks:1, usageUpdates:[{used:275,size:1048576}], permissionRequested:false, note:'fixture — no live process; end_turn is not a stop proof' }); return snapshot }
  throw new Error('unexpected invoke ' + cmd)
}
let snapshot = emptySnapshot()
const { DshFixtureDiagnostics } = await loadDesktopModule('/test/fixtures/DshNativePanel.tsx')
after(closeComponentServer)

async function settle(ms = 0) { await act(async () => { await new Promise(r => setTimeout(r, ms)) }) }
async function waitFor(check, label) { for (let i = 0; i < 120; i++) { if (check()) return; await settle(5) } assert.fail('timeout ' + label) }
function buttons(root, needle) { return root.findAll(n => n.type === 'button' && textOf(n).includes(needle)) }

test('M5-C DSH UI helpers expose version-drift unadmitted state honestly', () => {
  assert.equal(dshAdmissionView(status).label, '未准入 · 版本漂移/证据不足')
  assert.match(dshEvidenceLine(status), /本机 DSH 0\.3\.0-rc\.3/)
  assert.match(dshModelLabel(catalog.models[0]), /DeepSeek API/);
  const s = session('x', 'x', false); assert.match(dshFixtureNotice(s), /离线合成 fixture/);
})

test('M5-C the fixture diagnostics panel loads a labelled fixture tab, discovers models and sends a synthetic message', async () => {
  calls = []; snapshot = emptySnapshot()
  let r; await act(async () => { r = TestRenderer.create(React.createElement(DshFixtureDiagnostics)) }); await settle(20)
  await waitFor(() => textOf(r.root).includes('加载离线合成 fixture'), 'seed button')
  assert.match(textOf(r.root), /离线实现/)
  assert.doesNotMatch(textOf(r.root), /生产 live ACP 默认未准入/)
  assert.match(textOf(r.root), /离线证据对照/)
  await act(async () => { buttons(r.root, '加载离线合成 fixture')[0].props.onClick() }); await settle(20)
  assert.equal(r.root.findAll(n => n.props && n.props.role === 'tab').length, 2)
  assert.match(textOf(r.root), /Agent: DSH Native/)
  assert.match(textOf(r.root), /离线合成 fixture/)
  assert.equal(r.root.findAllByType('select').length, 2)
  const selects = r.root.findAllByType('select')
  assert.equal(selects[0].props.value, catalog.currentModel)
  await act(async () => { selects[0].props.onChange({ target: { value: catalog.models[3].value } }) }); await settle(20)
  assert.equal(calls[calls.length - 1][0], 'dsh_native_fixture_set_config')
  assert.equal(calls[calls.length - 1][1].configId, 'model')
  const textarea = r.root.findByType('textarea')
  await act(async () => { textarea.props.onChange({ target: { value: 'fixture roundtrip' } }) })
  await act(async () => { buttons(r.root, '发送合成 fixture')[0].props.onClick() }); await settle(20)
  assert.match(textOf(r.root), /OFFLINE FIXTURE/)
  assert.match(textOf(r.root), /fixture roundtrip/)
  assert.match(textOf(r.root), /ACP usage_update/)
  assert.equal(calls[calls.length - 1][0], 'dsh_native_fixture_send')
  assert.equal(calls[calls.length - 1][1].sessionId, 'dsh-fixture-tab-1')
  await act(async () => { r.unmount() })
})
