import { after, afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMcpInventory, parseProjectResources, parseResourcePreview } from '../src/localResourcesModel.ts'
import { act, buttonByText, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

const skill = { id: '1'.repeat(64), revision: '2'.repeat(64), name: 'docs', kind: 'skill', source: 'shared', bytes: 100, modifiedAt: null }
const mcp = { ...skill, id: '3'.repeat(64), name: 'mcp.json', source: 'cursor', kind: 'mcp' }
const publicSkill = { id: skill.id, revision: skill.revision, kind: 'skill', name: 'writing', description: '整理需求，编写评审文档。' }
const server = { id: '4'.repeat(64), name: 'notes', transport: 'command', disabled: null, tools: ['read_notes'], excludedTools: ['edit_notes'] }
const publicMcp = {
  id: mcp.id, revision: mcp.revision, kind: 'mcp', partial: true,
  servers: [server, { ...server, id: '5'.repeat(64), transport: 'endpoint', name: 'inactive', disabled: true },
    { ...server, id: '6'.repeat(64), transport: 'unknown', name: 'other' }],
}
const skillChoice = { id: skill.id, revision: skill.revision, serverId: null }
const serverChoice = { id: mcp.id, revision: mcp.revision, serverId: server.id }
const projects = [{ id: 7, name: '文档' }, { id: 9, name: '原型' }]
const calls = []
const storage = new Map()
const selections = new Map()
let snapshot, intercept
globalThis.window = globalThis
globalThis.document = { documentElement: { dataset: {} } }
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
}

// No host, filesystem, subprocess or live transport is used by this renderer.
globalThis.__TAURI_INTERNALS__ = {
  async invoke(command, args) {
    calls.push([command, args])
    const overridden = intercept?.(command, args)
    if (overridden !== undefined) return overridden
    if (command === 'local_resources_snapshot') return snapshot
    assert.equal(command, 'local_resource_request')
    const { op, id, projectId, item } = args.request
    if (op === 'preview') return id === skill.id ? publicSkill : publicMcp
    const selected = selections.get(projectId) ?? []
    if (op === 'select') selected.push(item)
    else if (op === 'update') {
      const index = selected.findIndex(row => row.id === item.id && row.revision === args.request.expectedRevision &&
        row.serverId === item.serverId)
      assert.notEqual(index, -1)
      selected[index] = item
    } else if (op === 'remove') {
      const index = selected.findIndex(row => row.id === item.id && row.revision === item.revision && row.serverId === item.serverId)
      assert.notEqual(index, -1)
      selected.splice(index, 1)
    } else assert.equal(op, 'list')
    selections.set(projectId, selected)
    return { projectId, items: selected }
  },
}

const { LocalResources } = await loadDesktopModule('/src/LocalResources.tsx')
let screen
const root = () => screen.root
const text = () => textOf(root())
const byLabel = label => root().findByProps({ 'aria-label': label })
const labelled = label => root().findAllByProps({ 'aria-label': label })
const click = button => act(async () => button.props.onClick())
const change = (label, value) => act(async () => byLabel(label).props.onChange({ currentTarget: { value } }))
const switchProject = id => change('资源所属项目', String(id))
const search = query => change('搜索本地资源', query)
const requests = () => calls.filter(([cmd]) => cmd === 'local_resource_request').map(([, args]) => args.request)
async function mount(overrides = {}) {
  await act(async () => {
    const page = React.createElement(LocalResources, { macHost: true, noProviderMode: false, projects, activeProjectId: 7, ...overrides })
    if (screen) screen.update(page)
    else screen = TestRenderer.create(page)
  })
}
beforeEach(() => {
  snapshot = { items: [skill, mcp], partial: false }
  intercept = null
  storage.clear()
  selections.clear()
  calls.length = 0
})
afterEach(async () => {
  if (screen) await act(async () => screen.unmount())
  screen = null
})
after(closeComponentServer)

