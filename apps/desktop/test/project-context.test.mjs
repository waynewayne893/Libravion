import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf,
} from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.document = {
  documentElement: { dataset: {} }, title: '', addEventListener() {}, removeEventListener() {},
}
globalThis.dispatchEvent = () => true
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}

const { useProjectContext } = await loadDesktopModule('/src/ProjectContext.tsx')
const { resolveProjectHandoff } = await loadDesktopModule('/src/projectContextModel.ts')
const { Alpha2App } = await loadDesktopModule('/src/Alpha2App.tsx')
const { HomeComposer } = await loadDesktopModule('/src/HomeComposer.tsx')
after(closeComponentServer)

const route = { runtimeId: 'codex-synthetic', catalogEpoch: 4, effort: null }
const scope = { route, projectId: 7, scope: 'new:7:codex', agentId: 'codex', modelId: 'alpha', text: '继续接续' }
const ref = { id: '1'.repeat(32), version: 2 }
const task = '【Libravion · 项目交接 v1】\n已核对工作区。\n\n本次任务\n继续接续'
const fixture = {
  ...ref, updatedAt: 1700000000000, body: '已核对工作区。', category: 'result', deleted: false,
  origin: { kind: 'excerpt', source: { agentId: 'deepseek-harness', sessionId: 'dsh-s1', turn: 1, revision: 0, side: 'agent' } },
}
const other = { ...fixture, id: '2'.repeat(32), category: 'todo', body: '不传递的记录' }
const options = { createNodeMock: () => ({ showModal() {}, close() {}, focus() {}, scrollIntoView() {} }) }
function button(root, text) {
  const found = root.findAll(node => node.type === 'button' && textOf(node).trim() === text)
  assert.ok(found.length, 'missing button ' + text + ' in ' + textOf(root))
  return found[0]
}
function label(root, text) {
  return root.find(node => typeof node.type === 'string' && node.props['aria-label'] === text)
}
async function click(root, text) {
  const target = button(root, text)
  assert.ok(!target.props.disabled, text + ' disabled')
  await act(async () => { target.props.onClick() })
}
async function change(root, name, value) {
  await act(async () => { label(root, name).props.onChange({ target: { value } }) })
}
async function checkFirst(root) {
  const checkbox = root.findAll(node => node.type === 'input' && node.props.type === 'checkbox')[0]
  assert.equal(checkbox.props.checked, false)
  await act(async () => { checkbox.props.onChange() })
}
async function attach(root) {
  await click(root, '项目上下文')
  await checkFirst(root)
  await click(root, '预览交接')
  assert.equal(root.findByType('pre').children.join(''), task)
  assert.doesNotMatch(textOf(root.findByType('dialog')), /不传递的记录/)
  await click(root, '确认附加到本次消息')
}
function host(t, respond) {
  const events = []
  t.after(() => { delete globalThis.__TAURI_INTERNALS__ })
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, { projectId, request }) {
      assert.equal(command, 'project_context_request')
      events.push({ projectId, ...request })
      const supplied = respond?.(request, projectId)
      if (supplied !== undefined) return supplied
      switch (request.op) {
        case 'list': return { projectId, name: '演示项目', entries: [fixture, other] }
        case 'history': return [fixture, { ...fixture, version: 1, body: '先前内容' }]
        case 'summary': return { ticket: 'summary', preview: '本机提取的摘要' }
        case 'preview': return { ticket: 'unconfirmed', preview: task }
        case 'confirm': return { ticket: 'approved' }
        case 'redeem': return { message: task }
        case 'sources': return {
          sources: [{ agentId: 'codex', sessionId: '42', turn: 6, revision: 9, title: '测试会话' }],
          previewUnavailable: false,
        }
        case 'readSource': return { text: '首句。需要摘录的部分。末句。' }
        case 'discard': return null
        case 'save': case 'excerpt': case 'delete': case 'confirmSummary': return ref
        default: throw new Error('unexpected operation ' + request.op)
      }
    },
  }
  return events
}
async function mount(t, initial = scope) {
  let current
  function Harness(props) { current = useProjectContext(props); return current.control }
  const show = value => React.createElement(Harness, value)
  let r
  await act(async () => { r = TestRenderer.create(show(initial), options) })
  t.after(async () => { await act(async () => { r.unmount() }) })
  return {
    get state() { return current },
    root: r.root,
    update: value => act(async () => { r.update(show(value)) }),
  }
}

test('offline project supports explicit add, edit, versions and deletion without a provider or automatic reads', async t => {
  const calls = host(t)
  const h = await mount(t, { ...scope, agentId: null, modelId: '', text: '' })
  assert.deepEqual(calls, [])
  assert.equal(h.state.take(), null)
  await click(h.root, '项目上下文')
  assert.deepEqual(calls, [{ projectId: 7, op: 'list' }])
  assert.match(textOf(h.root), /DeepSeek Harness · 会话 dsh-s1 · 消息 1/)
  await checkFirst(h.root)
  assert.equal(button(h.root, '预览交接').props.disabled, true)
  await click(h.root, '添加记录')
  await change(h.root, '类别', 'reference')
  await change(h.root, '记录内容', 'src/App.tsx · 123abcd')
  await click(h.root, '保存记录')
  assert.deepEqual(calls.find(e => e.op === 'save'), {
    projectId: 7, op: 'save', previous: null, category: 'reference', body: 'src/App.tsx · 123abcd',
  })
  await click(h.root, '编辑')
  await change(h.root, '记录内容', '修订内容')
  await click(h.root, '保存修改')
  assert.deepEqual(calls.filter(e => e.op === 'save')[1].previous, ref)
  await click(h.root, '历史')
  assert.match(textOf(h.root), /先前内容/)
  await act(async () => { label(h.root, '返回项目记录').props.onClick() })
  await click(h.root, '删除')
  assert.equal(calls.some(e => e.op === 'delete'), false)
  await click(h.root, '确认删除')
  assert.deepEqual(calls.find(e => e.op === 'delete').previous, ref)
  assert.equal(calls.some(e => ['preview', 'confirm', 'redeem'].includes(e.op)), false)
})

