// Combined Stage 01 integration & F-03 / F-04 tests for `Tier1aHostSurface` + `tier1aHostClient`.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'

after(closeComponentServer)

const {
  computeTier1aDisclosureContentSha256,
  parseTier1aHostSnapshot,
} = await loadDesktopModule('/src/tier1aHostClient.ts')
const { Tier1aHostSurface } = await loadDesktopModule('/src/Tier1aHostSurface.tsx')

const EXPECTED_RUST_CANONICAL_SHA256 =
  '35571fa73ff9b2ffae7c2481e5e0f87ec6f6fd288607d46e97e98854af833724'

const FORBIDDEN_CLAIMS = [
  ['完', '全隔离'],
  ['完', '全遏制'],
  ['已', '遏制'],
  ['完成', '遏制'],
  ['进', '程树', '已', '确认'],
  ['tree', 'Confirmed'],
  ['tree', '_confirmed'],
  ['fully', 'isolated'],
  ['fully', 'contained'],
  ['process tree', 'confirmed'],
].map(parts => parts.join(''))

function assertNoForbiddenClaim(text, label) {
  for (const claim of FORBIDDEN_CLAIMS) {
    assert.ok(!text.includes(claim), `${label} contains forbidden claim ${JSON.stringify(claim)}`)
  }
}

function snapshot(overrides = {}) {
  return {
    admissionStatus: 'disabled_pending_auth_b4',
    liveLaunchAllowed: false,
    disclosureVersion: 'tier1a-non-containment-v1',
    disclosureAccepted: false,
    boundProjectId: 7,
    boundVolumeUuid: 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE',
    boundInode: 123456,
    latestLease: null,
    latestVerdict: null,
    rebootRecoveryRequired: false,
    knownResidualBlocked: false,
    ...overrides,
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// The button dispatches a void callback. React act() alone cannot wait for
// Web Crypto to finish and the host to receive the disclosure.
async function submitDisclosure(button, submitted) {
  assert.ok(button)
  assert.equal(button.props.disabled, false)
  await act(async () => {
    button.props.onClick()
    const timer = setTimeout(() => submitted.reject(new Error('Disclosure never reached the host')), 5000)
    try {
      await submitted.promise
    } finally {
      clearTimeout(timer)
    }
  })
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

test('F-03: computeTier1aDisclosureContentSha256 matches Rust canonical disclosure digest', async () => {
  const digest = await computeTier1aDisclosureContentSha256()
  assert.equal(digest, EXPECTED_RUST_CANONICAL_SHA256)
})

test('parseTier1aHostSnapshot validates exact 11 fields and rejects drift', () => {
  const valid = parseTier1aHostSnapshot(snapshot())
  assert.equal(valid.admissionStatus, 'disabled_pending_auth_b4')
  assert.equal(valid.liveLaunchAllowed, false)
  assert.equal(valid.boundProjectId, 7)

  const missing = snapshot()
  delete missing.boundInode
  assert.throws(() => parseTier1aHostSnapshot(missing))
  assert.throws(() => parseTier1aHostSnapshot({ ...snapshot(), liveLaunchAllowed: 'false' }))
})

test('F-03: Tier1aHostSurface submits real contentSha256 without pin/summary digests and clarifies offline boundary', async () => {
  const submitted = deferred()
  let receivedPayload = null
  let receivedProjectId = null
  const port = {
    status: async () => snapshot(),
    recordDisclosure: async (acceptance, projectId) => {
      receivedPayload = acceptance
      receivedProjectId = projectId
      submitted.resolve()
      return snapshot({ disclosureAccepted: true })
    },
    recoverReboot: async () => ({ recoveredCount: 0, snapshot: snapshot() }),
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(Tier1aHostSurface, {
        projectId: 7,
        port,
        initialSnapshot: snapshot(),
        defaultModalOpen: true,
      }),
    )
  })

  const renderedText = textOf(renderer.toJSON())
  assertNoForbiddenClaim(renderedText, 'initial Tier1aHostSurface')
  assert.ok(renderedText.includes('离线确认不替代正式授权'))
  assert.ok(renderedText.includes('AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'))
  assert.ok(renderedText.includes('123456'))

  const checkbox = renderer.root.findByProps({ type: 'checkbox' })
  await act(async () => {
    checkbox.props.onChange({ target: { checked: true } })
  })

  const acceptBtn = renderer.root.findAllByType('button').find(b => textOf(b.children).includes('接受披露'))
  await submitDisclosure(acceptBtn, submitted)

  assert.equal(receivedProjectId, 7)
  assert.deepEqual(
    Object.keys(receivedPayload).sort(),
    ['acceptedAt', 'acceptedBy', 'contentSha256', 'disclosureVersion'],
  )
  assert.equal(receivedPayload.disclosureVersion, 'tier1a-non-containment-v1')
  assert.equal(receivedPayload.contentSha256, EXPECTED_RUST_CANONICAL_SHA256)
  assert.equal('pinSha256' in receivedPayload, false)
  assert.equal('summarySha256' in receivedPayload, false)

  const afterText = textOf(renderer.toJSON())
  assertNoForbiddenClaim(afterText, 'accepted Tier1aHostSurface')
  assert.ok(afterText.includes('不替代正式 AUTH-B4 授权'))
})

test('F-04: delayed refresh from old project never overwrites new project state', async () => {
  const p1 = deferred()
  const p2 = deferred()
  const port = {
    status: projectId => (projectId === 1 ? p1.promise : p2.promise),
    recordDisclosure: async () => snapshot(),
    recoverReboot: async () => ({ recoveredCount: 0, snapshot: snapshot() }),
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(Tier1aHostSurface, { projectId: 1, port }),
    )
  })
  await act(async () => {
    renderer.update(React.createElement(Tier1aHostSurface, { projectId: 2, port }))
  })
  await act(async () => {
    p2.resolve(snapshot({ boundProjectId: 2, boundVolumeUuid: 'VOL-TWO', boundInode: 222 }))
  })
  await flush()
  assert.ok(textOf(renderer.toJSON()).includes('VOL-TWO'))

  // Stale response for project 1 arrives AFTER project 2 already settled.
  await act(async () => {
    p1.resolve(snapshot({ boundProjectId: 1, boundVolumeUuid: 'VOL-ONE-STALE', boundInode: 111 }))
  })
  await flush()
  const text = textOf(renderer.toJSON())
  assert.ok(text.includes('VOL-TWO'))
  assert.equal(text.includes('VOL-ONE-STALE'), false)
})

