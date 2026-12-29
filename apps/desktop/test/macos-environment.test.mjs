import { after, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.isTauri = true
globalThis.document = { documentElement: { dataset: {} }, title: '' }
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.addEventListener = globalThis.removeEventListener = () => {}
const calls = []
const chosen = []
let choice
let answer
globalThis.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    calls.push(command)
    if (command === 'reveal_codex_installer') {
      chosen.push(args)
      return choice()
    }
    if (command === 'choose_local_cli') {
      chosen.push(args)
      return choice()
    }
    assert.equal(command, 'desktop_environment')
    return answer()
  },
}
const { AgentAccountCenter } = await loadDesktopModule('/src/AgentAccountCenter.tsx')
const { installationLabel, chooseMacCli } = await loadDesktopModule('/src/MacEnvironment.tsx')
const { previewTurnStatus } = await loadDesktopModule('/src/nativePreviewModel.ts')
const ids = ['codex', 'deepseek-harness', 'antigravity', 'minimax-code', 'grok-build']
const fixture = () => ({
  offline: false, personal: true, package: 'verified', permitted: true, enabled: false, approved: false,
  tools: {
    agents: ids.map(id => ({
      id, app: id === 'antigravity', version: id === 'antigravity' ? '2.43.1' : null,
      cli: false, embedded: false,
    })),
    git: true, gh: true, node: true, nvmVersion: '24.18.0', npm: true, python: true, rust: false,
    localSkills: 3, sharedSkills: null, mcpConfig: true, systemProxy: true,
  },
})
let screen
const root = () => screen.root
const read = () => root().findByProps({ id: 'agent-account-read-codex' })
async function update(props = {}) {
  await act(async () => {
    const element = React.createElement(AgentAccountCenter, {
      noProviderMode: false, macHost: true, previewSnapshot: null,
      googleIdentity: { macHost: true, view: { status: 'not_configured' } },
      ...props,
    })
    if (screen) screen.update(element)
    else screen = TestRenderer.create(element)
  })
}
afterEach(async () => {
  if (screen) await act(async () => { screen.unmount() })
  screen = null
  calls.length = 0
  chosen.length = 0
})
after(closeComponentServer)

test('Finder inventory is metadata only, no inherited login or Windows commands', async () => {
  answer = fixture
  await update()
  const copy = textOf(root())
  for (const label of ['应用 2.43.1', 'GitHub CLI', 'Node.js 24.18.0',
    '系统网页代理已配置', 'Skill 3', 'MCP 配置文件，未载入', 'Grok Build', '核对登录状态'])
    assert.ok(copy.includes(label), label)
  assert.doesNotMatch(copy, /PowerShell|已授权|可运行|已连接到|Google 登录|菜单栏|重开|重启/)
  assert.equal(root().findAllByType('article').length, 5)
  await act(async () => buttonByText(root(), '更多操作').props.onClick())
  assert.match(textOf(root()), /独立版 0.179.0/)
  assert.equal(root().findAllByProps({ id: 'agent-account-read-codex' }).length, 0)
  assert.equal(root().findAll(n => String(n.props.id).startsWith('agent-account-install-')).length, 0)
  assert.deepEqual(calls, ['desktop_environment'])
})

test('failed or malformed discovery can retry and never enables a connection by itself', async () => {
  answer = () => { throw new Error('private native detail') }
  await update()
  assert.match(textOf(root()), /本机状态读取失败/)
  const retry = () => act(async () => { buttonByText(root(), '重新检查').props.onClick() })
  const bad = fixture()
  bad.tools.agents[2] = bad.tools.agents[1]
  answer = () => bad
  await retry()
  assert.match(textOf(root()), /本机状态读取失败/)
  assert.doesNotMatch(textOf(root()), /private native detail|独立版 0.179.0/)
  answer = () => ({ ...fixture(), package: 'rejected' })
  await retry()
  assert.match(textOf(root()), /独立包校验失败/)
  answer = () => ({ ...fixture(), approved: true })
  await retry()
  assert.doesNotMatch(textOf(root()), /请退出并重开|重启|菜单栏/)
  assert.equal(root().findAllByProps({ id: 'agent-account-read-codex' }).length, 0)
  assert.deepEqual(calls, Array(4).fill('desktop_environment'))
})