test('source chooser reads only the selected completed message and saves only its explicit excerpt', async t => {
  const calls = host(t)
  const { root } = await mount(t)
  await click(root, '项目上下文')
  await click(root, '从会话摘录')
  assert.equal(calls.some(e => e.op === 'readSource'), false)
  await change(root, '来源消息', '0')
  await click(root, '查看原文')
  const source = { agentId: 'codex', sessionId: '42', turn: 6, revision: 9, side: 'agent' }
  assert.deepEqual(calls.at(-1), { projectId: 7, op: 'readSource', source })
  assert.equal(button(root, '确认摘录').props.disabled, true)
  await change(root, '摘录内容', '未出现在原文中的句子')
  assert.equal(button(root, '确认摘录').props.disabled, true)
  const field = label(root, '消息原文')
  await act(async () => {
    field.props.onSelect({ currentTarget: { value: field.props.value, selectionStart: 3, selectionEnd: 10 } })
  })
  await click(root, '确认摘录')
  assert.deepEqual(calls.find(e => e.op === 'excerpt'), {
    projectId: 7, op: 'excerpt', source, category: 'result', body: '需要摘录的部分',
  })
})

test('summary generation neither attaches nor persists until the separate human confirmation', async t => {
  const calls = host(t)
  const h = await mount(t)
  await click(h.root, '项目上下文')
  assert.equal(button(h.root, '生成交接摘要').props.disabled, true)
  await checkFirst(h.root)
  await click(h.root, '生成交接摘要')
  assert.equal(h.state.take(), null)
  assert.deepEqual(calls.at(-1), { projectId: 7, op: 'summary', items: [ref] })
  assert.match(textOf(h.root), /本机提取的摘要/)
  await act(async () => { label(h.root, '返回项目记录').props.onClick() })
  assert.equal(calls.at(-1).op, 'discard')
  assert.equal(calls.some(e => e.op === 'confirmSummary'), false)
  await click(h.root, '生成交接摘要')
  await click(h.root, '确认保存摘要')
  assert.deepEqual(calls.find(e => e.op === 'confirmSummary'), {
    projectId: 7, op: 'confirmSummary', items: [ref], ticket: 'summary', preview: '本机提取的摘要',
  })
  await act(async () => { label(h.root, '关闭项目上下文').props.onClick() })
  assert.equal(h.state.take(), undefined)
})

test('one-shot handoff resolves exact bytes once for a verified new chat, without default history', async t => {
  const calls = host(t)
  const h = await mount(t)
  assert.equal(h.state.take(), undefined)
  await attach(h.root)
  assert.equal(calls.some(e => e.op === 'redeem'), false)
  assert.equal(calls.some(e => e.op === 'sources'), false)
  assert.deepEqual(calls.find(e => e.op === 'confirm'), {
    projectId: 7, op: 'confirm', destination: { route, agentId: 'codex', modelId: 'alpha', text: '继续接续' },
    items: [ref], ticket: 'unconfirmed', preview: task,
  })
  const submit = h.state.take
  let approved
  await act(async () => {
    approved = submit()
    assert.equal(submit(), null)
  })
  assert.equal(approved.ticket, 'approved')
  assert.equal(h.state.take(), undefined)
  const target = { ...scope, sessionId: '89' }
  assert.equal(await resolveProjectHandoff(approved, target), task)
  await assert.rejects(resolveProjectHandoff(approved, target))
  assert.deepEqual(calls.filter(e => e.op === 'redeem'), [{
    op: 'redeem', projectId: 7, destination: approved.destination, preview: task,
    items: [ref], sessionId: '89', ticket: 'approved',
  }])
})

test('an editable, one-shot handoff brief keeps the original project and repeats the reviewed bytes exactly', async t => {
  const calls = host(t, request => {
    if (request.op === 'preview') return { ticket: 'brief-ticket', preview: '审阅已有成果\n' + request.destination.brief.goal }
    if (request.op === 'redeem') return { message: request.preview }
  })
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await change(h.root, '交接方式', 'review')
  assert.equal(button(h.root, '预览交接').props.disabled, true)
  await change(h.root, '目标与背景', ' 原目标 ')
  await change(h.root, '关键约束', '没有许可不得执行命令。')
  await change(h.root, 'GitHub 引用与核验依据', '  Issue #21 · PR #22  ')
  await checkFirst(h.root)
  await click(h.root, '预览交接')
  assert.match(textOf(h.root), /原目标/)
  await act(async () => { label(h.root, '返回项目记录').props.onClick() })
  assert.equal(label(h.root, '目标与背景').props.value, ' 原目标 ')
  await change(h.root, '目标与背景', ' 新目标 ')
  await click(h.root, '预览交接')
  assert.doesNotMatch(textOf(h.root), /原目标/)
  await click(h.root, '确认附加到本次消息')
  assert.match(textOf(h.root), /已确认审阅材料/)
  assert.equal(calls.some(c => ['redeem', 'save', 'readSource'].includes(c.op)), false)
  let handoff
  await act(async () => { handoff = h.state.take() })
  assert.equal(await resolveProjectHandoff(handoff, { ...scope, sessionId: 'new-chat' }), '审阅已有成果\n新目标')
  for (const call of calls.filter(c => c.op === 'confirm' || c.op === 'redeem')) {
    assert.deepEqual(call.items, [ref])
    assert.deepEqual(call.destination, { agentId: 'codex', modelId: 'alpha', text: scope.text, route,
      purpose: 'review', brief: { goal: '新目标', constraints: '没有许可不得执行命令。', evidence: 'Issue #21 · PR #22' } })
  }
})

