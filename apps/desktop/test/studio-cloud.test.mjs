import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import {
  buttonByText,
  closeComponentServer,
  loadDesktopModule,
  textOf,
  React,
  TestRenderer,
  act,
} from './componentHarness.mjs'

const storage = new Map()
globalThis.window = globalThis
globalThis.localStorage = {
  getItem: (k) => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
}

const { CloudPanel, evidenceLabel, parseCloudError } = await loadDesktopModule(
  '/src/studio/cloud/index.ts',
)
after(closeComponentServer)

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

function makeReceipt(overrides = {}) {
  return {
    receiptId: 'cr-001',
    idempotencyKey: 'wf-key-0001',
    provider: 'github-actions',
    projectId: 1,
    repository: 'waynewayne893/Libravion',
    environment: 'github-actions',
    nativeTaskId: '52719204631',
    workflowOrTarget: 'sign-mac-preview.yml',
    branch: 'main',
    commitSha: '15e97ca4a156c636178452c72b44f6bc248f5f3d',
    prNumber: null,
    status: 'succeeded',
    statusDetail: 'CI 状态: completed / 结论: success',
    evidenceSource: 'synthetic',
    webUrl: 'https://github.com/waynewayne893/Libravion/actions/runs/52719204631',
    billableAuthorized: false,
    resubmitBlocked: false,
    recoveredAfterExit: false,
    createdAtMs: 1000,
    updatedAtMs: 2000,
    lastQueriedAtMs: 2000,
    ...overrides,
  }
}

test('CloudPanel recovers unknown-outcome receipts on mount and surfaces anti-resubmit alert', async () => {
  const actions = []
  const locked = makeReceipt({
    receiptId: 'cr-locked',
    status: 'submission_outcome_unknown',
    statusDetail: '应用在上次提交期间退出，远端结果未知。',
    evidenceSource: 'local_receipt_store',
    resubmitBlocked: true,
    recoveredAfterExit: true,
    nativeTaskId: null,
  })
  const transport = async (action) => {
    actions.push(action)
    if (action.op === 'recoverSession') {
      return {
        evidenceSource: 'local_receipt_store',
        liveRemote: false,
        notice: '已恢复 1 条退出前未完成的提交回执，并标记为结果未知。',
        payload: { recoveredCount: 1, blockedReceipts: [locked], receipts: [locked] },
      }
    }
    throw new Error('unexpected op: ' + action.op)
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(CloudPanel, {
        project: 1,
        launch: () => {},
        reference: () => {},
        transport,
      }),
    )
  })
  await flush()

  const text = textOf(renderer.toJSON())
  assert.equal(actions[0].op, 'recoverSession')
  assert.ok(text.includes('防重发锁定'))
  assert.ok(text.includes('退出恢复'))
  assert.ok(text.includes('提交结果未知'))
  assert.ok(text.includes('本地回执台账'))
  await act(async () => { renderer.unmount() })
})

test('receipt filtering queries by repository, environment, and nativeTaskId', async () => {
  const actions = []
  const transport = async (action) => {
    actions.push(action)
    if (action.op === 'recoverSession') {
      return {
        evidenceSource: 'local_receipt_store',
        liveRemote: false,
        notice: 'ok',
        payload: { recoveredCount: 0, blockedReceipts: [], receipts: [] },
      }
    }
    if (action.op === 'listReceipts') {
      return {
        evidenceSource: 'live_remote',
        liveRemote: true,
        notice: '命中 1 条',
        payload: [makeReceipt({ evidenceSource: 'live_remote' })],
      }
    }
    throw new Error('unexpected op: ' + action.op)
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(CloudPanel, {
        project: null,
        launch: () => {},
        reference: () => {},
        transport,
      }),
    )
  })
  await flush()

  const root = renderer.root
  await act(async () => {
    root.findByProps({ 'aria-label': '筛选仓库' }).props.onChange({ target: { value: 'waynewayne893/Libravion' } })
    root.findByProps({ 'aria-label': '筛选环境' }).props.onChange({ target: { value: 'github-actions' } })
    root.findByProps({ 'aria-label': '筛选原生任务 ID' }).props.onChange({ target: { value: '52719204631' } })
  })
  await act(async () => {
    buttonByText(root, '查询回执').props.onClick()
  })
  await flush()

  const query = actions.find((a) => a.op === 'listReceipts')
  assert.deepEqual(query, {
    op: 'listReceipts',
    repository: 'waynewayne893/Libravion',
    environment: 'github-actions',
    nativeTaskId: '52719204631',
    onlyBlocked: false,
  })
  assert.ok(textOf(renderer.toJSON()).includes('真实远端回执'))
  await act(async () => { renderer.unmount() })
})