test('strict IPC parsing rejects stray fields, changed identity, secrets and ambiguous state', () => {
  assert.deepEqual(parseResourcePreview(publicSkill, skill), publicSkill)
  assert.deepEqual(parseResourcePreview(publicMcp, mcp), publicMcp)
  for (const override of [
    { id: mcp.id }, { revision: 'a'.repeat(64) }, { path: '/private/no' }, { name: 'glpat-fake' },
    { description: 'token: fixture' }, { description: 'https://example.invalid/x' }, { description: 'abc\u2067def' },
    { description: 'x'.repeat(2049) }, { description: '<img src="a">' }, { description: 'password=foo' },
  ]) assert.equal(parseResourcePreview({ ...publicSkill, ...override }, skill), null)
  for (const override of [
    { url: 'private' }, { args: [] }, { command: 'private' }, { transport: 'running' }, { disabled: 'false' },
    { id: 'server' }, { tools: ['gho_test'] }, { tools: ['read', 'read'] }, { excludedTools: ['read_notes'] },
    { tools: ['tool/path'] }, { name: 'token_value' },
  ]) assert.equal(parseResourcePreview({ ...publicMcp, servers: [{ ...server, ...override }] }, mcp), null)
  assert.equal(parseResourcePreview({ ...publicMcp, servers: [server, server] }, mcp), null)
  assert.deepEqual(parseProjectResources({ projectId: 7, items: [skillChoice, serverChoice] }, 7), [skillChoice, serverChoice])
  for (const payload of [
    { projectId: 9, items: [] }, { projectId: 7, items: [], private: true },
    { projectId: 7, items: [{ ...serverChoice, serverId: '' }] },
    { projectId: 7, items: [{ ...skillChoice, description: 'no' }] },
    { projectId: 7, items: [skillChoice, { ...skillChoice, revision: '9'.repeat(64) }] },
  ]) assert.equal(parseProjectResources(payload, 7), null)
})

test('only an explicit preview extends search, only checked references are sent to the project', async () => {
  await mount()
  assert.deepEqual(requests(), [{ op: 'list', projectId: 7 }])
  assert.equal(labelled('选入项目 共享目录 · docs').length, 0)
  await search('评审')
  assert.match(text(), /没有匹配/)
  await search('')
  await click(byLabel('预览公开说明 共享目录 · docs'))
  assert.match(text(), /整理需求，编写评审文档/)
  assert.deepEqual(requests()[1], { op: 'preview', id: skill.id, revision: skill.revision })
  await search('评审')
  assert.equal(root().findAllByType('li').length, 1)
  assert.equal(requests().length, 2)
  await click(byLabel('选入项目 共享目录 · docs'))
  assert.deepEqual(requests()[2], { op: 'select', projectId: 7, item: skillChoice })
  assert.match(text(), /本项目已选 1 项/)
  assert.deepEqual(selections.get(7), [skillChoice])
  const staleClick = byLabel('移出项目 共享目录 · docs').props.onClick
  await click(byLabel('隐藏 共享目录 · docs'))
  assert.doesNotMatch(text(), /编写评审文档/)
  await act(async () => staleClick())
  assert.equal(requests().length, 3)
  assert.doesNotMatch(JSON.stringify(Array.from(storage)), /评审|docs|writing|文档/)
  assert.doesNotMatch(JSON.stringify(calls), /评审|docs|writing|文档/)
  await search('')
  await click(buttonByText(root(), '已隐藏'))
  await click(byLabel('恢复显示 共享目录 · docs'))
  await click(buttonByText(root(), '全部'))
  await search('评审')
  assert.match(text(), /没有匹配/)
  await click(byLabel('移出项目 第 1 项 共享目录 · docs'))
  assert.deepEqual(requests()[3], { op: 'remove', projectId: 7, item: skillChoice })
  assert.deepEqual(selections.get(7), [])
})

test('only a named eligible MCP server can be selected and a different project has independent choices', async () => {
  await mount()
  await click(byLabel('查看服务器与工具 Grok Build（旧版） · mcp.json'))
  assert.match(text(), /声明工具\s*read_notes/)
  assert.match(text(), /排除工具\s*edit_notes/)
  assert.match(text(), /配置已停用/)
  assert.match(text(), /运行状态未知/)
  assert.match(text(), /结果不完整/)
  assert.equal(labelled('选入项目 Grok Build（旧版） · mcp.json · inactive').length, 0)
  assert.equal(labelled('选入项目 Grok Build（旧版） · mcp.json · other').length, 0)
  await search('READ_NOTES')
  assert.equal(root().findAllByType('li').length, 1)
  await click(byLabel('选入项目 Grok Build（旧版） · mcp.json · notes'))
  assert.deepEqual(requests().at(-1), { op: 'select', projectId: 7, item: serverChoice })
  const old = byLabel('移出项目 Grok Build（旧版） · mcp.json · notes').props.onClick
  await switchProject(9)
  assert.doesNotMatch(text(), /read_notes/)
  assert.match(text(), /本项目已选 0 项/)
  await act(async () => old())
  assert.deepEqual(requests().at(-1), { op: 'list', projectId: 9 })
  await switchProject(7)
  assert.match(text(), /本项目已选 1 项/)
  assert.doesNotMatch(text(), /read_notes/)
  await click(byLabel('查看服务器与工具 Grok Build（旧版） · mcp.json'))
  await click(byLabel('移出项目 Grok Build（旧版） · mcp.json · notes'))
  assert.deepEqual(selections.get(7), [])
  assert.equal(calls.some(([command]) => command.includes('github')), false)
})