test('offline and unknown permissions suppress discovery and discard stale callbacks', async () => {
  let resolve
  answer = () => new Promise(done => { resolve = done })
  await update({ noProviderMode: null })
  await update({ noProviderMode: true })
  assert.deepEqual(calls, [])
  await update()
  await update({ noProviderMode: true })
  await act(async () => { resolve(fixture()) })
  assert.doesNotMatch(textOf(root()), /独立版 0.179.0|Node.js|重新检查/)
  assert.equal(root().findAllByProps({ id: 'agent-account-read-codex' }).length, 0)
  assert.deepEqual(calls, ['desktop_environment'])
})

test('only an admitted Codex adapter can read an account, other agents remain gated', async () => {
  answer = () => ({ ...fixture(), enabled: true, approved: true })
  await update({
    macB1Chat: true, codexDiscovered: true,
    codexRuntime: { connected: true, hasModels: true, blocked: false, epoch: 1 },
    googleIdentity: { macHost: true, view: { status: 'ready' } },
  })
  assert.doesNotMatch(textOf(root()), /使用 Google 登录|重启|菜单栏/)
  assert.equal(read().props.disabled, false)
  assert.equal(root().findAllByProps({ id: 'agent-account-probe-cursor-agent' }).length, 0)
  assert.deepEqual(calls, ['desktop_environment'])
  assert.equal(installationLabel({ ...fixture(), package: 'missing' }, 'codex'), '常用位置未发现')
})

test('the native chooser only receives a product id, never opens login and cannot grant consent', async () => {
  answer = () => ({ ...fixture(), package: 'missing' })
  await update()
  const choose = agent => root().findByProps({ id: 'agent-account-select-' + agent })
  choice = () => 'wrongName'
  assert.equal(root().findAllByProps({ id: 'agent-account-select-grok-build' }).length, 0)
  assert.match((await chooseMacCli('grok-build')).message, /文件名与此 Agent/)
  choice = () => 'verified'
  assert.match((await chooseMacCli('grok-build')).message, /无法核实所选文件/)
  choice = () => { throw Error('/private/path-do-not-show') }
  await act(async () => choose('codex').props.onClick())
  assert.doesNotMatch(textOf(root()), /path-do-not-show/)
  choice = () => ({ status: 'verified', path: '/private/path-do-not-show' })
  await act(async () => choose('codex').props.onClick())
  assert.doesNotMatch(textOf(root()), /path-do-not-show/)
  assert.equal(calls.filter(value => value === 'desktop_environment').length, 1)
  answer = fixture
  choice = () => 'verified'
  await act(async () => choose('codex').props.onClick())
  assert.deepEqual(chosen, ['grok-build', 'grok-build', 'codex', 'codex', 'codex'].map(agent => ({ agent })))
  assert.equal(calls.filter(value => value === 'desktop_environment').length, 2)
  assert.ok(calls.every(value => ['desktop_environment', 'choose_local_cli'].includes(value)))
})

test('choosing a file is single-flight, offline revocation invalidates a pending result and old clicks', async () => {
  answer = () => ({ ...fixture(), package: 'missing' })
  await update()
  let release
  choice = () => new Promise(done => { release = done })
  const click = root().findByProps({ id: 'agent-account-select-codex' }).props.onClick
  await act(async () => { click(); click() })
  assert.equal(chosen.length, 1)
  await update({ noProviderMode: true })
  await act(async () => { release('verified'); click() })
  assert.deepEqual(calls, ['desktop_environment', 'choose_local_cli'])
  assert.doesNotMatch(textOf(root()), /已核验|继续官方登录|可对话/)
})

test('a legacy report with a separate Cursor entry cannot grant a connection', async () => {
  answer = () => {
    const old = fixture()
    old.tools.agents.push({ ...old.tools.agents.at(-1), id: 'cursor' })
    return old
  }
  await update()
  assert.match(textOf(root()), /本机状态读取失败/)
  assert.doesNotMatch(textOf(root()), /独立版 0.179.0|已发现 CLI/)
})