test('permission_denied and remote_failed errors render distinct messages', async () => {
  let failWith = JSON.stringify({
    kind: 'permission_denied',
    message: 'HTTP 403 forbidden',
    retryable: false,
    receiptId: null,
    resubmitBlocked: false,
  })
  const transport = async (action) => {
    if (action.op === 'recoverSession') {
      return {
        evidenceSource: 'local_receipt_store',
        liveRemote: false,
        notice: 'ready',
        payload: { recoveredCount: 0, blockedReceipts: [], receipts: [] },
      }
    }
    throw failWith
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(CloudPanel, {
        project: null,
        launch: () => {},
        reference: () => {},
        transport,
      }),
    )
  })
  await flush()

  const root = renderer.root
  await act(async () => {
    root.findByProps({ 'aria-label': 'GitHub 仓库' }).props.onChange({ target: { value: 'org/private' } })
  })
  await act(async () => {
    buttonByText(root, '读取仓库概览').props.onClick()
  })
  await flush()
  assert.ok(textOf(renderer.toJSON()).includes('权限不足'))

  failWith = JSON.stringify({
    kind: 'remote_failed',
    message: 'HTTP 422 invalid workflow',
    retryable: false,
    receiptId: null,
    resubmitBlocked: false,
  })
  await act(async () => {
    buttonByText(root, '读取仓库概览').props.onClick()
  })
  await flush()
  assert.ok(textOf(renderer.toJSON()).includes('远端失败'))

  const parsed = parseCloudError(failWith)
  assert.equal(parsed.kind, 'remote_failed')
  assert.equal(evidenceLabel('synthetic'), '合成验证')
  assert.equal(evidenceLabel('live_remote'), '真实远端回执')
  await act(async () => { renderer.unmount() })
})