test('only a fresh preview can replace an exact Skill or MCP revision and never mutates another project', async () => {
  const oldSkill = { ...skillChoice, revision: '7'.repeat(64) }
  const oldServer = { ...serverChoice, revision: '8'.repeat(64) }
  selections.set(7, [oldSkill, oldServer])
  selections.set(9, [oldSkill])
  await mount()
  const skillLabel = '共享目录 · docs'
  const mcpLabel = 'Grok Build（旧版） · mcp.json'
  assert.equal(labelled('更新项目版本 ' + skillLabel).length, 0)
  await click(byLabel('预览公开说明 ' + skillLabel))
  assert.equal(requests().some(row => row.op === 'update'), false)
  await click(byLabel('更新项目版本 ' + skillLabel))
  assert.deepEqual(requests().at(-1), { op: 'update', projectId: 7, item: skillChoice, expectedRevision: oldSkill.revision })
  assert.match(text(), /本项目已选 1 项 · 1 项已变更/)
  await click(byLabel('查看服务器与工具 ' + mcpLabel))
  assert.equal(labelled('更新项目版本 ' + mcpLabel + ' · inactive').length, 0)
  await click(byLabel('更新项目版本 ' + mcpLabel + ' · notes'))
  assert.deepEqual(requests().at(-1), { op: 'update', projectId: 7, item: serverChoice, expectedRevision: oldServer.revision })
  assert.deepEqual(selections.get(7), [skillChoice, serverChoice])
  assert.deepEqual(selections.get(9), [oldSkill])
  assert.equal(requests().some(row => ['remove', 'select'].includes(row.op)), false)
  assert.match(text(), /本项目已选 2 项/)
})

test('a stale update acknowledgement never confirms the new revision or retries the write', async () => {
  const oldSkill = { ...skillChoice, revision: 'a'.repeat(64) }
  selections.set(7, [oldSkill])
  intercept = (_, args) => args?.request?.op === 'update' ? { projectId: 7, items: [oldSkill] } : undefined
  await mount()
  await click(byLabel('预览公开说明 共享目录 · docs'))
  await click(byLabel('更新项目版本 共享目录 · docs'))
  assert.match(text(), /未能确认项目选择/)
  assert.equal(labelled('更新项目版本 共享目录 · docs').length, 0)
  await click(buttonByText(root(), '重新读取'))
  assert.deepEqual(requests().at(-1), { op: 'list', projectId: 7 })
  assert.equal(requests().filter(row => row.op === 'update').length, 1)
  assert.deepEqual(selections.get(7), [oldSkill])
})

test('rescan clears previews, identifies changed or missing entries and permits exact removal', async () => {
  selections.set(7, [skillChoice, serverChoice])
  await mount()
  await click(byLabel('预览公开说明 共享目录 · docs'))
  snapshot = { items: [{ ...skill, revision: '7'.repeat(64) }], partial: true }
  await click(buttonByText(root(), '重新扫描'))
  assert.doesNotMatch(text(), /编写评审文档/)
  assert.match(text(), /本项目已选 0 项 · 2 项已变更或无法核对/)
  await click(byLabel('移出项目 第 2 项 MCP 服务器'))
  assert.deepEqual(requests().at(-1), { op: 'remove', projectId: 7, item: serverChoice })
  await click(byLabel('预览公开说明 共享目录 · docs'))
  assert.match(text(), /无法安全预览/)
  assert.equal(labelled('选入项目 共享目录 · docs').length, 0)
  await click(byLabel('移出项目 第 1 项 共享目录 · docs'))
  assert.deepEqual(requests().at(-1), { op: 'remove', projectId: 7, item: skillChoice })
})