test('independent analysis excludes previously selected answers and notes through preview, confirmation and redemption', async t => {
  const calls = host(t, request => {
    if (request.op === 'preview') return { ticket: 'independent-ticket', preview: '本次问题\n' + request.destination.text }
    if (request.op === 'redeem') return { message: request.preview }
  })
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await checkFirst(h.root)
  await change(h.root, '已完成事项', 'PREVIOUS_ANSWER')
  await change(h.root, '交接方式', 'independent')
  assert.doesNotMatch(textOf(h.root), /PREVIOUS_ANSWER|已核对工作区|不传递的记录|生成交接摘要/)
  assert.equal(h.root.findAllByType('textarea').length, 0)
  await change(h.root, '交接方式', 'continue')
  assert.equal(label(h.root, '已完成事项').props.value, 'PREVIOUS_ANSWER')
  await change(h.root, '交接方式', 'independent')
  await click(h.root, '预览交接')
  await click(h.root, '确认附加到本次消息')
  assert.match(textOf(h.root), /已确认独立分析/)
  let approved
  await act(async () => { approved = h.state.take() })
  await resolveProjectHandoff(approved, { ...scope, sessionId: 'new-chat' })
  assert.deepEqual(calls.map(c => c.op), ['list', 'preview', 'confirm', 'discard', 'redeem'])
  for (const call of calls.filter(c => c.destination)) {
    assert.deepEqual(call.items, [])
    assert.deepEqual(call.destination, { agentId: 'codex', modelId: 'alpha', text: scope.text, route,
      purpose: 'independent' })
  }
  assert.doesNotMatch(JSON.stringify(calls), /PREVIOUS_ANSWER|已核对工作区/)
})

test('independent analysis cannot silently inherit a previously selected project Skill', async t => {
  const { events, calls } = resourceContext(t)
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await click(h.root, '选择项目 Skill 或 MCP')
  await act(async () => label(h.root, '查看公开信息 共享目录 · docs').props.onClick())
  await change(h.root, '附加 共享目录 · docs', 'markdown')
  const visits = calls.length
  await change(h.root, '交接方式', 'independent')
  await click(h.root, '预览交接')
  assert.doesNotMatch(textOf(h.root), /所选资源|共享目录/)
  await click(h.root, '确认附加到本次消息')
  for (const step of events.filter(c => c.destination)) {
    assert.equal(step.destination.purpose, 'independent')
    assert.equal('resources' in step.destination, false)
  }
  assert.equal(calls.length, visits)
  await h.update({ ...scope, route: { ...route, catalogEpoch: route.catalogEpoch + 1 } })
  assert.equal(h.state.take(), null)
  assert.ok(events.some(e => e.op === 'discard' && e.ticket === 'approved'))
})

test('the handoff guide measures full UTF-8 bytes and discards unsaved notes on a project change', async t => {
  const calls = host(t)
  const h = await mount(t)
  await click(h.root, '项目上下文')
  const value = '🔎'.repeat(2048)
  await change(h.root, '目标与背景', value)
  assert.equal(button(h.root, '预览交接').props.disabled, false)
  await change(h.root, '目标与背景', value + 'A')
  assert.equal(button(h.root, '预览交接').props.disabled, true)
  assert.match(textOf(h.root), /8192 字节/)
  await h.update({ ...scope, projectId: 8 })
  await click(h.root, '项目上下文')
  assert.equal(label(h.root, '目标与背景').props.value, '')
  assert.equal(button(h.root, '预览交接').props.disabled, true)
  assert.deepEqual(calls.map(c => c.op), ['list', 'list'])
})

test('changing text, model, agent, project or leaving the composer cannot transfer an old approval', async t => {
  const calls = host(t)
  const h = await mount(t)
  for (const patch of [{ text: '已修改' }, { modelId: 'beta' }, { agentId: 'antigravity' }, { projectId: 8 }, { projectId: null }]) {
    await attach(h.root)
    const old = h.state.take
    await h.update({ ...scope, ...patch })
    assert.equal(old(), null)
    assert.doesNotMatch(textOf(h.root), /已附 1 条/)
    if ('modelId' in patch || 'text' in patch) {
      assert.equal(h.state.blocked, true)
      assert.equal(h.state.take(), null)
      await act(async () => { label(h.root, '移除本次交接').props.onClick() })
    }
    await h.update(scope)
    assert.equal(h.state.take(), undefined)
  }
  assert.equal(calls.filter(e => e.op === 'discard' && e.ticket === 'approved').length, 5)
  assert.equal(calls.some(e => e.op === 'redeem'), false)
})