test('F-04: delayed accept and recover responses (success & error) from old project are discarded', async () => {
  const submitted = deferred()
  const acceptP1 = deferred()
  const recoverP1 = deferred()
  const port = {
    status: async () => snapshot({ boundProjectId: 2, boundVolumeUuid: 'VOL-TWO', boundInode: 222 }),
    recordDisclosure: async (_acceptance, projectId) => {
      submitted.resolve(projectId)
      return acceptP1.promise
    },
    recoverReboot: async () => recoverP1.promise,
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(Tier1aHostSurface, {
        projectId: 1,
        port,
        initialSnapshot: snapshot({
          boundProjectId: 1,
          boundVolumeUuid: 'VOL-ONE',
          boundInode: 111,
          rebootRecoveryRequired: true,
          latestLease: 'QUARANTINED',
        }),
        defaultModalOpen: true,
      }),
    )
  })

  // Start accept on project 1, then immediately switch to project 2.
  const checkbox = renderer.root.findByProps({ type: 'checkbox' })
  await act(async () => {
    checkbox.props.onChange({ target: { checked: true } })
  })
  const acceptBtn = renderer.root.findAllByType('button').find(b => textOf(b.children).includes('接受披露'))
  await submitDisclosure(acceptBtn, submitted)
  assert.equal(await submitted.promise, 1)

  await act(async () => {
    renderer.update(
      React.createElement(Tier1aHostSurface, {
        projectId: 2,
        port,
        initialSnapshot: snapshot({
          boundProjectId: 2,
          boundVolumeUuid: 'VOL-TWO',
          boundInode: 222,
          disclosureAccepted: false,
          rebootRecoveryRequired: true,
          latestLease: 'QUARANTINED',
        }),
      }),
    )
  })

  // Resolve stale accept for project 1 -> must NOT affect project 2.
  await act(async () => {
    acceptP1.resolve(snapshot({ boundProjectId: 1, boundVolumeUuid: 'VOL-ONE-STALE', disclosureAccepted: true }))
  })
  await flush()
  assert.ok(textOf(renderer.toJSON()).includes('VOL-TWO'))
  assert.equal(textOf(renderer.toJSON()).includes('VOL-ONE-STALE'), false)
  assert.equal(textOf(renderer.toJSON()).includes('已记录本地离线 UI 披露确认'), false)

  // Start recover on project 2, switch to project 3, reject stale recover error.
  const recoverBtn = renderer.root.findAllByType('button').find(b => textOf(b.children).includes('核验系统重启并恢复'))
  assert.ok(recoverBtn)
  await act(async () => {
    void recoverBtn.props.onClick()
  })
  await act(async () => {
    renderer.update(
      React.createElement(Tier1aHostSurface, {
        projectId: 3,
        port,
        initialSnapshot: snapshot({ boundProjectId: 3, boundVolumeUuid: 'VOL-THREE', boundInode: 333 }),
      }),
    )
  })
  await act(async () => {
    recoverP1.reject(new Error('STALE_RECOVERY_ERROR'))
  })
  await flush()
  const finalText = textOf(renderer.toJSON())
  assert.ok(finalText.includes('VOL-THREE'))
  assert.equal(finalText.includes('STALE_RECOVERY_ERROR'), false)
})