test('a late preview or failed selection cannot leak details or trigger a repeat write', async () => {
  await mount()
  let release, pending
  intercept = (_, args) => args?.request?.op === 'preview' ? new Promise(resolve => { release = resolve }) : undefined
  await act(async () => { pending = byLabel('预览公开说明 共享目录 · docs').props.onClick() })
  await switchProject(9)
  await act(async () => { release(publicSkill); await pending })
  assert.doesNotMatch(text(), /编写评审文档/)
  intercept = (_, args) => {
    if (args?.request?.op === 'select') throw Error('private-host-path')
  }
  await click(byLabel('预览公开说明 共享目录 · docs'))
  await click(byLabel('选入项目 共享目录 · docs'))
  assert.match(text(), /未能确认项目选择/)
  assert.doesNotMatch(text(), /private-host-path/)
  assert.equal(labelled('选入项目 共享目录 · docs').length, 0)
  await click(buttonByText(root(), '重新读取'))
  assert.equal(requests().filter(row => row.op === 'select').length, 1)
  assert.deepEqual(requests().at(-1), { op: 'list', projectId: 9 })
})

test('browsing without a project offers previews only and a dropped project cannot keep write controls', async () => {
  await mount({ projects: [] })
  assert.match(text(), /新建项目/)
  assert.deepEqual(requests(), [])
  await click(byLabel('预览公开说明 共享目录 · docs'))
  assert.match(text(), /编写评审文档/)
  assert.equal(labelled('选入项目 共享目录 · docs').length, 0)
  await mount()
  await click(byLabel('预览公开说明 共享目录 · docs'))
  const button = byLabel('选入项目 共享目录 · docs')
  assert.match(textOf(button), /文档/)
  const stale = button.props.onClick
  await mount({ projects: [projects[1]] })
  await act(async () => stale())
  assert.equal(requests().filter(row => row.op === 'select').length, 0)
  assert.equal(byLabel('资源所属项目').props.value, '')
  assert.doesNotMatch(text(), /编写评审文档/)
})

test('a late project read and an old preview cannot reappear after offline mode', async () => {
  let release
  intercept = (_, args) => args?.request?.op === 'list' ? new Promise(resolve => { release = resolve }) : undefined
  await mount()
  await click(byLabel('预览公开说明 共享目录 · docs'))
  assert.equal(labelled('选入项目 共享目录 · docs').length, 0)
  await mount({ noProviderMode: true })
  await act(async () => release({ projectId: 7, items: [skillChoice] }))
  assert.doesNotMatch(text(), /编写评审文档|本项目已选|GitHub/)
  assert.deepEqual(requests().map(row => row.op), ['list', 'preview'])
})

test('the existing GitHub card reads a local binding only on expansion and calls one tool only on click', async () => {
  const repository = 'fixture/docs'
  intercept = (command, args) => {
    if (command === 'read_project_github_mcp') {
      return { projectId: args.projectId, repository, readOnlyEnabled: true, updatedAtMs: 123 }
    }
    if (command === 'github_mcp_call') {
      assert.deepEqual(args.request, { projectId: 7, repository, tool: 'list_issues', arguments: { owner: 'fixture', repo: 'docs' } })
      assert.equal(args.expectedRevision, 123)
      return { source: 'github_mcp', live: true, repository, notice: '合成只读结果', totalCount: 0,
        discovery: { projectId: 7, revision: 123, tool: 'list_issues', protocol: '2025-06-18', pages: 1 },
        endpoint: 'https://api.githubcopilot.com/mcp/x/issues/readonly', issues: [] }
    }
  }
  await mount({ noProviderMode: true })
  assert.equal(calls.length, 0)
  await mount()
  assert.equal(calls.length, 2)
  await click(buttonByText(root(), 'GitHub 只读工具'))
  assert.deepEqual(calls.at(-1), ['read_project_github_mcp', { projectId: 7 }])
  assert.equal(calls.length, 3)
  await click(buttonByText(root(), '查看 Issue 列表'))
  assert.match(text(), /合成只读结果/)
  await switchProject(9)
  assert.doesNotMatch(text(), /合成只读结果|fixture\/docs/)
  assert.equal(calls.filter(([cmd]) => cmd === 'github_mcp_call').length, 1)
})

const codexMcp = { ...mcp, source: 'codex', name: 'config.toml' }
const peek = '查看服务器与工具 Codex · config.toml'
const inspect = '核对工具列表 notes'
const report = { projectId:7, item:serverChoice, server:'notes', protocol:'2025-06-18', tools:['read_notes'], partial:false }
const catalog = { ...publicMcp, partial:false, servers:[server] }

const researchServer = { ...server, id: 'b'.repeat(64), name: 'research', transport: 'endpoint' }
const researchChoice = { ...serverChoice, serverId: researchServer.id }
const batchPreview = { ...catalog, servers: [...publicMcp.servers, researchServer] }
const pickImport = name => act(async () => byLabel('迁移引用 ' + name).props.onChange({ currentTarget: { checked: true } }))