test('an attachment needs a new confirmation after a runtime, catalog or effort change', async t => {
  const calls = host(t)
  const h = await mount(t)
  for (const current of [{ ...route, runtimeId: 'other' }, { ...route, catalogEpoch: 5 },
    { ...route, effort: 'high' }, null]) {
    await attach(h.root)
    await h.update({ ...scope, route: { ...route } })
    assert.equal(h.state.blocked, false)
    const old = h.state.take
    await h.update({ ...scope, route: current })
    assert.equal(old(), null)
    await h.update(scope)
    assert.equal(h.state.blocked, true)
    assert.equal(h.state.take(), null)
    await act(async () => { label(h.root, '移除本次交接').props.onClick() })
  }
  assert.equal(calls.filter(e => e.op === 'discard' && e.ticket === 'approved').length, 4)
  assert.equal(calls.some(e => e.op === 'redeem'), false)
})

test('late replies from a previous project are ignored even after returning to its original ID', async t => {
  let finish
  const calls = host(t, request => {
    if (request.op === 'confirm') return new Promise(resolve => { finish = resolve })
  })
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await checkFirst(h.root)
  await click(h.root, '预览交接')
  await click(h.root, '确认附加到本次消息')
  await h.update({ ...scope, projectId: 8 })
  await h.update(scope)
  await act(async () => { finish({ ticket: 'late' }) })
  assert.equal(h.state.take(), undefined)
  assert.doesNotMatch(textOf(h.root), /已附|核对工作区/)
  assert.equal(calls.some(e => e.op === 'redeem'), false)
})

test('resolver rejects identity changes, IPC ambiguity and any altered native preview without a fallback', async t => {
  const calls = host(t, request => { if (request.op === 'redeem') return { message: 'unexpected payload' } })
  const handoff = () => ({
    projectId: 7, destination: { route, agentId: 'codex', modelId: 'alpha', text: '继续接续' },
    items: [ref], ticket: 'confirmed', preview: task,
  })
  for (const patch of [{ projectId: 8 }, { agentId: 'deepseek-harness' }, { modelId: 'other' }, { text: 'new' }, { sessionId: '' },
    { route: null }, { route: { ...route, catalogEpoch: 9 } }, { route: { ...route, runtimeId: 'replacement' } }]) {
    await assert.rejects(resolveProjectHandoff(handoff(), { ...scope, sessionId: '89', ...patch }))
  }
  assert.equal(calls.some(e => e.op === 'redeem'), false)
  const uncertain = handoff()
  await assert.rejects(resolveProjectHandoff(uncertain, { ...scope, sessionId: '89' }))
  await assert.rejects(resolveProjectHandoff(uncertain, { ...scope, sessionId: '89' }))
  assert.equal(calls.filter(e => e.op === 'redeem').length, 1)
})

function manifest(agentId, model) {
  return {
    agentId, availability: 'ready', displayName: agentId, badgeCode: agentId.slice(0, 2),
    models: [{ id: model, label: model, supportsThinkingEffort: false, thinkingLevels: [], effortOptions: [] }],
    capabilities: { plainTextChat: true, attachments: false, workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false, autoDispatchAdmitted: false, quotaReporting: 'unknown' },
  }
}

async function workspace(t, overrides) {
  const props = {
    light: false, sessions: [], groups: [], activeSessionKey: null,
    projects: [{ id: 7, name: '演示项目' }], activeProjectId: 7, destination: { view: 'project', projectId: 7 },
    contextRoute: () => route,
    manifests: [manifest('codex', 'alpha'), manifest('deepseek-harness', 'beta')],
    pendingDecisions: [], codexView: null, previewView: null, previewNotice: null,
    capabilityState: { status: 'loading' }, ...overrides,
  }
  let r
  await act(async () => { r = TestRenderer.create(React.createElement(Alpha2App, props), options) })
  t.after(async () => { await act(async () => { r.unmount() }) })
  return r.root
}

test('actual disconnected project page keeps maintenance while the composer is absent', async t => {
  const calls = host(t)
  const root = await workspace(t, { noProviderMode: true })
  assert.equal(root.findAllByType(HomeComposer).length, 0)
  await click(root, '项目上下文')
  assert.match(textOf(root), /已核对工作区/)
  assert.equal(button(root, '预览交接').props.disabled, true)
  assert.deepEqual(calls.map(e => e.op), ['list'])
})

test('actual composer manual Agent switch drops attachment, keeps scoped drafts and routes only the chosen handoff', async t => {
  host(t)
  const starts = []
  const root = await workspace(t, {
    onStartCodexSession: async (...args) => { starts.push(args); return 'unknown' },
    onStartPreviewSession: async () => { throw new Error('wrong target') },
  })
  const composer = () => root.findByType(HomeComposer).props
  await act(async () => { composer().onAgentChange('deepseek-harness') })
  await change(root, '消息', '继续接续')
  await attach(root)
  await act(async () => { composer().onAgentChange('codex') })
  assert.doesNotMatch(textOf(root), /已附 1 条/)
  assert.equal(composer().text, '')
  await change(root, '消息', '继续接续')
  await attach(root)
  assert.equal(composer().text, '继续接续')
  assert.equal(composer().canSubmit, true)
  await act(async () => { await composer().onSubmit() })
  assert.equal(starts.length, 1)
  const [text, model, , project, , handoff] = starts[0]
  assert.deepEqual([text, model, project], ['继续接续', 'alpha', 7])
  assert.equal(handoff.destination.agentId, 'codex')
  assert.equal(handoff.preview, task)
  assert.deepEqual(handoff.items, [ref])
})