test('GitHub overview renders CI, logs, branches, commits, PRs and emits artifact references', async () => {
  const refs = []
  const transport = async (action) => {
    if (action.op === 'recoverSession') {
      return {
        evidenceSource: 'local_receipt_store',
        liveRemote: false,
        notice: 'ready',
        payload: { recoveredCount: 0, blockedReceipts: [], receipts: [] },
      }
    }
    if (action.op === 'queryRepoOverview') {
      return {
        evidenceSource: 'synthetic',
        liveRemote: false,
        notice: '已加载合成概览',
        payload: {
          repository: 'demo/repo',
          branch: 'main',
          workflows: [{ id: 1, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }],
          runs: [{
            databaseId: 123456,
            name: 'CI',
            workflowName: 'CI',
            status: 'completed',
            conclusion: 'success',
            headBranch: 'main',
            headSha: 'abcdef1234567890',
            event: 'push',
            url: 'https://github.com/demo/repo/actions/runs/123456',
            createdAt: null,
            updatedAt: null,
            jobs: [],
            artifacts: [{ id: 1, name: 'dist', sizeInBytes: 100, expired: false, createdAt: null, downloadUrl: null }],
          }],
          pullRequests: [{
            number: 80,
            title: 'CloudPanel draft',
            state: 'OPEN',
            headRefName: 'feat/030-cloud-github',
            baseRefName: 'feat/unified-workspace-030',
            headRefOid: 'abcdef1234567890',
            isDraft: true,
            url: 'https://github.com/demo/repo/pull/80',
            updatedAt: null,
            checks: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', url: null }],
          }],
          issues: [],
          branches: [{ name: 'main', commitSha: 'abcdef1234567890', protected: true }],
          commits: [{ sha: 'abcdef1234567890', shortSha: 'abcdef1234', message: 'feat: cloud panel', author: 'dev', date: '2026-12-30', url: null }],
          localDiscovery: null,
          partialErrors: [],
        },
      }
    }
    if (action.op === 'queryRunLog') {
      return {
        evidenceSource: 'synthetic',
        liveRemote: false,
        notice: '日志完成',
        payload: {
          repository: 'demo/repo',
          nativeTaskId: '123456',
          failedOnly: false,
          text: 'step 1 ok\nstep 2 ok',
          lineCount: 2,
          truncated: false,
        },
      }
    }
    if (action.op === 'buildReference') {
      return {
        evidenceSource: 'synthetic',
        liveRemote: false,
        notice: '已生成引用',
        payload: {
          title: '云端成果 · demo/repo #123456',
          text: `仓库：${action.repository}\n原生任务 ID：${action.nativeTaskId ?? ''}\nPR：${action.prNumber ?? ''}`,
          repository: action.repository,
          environment: action.environment,
          nativeTaskId: action.nativeTaskId ?? null,
          branch: action.branch ?? null,
          commitSha: action.commitSha ?? null,
          prNumber: action.prNumber ?? null,
          evidenceSource: 'synthetic',
        },
      }
    }
    throw new Error('unexpected op: ' + action.op)
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(CloudPanel, {
        project: 2,
        launch: () => {},
        reference: (title, text) => refs.push({ title, text }),
        transport,
      }),
    )
  })
  await flush()

  const root = renderer.root
  await act(async () => {
    root.findByProps({ 'aria-label': 'GitHub 仓库' }).props.onChange({ target: { value: 'demo/repo' } })
  })
  await act(async () => {
    buttonByText(root, '读取仓库概览').props.onClick()
  })
  await flush()
  assert.ok(textOf(renderer.toJSON()).includes('合成验证'))
  assert.ok(textOf(renderer.toJSON()).includes('#123456'))

  await act(async () => {
    buttonByText(root, '读取日志').props.onClick()
  })
  await flush()
  assert.ok(textOf(renderer.toJSON()).includes('step 1 ok'))

  await act(async () => {
    buttonByText(root, '引用成果').props.onClick()
  })
  await flush()
  assert.equal(refs.length, 1)
  assert.ok(refs[0].text.includes('123456'))

  await act(async () => {
    buttonByText(root, 'PR 与检查').props.onClick()
  })
  await act(async () => {
    buttonByText(root, '引用 PR').props.onClick()
  })
  await flush()
  assert.equal(refs.length, 2)
  assert.ok(refs[1].text.includes('80'))

  await act(async () => {
    buttonByText(root, '分支与提交').props.onClick()
  })
  assert.ok(textOf(renderer.toJSON()).includes('abcdef1234'))
  await act(async () => { renderer.unmount() })
})