test('candidate versions stay separate from app versions and cannot supply arbitrary labels or authorize login', async () => {
  const data = fixture()
  const item = data.tools.agents.find(entry => entry.id === 'grok-build')
  Object.assign(item, { cli: true, cliVersion: '2.5.12', app: true, version: '3.0.4' })
  answer = () => data
  await update()
  assert.equal(installationLabel(data, 'grok-build'), '发现 CLI 2.5.12')
  assert.doesNotMatch(textOf(root()), /Cursor/)
  assert.match(textOf(root()), /应用 3.0.4 · CLI 2.5.12（Homebrew 目录）/)
  assert.doesNotMatch(textOf(root()), /已授权|可对话/)
  item.cliVersion = '2.5.12-private-data'
  await act(async () => buttonByText(root(), '重新检查').props.onClick())
  assert.match(textOf(root()), /本机状态读取失败/)
  assert.doesNotMatch(textOf(root()), /private-data/)
  assert.deepEqual(calls, ['desktop_environment', 'desktop_environment'])
})

test('the installer shortcut is limited to a bound package, no webview path and no implicit installation', async () => {
  answer = () => ({ ...fixture(), installerBound: true, package: 'missing' })
  await update()
  const reveal = () => root().findByProps({ id: 'agent-account-installer-codex' })
  choice = () => ({ path: '/private/never-show' })
  await act(async () => reveal().props.onClick())
  assert.match(textOf(root()), /无法核验随附的安装包/)
  assert.doesNotMatch(textOf(root()), /never-show/)
  choice = () => true
  await act(async () => { reveal().props.onClick(); reveal().props.onClick() })
  assert.match(textOf(root()), /已在 Finder 中选中安装包/)
  assert.ok(chosen.every(args => !Object.keys(args ?? {}).length))
  assert.deepEqual(calls, ['desktop_environment', 'reveal_codex_installer', 'reveal_codex_installer'])
  answer = () => ({ ...fixture(), installerBound: true, package: 'verified' })
  await act(async () => buttonByText(root(), '重新检查').props.onClick())
  assert.equal(root().findAllByProps({ id: 'agent-account-installer-codex' }).length, 0)
  assert.equal(calls.at(-1), 'desktop_environment')
})
test('a verified personal selection replaces the installer shortcut and never triggers login', async () => {
  let changed = 0
  answer = () => ({ ...fixture(), package: 'missing', installerBound: true, standalone: true })
  await update({ onCliBound: () => { changed++ } })
  assert.equal(root().findAllByProps({ id: 'agent-account-installer-codex' }).length, 0)
  assert.match(textOf(root()), /bin\/codex/)
  choice = () => 'verified'
  answer = () => ({ ...fixture(), selected: true })
  await act(async () => root().findByProps({ id: 'agent-account-select-codex' }).props.onClick())
  assert.equal(changed, 1)
  await act(async () => buttonByText(root(), '更多操作').props.onClick())
  assert.match(textOf(root()), /已绑定独立版/)
  assert.deepEqual(calls, ['desktop_environment', 'choose_local_cli', 'desktop_environment'])
})

test('closing the account page while the native picker is open still retires the old desktop binding', async () => {
  const effects = []
  const report = { ...fixture(), package: 'missing' }
  await update({ onCliBound: () => effects.push('invalidate'),
    macEnvironment: { report, refresh: () => effects.push('inspect') } })
  let finish
  choice = () => new Promise(resolve => { finish = resolve })
  await act(async () => { root().findByProps({ id: 'agent-account-select-codex' }).props.onClick() })
  await act(async () => screen.unmount())
  screen = null
  await act(async () => finish('verified'))
  assert.deepEqual(effects, ['invalidate', 'inspect'])
  assert.deepEqual(calls, ['choose_local_cli'])
})