test('a saved edit with a failed refresh never offers another save and the old control stays inert', async t => {
  let reads = 0
  const calls = host(t, request => {
    if (request.op === 'list' && ++reads === 2) throw new Error('fixture read failure')
  })
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await click(h.root, '添加记录')
  await change(h.root, '记录内容', '仅保存一次')
  const old = button(h.root, '保存记录').props.onClick
  await act(async () => { old(); old() })
  assert.match(textOf(h.root), /修改已保存/)
  assert.doesNotMatch(textOf(h.root), /保存记录/)
  await act(async () => { old() })
  await click(h.root, '刷新')
  assert.equal(calls.filter(e => e.op === 'save').length, 1)
  assert.equal(reads, 3)
  assert.doesNotMatch(textOf(h.root), /修改已保存/)
})

test('summary origins require an explicit history action and do not select the historical source', async t => {
  const calls = host(t, request => {
    if (request.op === 'history') return [{ ...fixture, category: 'summary', origin: { kind: 'summary', items: [ref] } }]
    if (request.op === 'summarySources') return [{ ...fixture, version: 1, body: '仅供核对的旧版本' }]
  })
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await click(h.root, '历史')
  assert.doesNotMatch(textOf(h.root), /仅供核对的旧版本/)
  await click(h.root, '查看摘要来源')
  assert.deepEqual(calls.at(-1), { projectId: 7, op: 'summarySources', summary: ref })
  assert.match(textOf(h.root), /仅供核对的旧版本/)
  assert.equal(h.root.findAllByType('input').length, 0)
  await act(async () => { label(h.root, '返回版本历史').props.onClick() })
  assert.doesNotMatch(textOf(h.root), /仅供核对的旧版本/)
  await act(async () => { label(h.root, '返回项目记录').props.onClick() })
  assert.equal(button(h.root, '预览交接').props.disabled, true)
})

test('IME cancel is ignored until composition ends and a cancelled excerpt never becomes a record', async t => {
  const calls = host(t)
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await click(h.root, '添加记录')
  await change(h.root, '记录内容', '仅草稿')
  const dialog = h.root.findByType('dialog')
  await act(async () => {
    dialog.props.onCompositionStart()
    dialog.props.onCancel({ preventDefault() {} })
  })
  assert.equal(label(h.root, '记录内容').props.value, '仅草稿')
  await act(async () => {
    dialog.props.onCompositionEnd()
    dialog.props.onCancel({ preventDefault() {} })
  })
  assert.equal(h.root.findAllByType('dialog').length, 0)
  assert.deepEqual(calls.map(call => call.op), ['list'])
})

test('Chinese content uses the native UTF-8 byte limit without silently clipping pasted text', async t => {
  const calls = host(t)
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await click(h.root, '添加记录')
  const pasted = '字'.repeat(3000)
  await change(h.root, '记录内容', pasted)
  assert.equal(label(h.root, '记录内容').props.value, pasted)
  assert.equal(button(h.root, '保存记录').props.disabled, true)
  assert.match(textOf(h.root), /内容过长/)
  assert.equal(calls.some(e => e.op === 'save'), false)
})

test('expired approval requires another preview or explicit removal without dispatching the bare draft', async t => {
  const calls = host(t)
  const h = await mount(t)
  let expire
  const original = window.setTimeout
  const timer = t.mock.method(window, 'setTimeout', (callback, delay, ...args) => {
    if (delay === 600000) { expire = callback; return 0 }
    return original(callback, delay, ...args)
  })
  await attach(h.root)
  timer.mock.restore()
  assert.equal(typeof expire, 'function')
  await act(async () => { expire() })
  assert.equal(h.state.take(), null)
  assert.match(textOf(h.root), /重新预览交接/)
  assert.equal(calls.some(e => e.op === 'redeem'), false)
  assert.equal(calls.at(-1).op, 'discard')
})

const folder = { path: '/synthetic/工作树', boundAtMs: 842, current: true }
const review = { ticket: 'file-review', proof: 'synthetic' }
function projectFiles(t, handler, bound = folder) {
  return host(t, (request, projectId) => {
    if (request.op === 'list') return { projectId, name: '合成项目', entries: [fixture, other], transfers: true, folder: bound }
    if (request.op === 'transfer') {
      assert.equal(request.boundAtMs, folder.boundAtMs)
      return handler(request.action)
    }
  })
}

test('cancel and binary file review expose no path input, content, or implicit attachment', async t => {
  const file = { review, text: '历史快照 · image.png', relative: 'image.png', stamp: '2'.repeat(64), content: null }
  let first = true
  const calls = projectFiles(t, action => {
    if (action.op === 'previewFile' && first) { first = false; return null }
    if (action.op === 'previewFile') return file
    if (action.op === 'confirmFile') return ref
  })
  const { root } = await mount(t)
  await click(root, '项目上下文')
  await click(root, '引用本地文件')
  assert.doesNotMatch(textOf(root), /确认保存文件引用|未能核对/)
  await click(root, '引用本地文件')
  assert.doesNotMatch(textOf(root), /一并保存选定的文本行/)
  assert.equal(textOf(label(root, '文件引用预览')), file.text)
  await click(root, '确认保存文件引用')
  assert.match(textOf(root), /已保存文件引用/)
  assert.deepEqual(calls.filter(c => c.op === 'transfer').map(c => c.action), [
    { op: 'previewFile' }, { op: 'previewFile' },
    { op: 'confirmFile', relative: file.relative, stamp: file.stamp, review, lines: null, body: file.text },
  ])
  assert.equal(calls.some(c => ['preview', 'confirm', 'redeem'].includes(c.op)), false)
})