test('F-04: rapid P1 -> P2 -> P1 switch keeps only latest epoch response and rejects mismatched boundProjectId', async () => {
  const firstP1 = deferred()
  const p2 = deferred()
  const secondP1 = deferred()
  let p1Calls = 0
  const port = {
    status: projectId => {
      if (projectId === 1) {
        p1Calls += 1
        return p1Calls === 1 ? firstP1.promise : secondP1.promise
      }
      return p2.promise
    },
    recordDisclosure: async () => snapshot(),
    recoverReboot: async () => ({ recoveredCount: 0, snapshot: snapshot() }),
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(React.createElement(Tier1aHostSurface, { projectId: 1, port }))
  })
  await act(async () => {
    renderer.update(React.createElement(Tier1aHostSurface, { projectId: 2, port }))
  })
  await act(async () => {
    renderer.update(React.createElement(Tier1aHostSurface, { projectId: 1, port }))
  })

  await act(async () => {
    secondP1.resolve(snapshot({ boundProjectId: 1, boundVolumeUuid: 'VOL-P1-FRESH', boundInode: 999 }))
  })
  await flush()
  assert.ok(textOf(renderer.toJSON()).includes('VOL-P1-FRESH'))

  // Both older requests resolve late and MUST be ignored.
  await act(async () => {
    p2.resolve(snapshot({ boundProjectId: 2, boundVolumeUuid: 'VOL-P2-OLD', boundInode: 222 }))
    firstP1.resolve(snapshot({ boundProjectId: 1, boundVolumeUuid: 'VOL-P1-STALE', boundInode: 111 }))
  })
  await flush()
  const text = textOf(renderer.toJSON())
  assert.ok(text.includes('VOL-P1-FRESH'))
  assert.equal(text.includes('VOL-P2-OLD'), false)
  assert.equal(text.includes('VOL-P1-STALE'), false)

  // Mismatched boundProjectId on refresh must fail closed.
  const mismatchPort = {
    status: async () => snapshot({ boundProjectId: 999, boundVolumeUuid: 'VOL-WRONG' }),
    recordDisclosure: async () => snapshot(),
    recoverReboot: async () => ({ recoveredCount: 0, snapshot: snapshot() }),
  }
  await act(async () => {
    renderer.update(React.createElement(Tier1aHostSurface, { projectId: 1, port: mismatchPort }))
  })
  await flush()
  const mismatchText = textOf(renderer.toJSON())
  assert.equal(mismatchText.includes('VOL-WRONG'), false)
  assert.ok(mismatchText.includes('项目身份不匹配'))
})