test('Mac Antigravity binding refreshes the native inventory independently of Codex or login', async () => {
  const data = { ...fixture(), package: 'missing', antigravity: 'unbound' }
  data.tools.agents.find(item => item.id === 'antigravity').cli = true
  answer = () => structuredClone(data)
  let codexChanges = 0
  await update({ onCliBound: () => { codexChanges++ } })
  const choose = agent => root().findByProps({ id: 'agent-account-select-' + agent })
  assert.match(textOf(root()), /~\/\.local\/bin\/agy/)
  choice = () => 'antigravityBound'
  await act(async () => choose('codex').props.onClick())
  assert.match(textOf(root()), /无法核实所选文件/)
  choice = () => 'verified'
  await act(async () => choose('antigravity').props.onClick())
  assert.match(textOf(root()), /无法核实所选文件/)
  choice = () => { data.antigravity = 'bound'; return 'antigravityBound' }
  await act(async () => choose('antigravity').props.onClick())
  assert.match(textOf(root()), /已绑定 CLI/)
  assert.match(textOf(root()), /未确认订阅范围前/)
  assert.doesNotMatch(textOf(root()), /已授权|可对话|使用 Google 登录|已连接到/)
  assert.equal(codexChanges, 0)
  assert.deepEqual(chosen, ['codex', 'antigravity', 'antigravity'].map(agent => ({ agent })))
  assert.deepEqual(calls, ['desktop_environment', 'choose_local_cli', 'choose_local_cli', 'choose_local_cli', 'desktop_environment'])
  data.antigravity = 'changed'
  await act(async () => buttonByText(root(), '重新检查').props.onClick())
  assert.match(textOf(root()), /需重新核验/)
  assert.doesNotMatch(textOf(root()), /已绑定 CLI/)
})

test('inconsistent or malformed Antigravity reports never advertise a verified installation', async () => {
  const data = { ...fixture(), antigravity: 'bound' }
  answer = () => data
  await update()
  assert.match(textOf(root()), /本机状态读取失败/)
  data.tools.agents.find(item => item.id === 'antigravity').cli = true
  data.personal = false
  await act(async () => buttonByText(root(), '重新检查').props.onClick())
  assert.match(textOf(root()), /本机状态读取失败/)
  data.antigravity = '/private/MUST_NOT_RENDER'
  await act(async () => buttonByText(root(), '重新检查').props.onClick())
  assert.doesNotMatch(textOf(root()), /已绑定 CLI|MUST_NOT_RENDER/)
  assert.deepEqual(calls, Array(3).fill('desktop_environment'))
})

test('denied ACP permission remains visible independently of turn completion and stop evidence', () => {
  const result = { permissionRequested: true, businessResult: 'text', stopReason: 'end_turn', stopConfirmed: false }
  const status = previewTurnStatus({ state: 'completed', outcome: result })
  assert.match(status, /已拒绝工具权限请求/)
  assert.doesNotMatch(status, /已停止|已执行/)
})

test('reuse the exact discovered official CLI without a renderer path or automatic startup', async () => {
  let changed = 0
  const data = { ...fixture(), package: 'missing', standalone: true, agyCandidate: true, antigravity: 'unbound' }
  data.tools.agents.find(item => item.id === 'antigravity').cli = true
  answer = () => structuredClone(data)
  await update({ onCliBound: () => { changed++ } })
  const button = agent => root().findByProps({ id: 'agent-account-autoBind-' + agent })
  assert.equal(root().findAllByProps({ id: 'agent-account-autoBind-grok-build' }).length, 0)
  choice = () => 'cancelled'
  await act(async () => button('codex').props.onClick())
  assert.equal(changed, 0)
  choice = () => 'notFound'
  await act(async () => button('codex').props.onClick())
  assert.match(textOf(root()), /常用官方安装位置未找到/)
  choice = () => { data.package = 'verified'; data.selected = true; return 'verified' }
  await act(async () => button('codex').props.onClick())
  assert.equal(changed, 1)
  assert.equal(root().findAllByProps({ id: 'agent-account-autoBind-codex' }).length, 0)
  choice = () => { data.antigravity = 'bound'; return 'antigravityBound' }
  await act(async () => button('antigravity').props.onClick())
  assert.equal(changed, 1)
  assert.match(textOf(root()), /未确认订阅范围前/)
  assert.deepEqual(chosen, ['codex', 'codex', 'codex', 'antigravity'].map(agent => ({ agent, automatic: true })))
  assert.ok(calls.every(name => ['desktop_environment', 'choose_local_cli'].includes(name)))
})