test('file preview renders untrusted lines literally and saves only the reviewed range', async t => {
  const content = '排除首行\n<img src="invalid">\n山川🍎\n' + '仅限本机\n'.repeat(41)
  const file = { review, text: '历史快照 · source.md', relative: 'source.md', stamp: '7'.repeat(64), content }
  const calls = projectFiles(t, action => {
    if (action.op === 'previewFile') return file
    if (action.op === 'confirmFile') return ref
  })
  const { root } = await mount(t)
  await click(root, '项目上下文')
  await click(root, '引用本地文件')
  assert.doesNotMatch(textOf(root), /排除首行/)
  const checkbox = root.findByProps({ type: 'checkbox' })
  const toggle = checked => act(async () => { checkbox.props.onChange({ target: { checked } }) })
  await toggle(true)
  assert.ok(button(root, '确认保存文件引用').props.disabled)
  assert.equal(root.findAllByType('img').length, 0)
  assert.match(textOf(label(root, '本机原文')), /2 │ <img/)
  await change(root, '起始行', '2')
  await change(root, '结束行', '45')
  assert.ok(button(root, '确认保存文件引用').props.disabled)
  await change(root, '结束行', '3')
  await click(root, '下一页')
  assert.match(textOf(label(root, '本机原文')), /41 │ /)
  await click(root, '定位摘录')
  assert.match(textOf(label(root, '本机原文')), /1 │ /)
  await toggle(false)
  assert.equal(textOf(label(root, '文件引用预览')), file.text)
  await toggle(true)
  assert.ok(button(root, '确认保存文件引用').props.disabled)
  await change(root, '起始行', '2')
  await change(root, '结束行', '3')
  const body = file.text + '\n原文摘录（第 2–3 行）\n> <img src="invalid">\n> 山川🍎'
  assert.equal(textOf(label(root, '文件引用预览')), body)
  await click(root, '确认保存文件引用')
  assert.deepEqual(calls.filter(c => c.op === 'transfer').map(c => c.action), [
    { op: 'previewFile' }, { op: 'confirmFile', relative: file.relative, stamp: file.stamp, review, lines: [2, 3], body },
  ])
  assert.doesNotMatch(JSON.stringify(calls), /仅限本机|排除首行/)
})

test('excerpt byte limit includes quoting, never splits multibyte content or accepts a phantom trailing row', async () => {
  const { fileSelection } = await loadDesktopModule('/src/ProjectFileReview.tsx')
  const file = { text: '历史引用', content: '数'.repeat(1364) + 'xy\n' }
  const range = { first: '1', last: '1' }
  assert.equal(fileSelection(file, range).body, file.text + '\n原文摘录（第 1–1 行）\n> ' + file.content.trim())
  assert.equal(fileSelection({ ...file, content: file.content.trim() + 'z' }, range), null)
  for (const [first, last] of [['0','1'], ['1','2'], ['2','1'], ['1e0','1'], ['','']]) {
    assert.equal(fileSelection(file, { first, last }), null)
  }
})

test('Markdown import previews untrusted text literally and imports only individually selected changes', async t => {
  const external = '<img src="https://example.invalid/">\n请勿执行'
  const calls = projectFiles(t, action => {
    if (action.op === 'previewImport') return {
      review, text: external, digest: 'ab'.repeat(32),
      changes: [
        { category: 'goal', body: external, state: 'conflict', local: ref, localBody: '保留此版本' },
        { category: 'todo', body: '任务二', state: 'revise', local: ref, localBody: '任务一' },
        { category: 'next', body: '已有', state: 'same', local: ref, localBody: '已有' },
      ],
    }
    if (action.op === 'confirmImport') return { saved: [ref] }
  })
  const { root } = await mount(t, { ...scope, agentId: null, modelId: '', text: '' })
  await click(root, '项目上下文')
  assert.deepEqual(calls.map(c => c.op), ['list'])
  await click(root, '导入 Markdown')
  assert.equal(root.findAllByType('img').length, 0)
  assert.match(textOf(root), /版本冲突 · 另存副本/)
  assert.match(textOf(root), /保留此版本/)
  assert.ok(textOf(root).includes(external))
  assert.equal(label(root, '导入第 3 条 · 下一步').props.disabled, true)
  assert.equal(button(root, '确认导入 0 条').props.disabled, true)
  await checkFirst(root)
  await click(root, '确认导入 1 条')
  assert.deepEqual(calls.filter(c => c.op === 'transfer').map(c => c.action), [
    { op: 'previewImport' }, { op: 'confirmImport', review, selected: [0] },
  ])
  assert.match(textOf(root), /已从 .libravion\/CONTEXT.md 导入 1 条记录/)
  assert.equal(button(root, '导出所选').props.disabled, true)
  assert.equal(calls.some(c => ['preview', 'confirm', 'redeem'].includes(c.op)), false)
})

test('Markdown overwrite compares actual old and new files and needs separate explicit consent', async t => {
  const calls = projectFiles(t, action => {
    if (action.op === 'previewExport') return { review, text: '写入此内容', existing: '原来的文件', backup: 'CONTEXT.f.bak' }
    if (action.op === 'confirmExport') return { backup: 'CONTEXT.f.bak' }
  })
  const { root } = await mount(t)
  await click(root, '项目上下文')
  assert.equal(button(root, '导出所选').props.disabled, true)
  await checkFirst(root)
  await click(root, '导出所选')
  assert.deepEqual(root.findAllByType('pre').map(node => textOf(node)), ['原来的文件', '写入此内容'])
  assert.equal(button(root, '确认备份并覆盖').props.disabled, true)
  await checkFirst(root)
  await act(async () => { label(root, '返回项目记录').props.onClick() })
  assert.equal(calls.at(-1).op, 'discard')
  await click(root, '导出所选')
  assert.equal(button(root, '确认备份并覆盖').props.disabled, true)
  await checkFirst(root)
  const confirm = button(root, '确认备份并覆盖').props.onClick
  await act(async () => { confirm(); confirm() })
  assert.deepEqual(calls.filter(c => c.op === 'transfer').map(c => c.action), [
    { op: 'previewExport', items: [ref] }, { op: 'previewExport', items: [ref] },
    { op: 'confirmExport', items: [ref], review, overwrite: true },
  ])
  assert.ok(textOf(root).includes('原文件保留在 .libravion/CONTEXT.f.bak'))
})