async function reviewReferences(respond) {
  snapshot = { items: [codexMcp], partial: false }
  intercept = (cmd, args) => {
    const request = args?.request
    if (request?.op === 'preview') return batchPreview
    if (request?.op === 'importMcp') return respond(request)
  }
  await mount()
  await click(byLabel(peek))
  assert.equal(byLabel('预览迁移引用').props.disabled, true)
  assert.equal(labelled('迁移引用 inactive').length, 0)
  assert.equal(labelled('迁移引用 other').length, 0)
  await pickImport('notes')
  await pickImport('research')
  await click(byLabel('预览迁移引用'))
  assert.match(text(), /确认迁移到 文档 · notes、research/)
  assert.deepEqual(requests().map(r => r.op), ['list', 'preview'])
  return byLabel('确认迁移 MCP 引用到 文档')
}

test('MCP migration confirms just the selected references once and never authorizes a transport', async () => {
  selections.set(7, [skillChoice])
  const trigger = await reviewReferences(() => ({ projectId: 7, items: [researchChoice, skillChoice, serverChoice] }))
  await act(async () => { trigger.props.onClick(); trigger.props.onClick() })
  assert.deepEqual(requests().filter(r => r.op === 'importMcp'), [{ op: 'importMcp', projectId: 7,
    id: codexMcp.id, revision: codexMcp.revision, serverIds: [server.id, researchServer.id] }])
  assert.equal(labelled('迁移 MCP 引用').length, 0)
  assert.match(text(), /本项目已选 2 个服务器/)
  assert.doesNotMatch(JSON.stringify(calls), /notes|research|inspect_local_mcp|github_mcp_call|headers|command|secret/)
  assert.equal(byLabel(inspect).props.disabled, false)
})

test('an old import review cannot cross a project change or act after the preview closes', async () => {
  const trigger = await reviewReferences(() => assert.fail('stale import'))
  const old = trigger.props.onClick
  await switchProject(9)
  await act(async () => old())
  await switchProject(7)
  await act(async () => old())
  await click(byLabel(peek))
  assert.equal(byLabel('迁移引用 notes').props.checked, false)
  assert.equal(requests().some(r => r.op === 'importMcp'), false)
})

test('incomplete, replaced or lost migration receipts require a read, never an automatic retry', async () => {
  for (const response of [
    { projectId: 9, items: [serverChoice, researchChoice] },
    { projectId: 7, items: [serverChoice] },
    { projectId: 7, items: [serverChoice, { ...researchChoice, revision: 'a'.repeat(64) }] },
    { projectId: 7, items: [serverChoice, researchChoice, skillChoice] },
    null,
  ]) {
    calls.length = 0
    const trigger = await reviewReferences(() => response ?? Promise.reject('PRIVATE_RAW_ERROR'))
    await click(trigger)
    assert.match(text(), /未能确认项目选择/)
    assert.doesNotMatch(text(), /PRIVATE_RAW_ERROR/)
    await click(buttonByText(root(), '重新读取'))
    assert.deepEqual(requests().map(r => r.op), ['list', 'preview', 'importMcp', 'list'])
    await act(async () => screen.unmount())
    screen = null
  }
})

test('a partial source is never offered for batch import', async () => {
  snapshot = { items: [codexMcp], partial: false }
  intercept = (_, args) => args?.request?.op === 'preview' ? { ...batchPreview, partial: true } : undefined
  await mount()
  await click(byLabel(peek))
  assert.equal(labelled('迁移 MCP 引用').length, 0)
  assert.equal(requests().some(r => r.op === 'importMcp'), false)
})

test('inspection receipts require an exact resource, server, protocol and project with only safe tool names', () => {
  const parse = reply => parseMcpInventory(reply, 7, serverChoice, server)
  assert.deepEqual(parse(report), { protocol:report.protocol, tools:report.tools, partial:false })
  for (const change of [
    { projectId:9 }, { server:'foreign' }, { protocol:'unknown' }, { partial:0 },
    { item:{ ...serverChoice, serverId:'c'.repeat(64) } }, { item:{ ...serverChoice, revision:'0'.repeat(64) } },
    { tools:['edit_notes'] }, { tools:['api_key'] }, { tools:['read_notes','read_notes'] },
    { tools:['<system-reminder>'] }, { description:'private' }, { item:{ ...serverChoice, command:'foreign' } },
  ]) assert.equal(parse({ ...report, ...change }), null)
})