test('native cloud session launch requires authorization checkbox and forwards exact Launch shape', async () => {
  const launches = []
  const actions = []
  const transport = async (action) => {
    actions.push(action)
    if (action.op === 'recoverSession') {
      return {
        evidenceSource: 'local_receipt_store',
        liveRemote: false,
        notice: 'ready',
        payload: { recoveredCount: 0, blockedReceipts: [], receipts: [] },
      }
    }
    if (action.op === 'listReceipts') {
      return { evidenceSource: 'local_receipt_store', liveRemote: false, notice: 'ok', payload: [] }
    }
    if (action.op === 'prepareNativeLaunch') {
      return {
        evidenceSource: 'local_receipt_store',
        liveRemote: false,
        notice: '已准备启动',
        payload: {
          title: 'Codex Cloud',
          launch: { tool: 'codex-cloud', project: null, target: 'env_42' },
          warning: 'billing notice',
          receipt: null,
        },
      }
    }
    throw new Error('unexpected op: ' + action.op)
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(CloudPanel, {
        project: null,
        launch: (title, options) => launches.push({ title, options }),
        reference: () => {},
        transport,
      }),
    )
  })
  await flush()

  const root = renderer.root
  assert.equal(buttonByText(root, 'Codex Cloud').props.disabled, true)

  const checkboxes = root.findAll((n) => n.type === 'input' && n.props.type === 'checkbox')
  await act(async () => {
    root.findByProps({ 'aria-label': 'Codex Cloud 环境' }).props.onChange({ target: { value: 'env_42' } })
    checkboxes[0].props.onChange({ target: { checked: true } })
  })
  assert.equal(buttonByText(root, 'Codex Cloud').props.disabled, false)

  await act(async () => {
    buttonByText(root, 'Codex Cloud').props.onClick()
  })
  await flush()

  assert.equal(launches.length, 1)
  assert.deepEqual(launches[0], {
    title: 'Codex Cloud',
    options: { tool: 'codex-cloud', project: null, target: 'env_42' },
  })
  const prepare = actions.find((a) => a.op === 'prepareNativeLaunch')
  assert.equal(prepare.authorizationConfirmed, true)
  await act(async () => { renderer.unmount() })
})

test('workflow submit requires authorization and stays blocked when receipt outcome is unknown', async () => {
  const actions = []
  let locked = false
  const transport = async (action) => {
    actions.push(action)
    if (action.op === 'recoverSession') {
      const receipts = locked
        ? [makeReceipt({
            receiptId: 'cr-wf-lock',
            repository: 'demo/repo',
            environment: 'github-actions',
            workflowOrTarget: 'ci.yml',
            status: 'submission_outcome_unknown',
            resubmitBlocked: true,
            nativeTaskId: null,
          })]
        : []
      return {
        evidenceSource: 'local_receipt_store',
        liveRemote: false,
        notice: 'ready',
        payload: { recoveredCount: 0, blockedReceipts: receipts, receipts },
      }
    }
    throw new Error('unexpected op: ' + action.op)
  }

  // Case 1: unlocked, requires explicit authorization checkbox before enabling submit.
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(CloudPanel, { project: 1, launch: () => {}, reference: () => {}, transport }),
    )
  })
  await flush()
  let root = renderer.root
  await act(async () => {
    root.findByProps({ 'aria-label': 'GitHub 仓库' }).props.onChange({ target: { value: 'demo/repo' } })
    root.findByProps({ 'aria-label': '工作流文件' }).props.onChange({ target: { value: 'ci.yml' } })
  })
  assert.equal(buttonByText(root, '提交工作流…').props.disabled, true)
  await act(async () => { renderer.unmount() })

  // Case 2: receipt outcome is unknown -> button MUST stay disabled even after checking auth box,
  // and transport never receives submitWorkflow.
  locked = true
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(CloudPanel, { project: 1, launch: () => {}, reference: () => {}, transport }),
    )
  })
  await flush()
  root = renderer.root
  const checkboxes = root.findAll((n) => n.type === 'input' && n.props.type === 'checkbox')
  await act(async () => {
    root.findByProps({ 'aria-label': 'GitHub 仓库' }).props.onChange({ target: { value: 'demo/repo' } })
    root.findByProps({ 'aria-label': '工作流文件' }).props.onChange({ target: { value: 'ci.yml' } })
    checkboxes[checkboxes.length - 1].props.onChange({ target: { checked: true } })
  })
  assert.equal(buttonByText(root, '提交工作流…').props.disabled, true)
  assert.ok(textOf(renderer.toJSON()).includes('已锁定工作流提交'))
  assert.equal(actions.some((a) => a.op === 'submitWorkflow'), false)
  await act(async () => { renderer.unmount() })
})