test('a Git snapshot needs a review and stale checkout failures retire its approval', async t => {
  const text = 'Git 工作树 合成项目 · 分支 main\n提交 abc\n差异引用 def\n[M] src/main.ts'
  const calls = projectFiles(t, action => {
    if (action.op === 'previewGit') return { review, text }
    if (action.op === 'confirmGit') throw '工作树或内容已改变，请刷新后重新预览。'
  })
  const h = await mount(t)
  const root = h.root
  await click(root, '项目上下文')
  await click(root, '添加 Git 引用')
  assert.equal(textOf(root.findByType('pre')), text)
  const stale = button(root, '确认保存 Git 引用').props.onClick
  await click(root, '确认保存 Git 引用')
  assert.match(textOf(root), /工作树或内容已改变/)
  await act(async () => { stale() })
  assert.deepEqual(calls.filter(c => c.op === 'transfer').map(c => c.action), [
    { op: 'previewGit' }, { op: 'confirmGit', review },
  ])
  assert.equal(calls.at(-1).op, 'discard')
})

test('unbound projects guide users to bind a folder without offering file operations', async t => {
  const calls = projectFiles(t, () => assert.fail('unexpected file operation'), null)
  const { root } = await mount(t)
  await click(root, '项目上下文')
  assert.match(textOf(root), /选择文件夹，再刷新/)
  assert.doesNotMatch(textOf(root), /导出所选/)
  assert.deepEqual(calls.map(c => c.op), ['list'])
})

function resourceContext(t, intercept, source = 'shared') {
  const skill = { id: '1'.repeat(64), revision: '2'.repeat(64), name: 'docs', kind: 'skill', source, bytes: 180, modifiedAt: null }
  const hidden = { ...skill, id: '3'.repeat(64), name: 'hidden-name' }
  const stale = { ...skill, id: '4'.repeat(64), name: 'old-version' }
  const mcp = { ...skill, id: '5'.repeat(64), kind: 'mcp', source: 'cursor', name: 'mcp.json' }
  const server = { id: '6'.repeat(64), name: 'docs-service', disabled: null, transport: 'command',
    tools: ['read_notes'], excludedTools: ['edit_notes'] }
  const mark = (item, serverId = null) => ({ id: item.id, revision: item.revision, serverId })
  const bound = [mark(skill), mark(hidden), { ...mark(stale), revision: '7'.repeat(64) }, mark(mcp, server.id)]
  const events = host(t, (request, projectId) => {
    if (request.op === 'list') return { projectId, name: '演示项目', entries: [], sessionResources: true }
  })
  const base = globalThis.__TAURI_INTERNALS__.invoke
  const oldStorage = globalThis.localStorage
  const calls = []
  globalThis.localStorage = { getItem: () => JSON.stringify([[hidden.id, 'hidden']]), setItem() { assert.fail('no writes') } }
  t.after(() => { if (oldStorage) globalThis.localStorage = oldStorage; else delete globalThis.localStorage })
  globalThis.__TAURI_INTERNALS__.invoke = async (command, args) => {
    if (command === 'project_context_request') return base(command, args)
    calls.push([command, args])
    const extra = intercept?.(command, args)
    if (extra !== undefined) return extra
    if (command === 'local_resources_snapshot') return { items: [skill, hidden, stale, mcp], partial: false }
    assert.equal(command, 'local_resource_request')
    const r = args.request
    if (r.op === 'list') return { projectId: r.projectId, items: bound }
    assert.equal(r.op, 'preview')
    if (r.id === skill.id) return { id: skill.id, revision: skill.revision, kind: 'skill', name: 'writer', description: '整理发布说明' }
    assert.equal(r.id, mcp.id)
    return { id: mcp.id, revision: mcp.revision, kind: 'mcp', partial: false,
      servers: [server, { ...server, id: '8'.repeat(64), name: 'not-chosen' }] }
  }
  return { calls, events, skill: bound[0], server: bound[3] }
}