test('selection alone never starts a service, explicit checks submit only the current pinned identity', async () => {
  snapshot = {items:[codexMcp],partial:false}
  const probes = []
  intercept = (cmd,args) => {
    if (args?.request?.op === 'preview') return catalog
    if (cmd === 'inspect_local_mcp') { probes.push(args); return report }
  }
  await mount()
  await click(byLabel(peek))
  assert.equal(labelled(inspect).length,0)
  await click(byLabel('选入项目 Codex · config.toml · notes'))
  assert.equal(probes.length,0)
  await click(byLabel(inspect))
  assert.deepEqual(probes,[{request:{projectId:7,item:serverChoice}}])
  assert.match(text(), /本次发现\s*read_notes/)
  assert.match(text(), /已结束.*2025-06-18/)
  await click(byLabel('移出项目 Codex · config.toml · notes'))
  assert.doesNotMatch(text(),/本次发现/)
  assert.equal(labelled(inspect).length,0)
  assert.equal(probes.length,1)
  assert.doesNotMatch(JSON.stringify([...storage]),/read_notes|notes|2025-06-18/)
})

test('an abandoned one-time list never survives project switch, re-entry, or receipt uncertainty', async () => {
  snapshot = {items:[codexMcp],partial:false}
  selections.set(7,[serverChoice])
  selections.set(9,[serverChoice])
  let settle,pending,counter=0
  intercept = (cmd,args) => {
    if (args?.request?.op === 'preview') return catalog
    if (cmd === 'inspect_local_mcp') {
      counter++
      return new Promise(resolve => {settle=resolve})
    }
  }
  await mount()
  await click(byLabel(peek))
  const old=byLabel(inspect).props.onClick
  await act(async () => {pending=old();await old()})
  assert.equal(counter,1)
  await switchProject(9)
  await click(byLabel(peek))
  assert.equal(labelled(inspect).length,0)
  await act(async () => {settle(report);await pending;await old()})
  assert.equal(counter,1)
  assert.doesNotMatch(text(),/本次发现/)
  await switchProject(7)
  await click(byLabel(peek))
  intercept = cmd => cmd==='inspect_local_mcp' ? Promise.reject('unsettled') : undefined
  await click(byLabel(inspect))
  assert.equal(byLabel(inspect).props.disabled,true)
  assert.match(text(),/无法确认本次进程已退出/)
})

test('MCP recovery does not launch, replay or require an existing project resource', async () => {
  snapshot = { items: [], partial: false }
  let proof = 'needsReboot'
  intercept = (cmd, args) => {
    if (cmd === 'reconcile_local_mcp') {
      assert.deepEqual(args, {})
      return proof
    }
  }
  await mount({ projects: [], activeProjectId: null })
  assert.equal(calls.filter(([cmd]) => cmd === 'reconcile_local_mcp').length, 0)
  const recover = () => click(buttonByText(root(), '核对上次 MCP 退出'))
  await recover()
  assert.match(text(), /重新启动 Mac/)
  proof = 'rebooted'
  await recover()
  assert.match(text(), /旧记录已归档/)
  assert.equal(calls.filter(([cmd]) => cmd === 'inspect_local_mcp').length, 0)
  await mount({ projects: [], noProviderMode: true })
  assert.doesNotMatch(text(), /核对上次 MCP 退出/)
})

test('an unsettled MCP check stays locked on an untrusted reply and recovery never retries it automatically', async () => {
  snapshot = { items: [codexMcp], partial: false }
  selections.set(7,[serverChoice])
  let evidence = { ok: true, name:'private' }
  intercept = (cmd, args) => {
    if (args?.request?.op === 'preview') return catalog
    if (cmd === 'inspect_local_mcp') return Promise.reject('unsettled')
    if (cmd === 'reconcile_local_mcp') return evidence
    if (cmd === 'local_resource_request') return undefined
  }
  await mount()
  await click(byLabel(peek))
  await click(byLabel(inspect))
  const retry = () => click(buttonByText(root(), '核对检查进程'))
  await retry()
  assert.equal(byLabel(inspect).props.disabled, true)
  assert.match(text(), /退出证据不足/)
  assert.doesNotMatch(text(), /private/)
  evidence = 'exited'
  await retry()
  assert.equal(byLabel(inspect).props.disabled, false)
  assert.equal(calls.filter(([cmd]) => cmd === 'inspect_local_mcp').length, 1)
  assert.match(text(), /再次核对工具列表仍需单独确认/)
})