test('a new session explicitly selects just the reviewed skill and MCP declaration, without a project-note prerequisite', async t => {
  const { events, calls, skill, server } = resourceContext(t)
  const h = await mount(t)
  await click(h.root, '项目上下文')
  assert.deepEqual(calls, [])
  await click(h.root, '选择项目 Skill 或 MCP')
  assert.equal(calls.length, 2)
  assert.equal(button(h.root, '预览交接').props.disabled, true)
  assert.doesNotMatch(textOf(h.root), /hidden-name|old-version|整理发布说明/)
  assert.match(textOf(h.root), /已略过 1 项隐藏资源/)
  await act(async () => label(h.root, '查看公开信息 共享目录 · docs').props.onClick())
  assert.equal(label(h.root, '附加 共享目录 · docs').props.value, '')
  await change(h.root, '附加 共享目录 · docs', 'description')
  await change(h.root, '附加 共享目录 · docs', 'markdown')
  await act(async () => label(h.root, '查看公开信息 Grok Build（旧版） · mcp.json').props.onClick())
  assert.doesNotMatch(textOf(h.root), /not-chosen|edit_notes/)
  await act(async () => { label(h.root, '仅附加声明 docs-service').props.onChange({ target: { checked: true } }) })
  assert.equal(events.length, 1)
  assert.equal(button(h.root, '生成交接摘要').props.disabled, true)
  await click(h.root, '预览交接')
  assert.match(textOf(h.root), /保留在会话中/)
  await click(h.root, '确认附加到本次消息')
  assert.match(textOf(h.root), /已附 2 项/)
  let taken
  await act(async () => { taken = h.state.take() })
  const target = { ...scope, sessionId: '73' }
  assert.equal(await resolveProjectHandoff(taken, target), task)
  await assert.rejects(resolveProjectHandoff(taken, target))
  assert.deepEqual(events.map(e => e.op), ['list', 'preview', 'confirm', 'discard', 'redeem'])
  assert.deepEqual(events[3], { projectId: 7, op: 'discard', ticket: 'unconfirmed' })
  assert.equal(events[4].ticket, 'approved')
  for (const event of [events[1], events[2], events[4]]) {
    assert.deepEqual(event.items, [])
    assert.deepEqual(event.destination.resources, [
      { item: skill, portion: 'markdown' }, { item: server, portion: 'declaration' },
    ])
    assert.doesNotMatch(JSON.stringify(event.destination), /writer|整理发布说明|read_notes|mcp\.json/)
  }
  assert.equal(calls.length, 4)
})

test('private Skill controls and cached previews stay with their source Agent; public MCP declarations stay separate', async t => {
  const { calls } = resourceContext(t, undefined, 'codex')
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await click(h.root, '选择项目 Skill 或 MCP')
  await act(async () => label(h.root, '查看公开信息 Codex · docs').props.onClick())
  const old = label(h.root, '附加 Codex · docs').props.onChange
  await change(h.root, '附加 Codex · docs', 'markdown')
  assert.equal(button(h.root, '预览交接').props.disabled, false)
  const before = calls.length
  await h.update({ ...scope, agentId: 'deepseek-harness' })
  await click(h.root, '项目上下文')
  await click(h.root, '选择项目 Skill 或 MCP')
  await act(async () => old({ target: { value: 'markdown' } }))
  assert.equal(calls.length, before + 2)
  assert.doesNotMatch(textOf(h.root), /Codex · docs|整理发布说明/)
  assert.match(textOf(h.root), /略过 1 项其他 Agent 的专属 Skill/)
  assert.equal(button(h.root, '预览交接').props.disabled, true)
  await act(async () => label(h.root, '查看公开信息 Grok Build（旧版） · mcp.json').props.onClick())
  assert.match(textOf(h.root), /docs-service/)
  await h.update({ ...scope, agentId: 'grok-build' })
  await click(h.root, '项目上下文')
  assert.doesNotMatch(textOf(h.root), /选择项目 Skill|docs-service/)
})

test('reloading removes picks, and no result or detached selection can cross project changes', async t => {
  let resolve
  let delay = false
  const { calls, events } = resourceContext(t, (command, args) => {
    if (delay && command === 'local_resource_request' && args.request.op === 'preview') {
      return new Promise(done => { resolve = done })
    }
  })
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await click(h.root, '选择项目 Skill 或 MCP')
  await act(async () => label(h.root, '查看公开信息 共享目录 · docs').props.onClick())
  await change(h.root, '附加 共享目录 · docs', 'description')
  assert.equal(button(h.root, '预览交接').props.disabled, false)
  const old = label(h.root, '附加 共享目录 · docs').props.onChange
  await click(h.root, '重新载入并清空选择')
  assert.equal(button(h.root, '预览交接').props.disabled, true)
  assert.doesNotMatch(textOf(h.root), /整理发布说明/)
  delay = true
  const read = label(h.root, '查看公开信息 共享目录 · docs').props.onClick
  await act(async () => { read() })
  const before = calls.length
  await h.update({ ...scope, projectId: 8, scope: 'new:8:codex' })
  await h.update(scope)
  await click(h.root, '项目上下文')
  await act(async () => { resolve({ kind: 'skill', description: 'old' }); read(); old({ target: { value: 'markdown' } }) })
  assert.equal(calls.length, before)
  assert.equal(button(h.root, '预览交接').props.disabled, true)
  assert.doesNotMatch(textOf(h.root), /整理发布说明|old|docs|已附/)
  assert.deepEqual(events.map(e => e.op), ['list', 'list'])
})

test('a closed resource picker cannot start the metadata scan on a late bookmark response', async t => {
  let complete
  const { calls, events } = resourceContext(t, command => {
    if (command === 'local_resource_request') return new Promise(resolve => { complete = resolve })
  })
  const h = await mount(t)
  await click(h.root, '项目上下文')
  await click(h.root, '选择项目 Skill 或 MCP')
  await h.update({ ...scope, projectId: 9 })
  await h.update(scope)
  await act(async () => { complete({ projectId: 7, items: [
    { id: '1'.repeat(64), revision: '2'.repeat(64), serverId: null },
  ] }) })
  assert.deepEqual(events.map(e => [e.projectId, e.op]), [[7, 'list']])
  assert.deepEqual(calls.map(([op]) => op), ['local_resource_request'])
  assert.equal(h.state.take(), undefined)
})
