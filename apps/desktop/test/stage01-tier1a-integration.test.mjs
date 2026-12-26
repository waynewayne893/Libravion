// Combined Stage 01 integration tests for `Tier1aHostSurface` + `tier1aHostClient`.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'

after(closeComponentServer)

const { parseTier1aHostSnapshot } = await loadDesktopModule('/src/tier1aHostClient.ts')
const { Tier1aHostSurface } = await loadDesktopModule('/src/Tier1aHostSurface.tsx')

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

test('Tier1aHostSurface maps modal acceptance without pin/summary digests and refreshes snapshot', async () => {
  let receivedPayload = null
  let receivedProjectId = null
  const port = {
    status: async () => snapshot(),
    recordDisclosure: async (acceptance, projectId) => {
      receivedPayload = acceptance
      receivedProjectId = projectId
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
  assert.ok(renderedText.includes('AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'))
  assert.ok(renderedText.includes('123456'))

  const checkbox = renderer.root.findByProps({ type: 'checkbox' })
  await act(async () => {
    checkbox.props.onChange({ target: { checked: true } })
  })

  const acceptBtn = renderer.root.findAllByType('button').find(b => textOf(b.children).includes('接受披露'))
  assert.ok(acceptBtn)
  assert.equal(acceptBtn.props.disabled, false)

  await act(async () => {
    await acceptBtn.props.onClick()
  })

  assert.equal(receivedProjectId, 7)
  assert.deepEqual(Object.keys(receivedPayload).sort(), ['acceptedAt', 'acceptedBy', 'disclosureVersion'])
  assert.equal(receivedPayload.disclosureVersion, 'tier1a-non-containment-v1')
  assert.equal('pinSha256' in receivedPayload, false)
  assert.equal('summarySha256' in receivedPayload, false)

  const afterText = textOf(renderer.toJSON())
  assertNoForbiddenClaim(afterText, 'accepted Tier1aHostSurface')
  assert.ok(afterText.includes('已记录本次非隔离披露接受状态'))
  assert.equal(renderer.root.findAllByType('button').some(b => textOf(b.children).includes('查看并接受')), false)
})

test('Tier1aHostSurface triggers reboot recovery for HOST_LOST quarantined snapshots', async () => {
  let recoverCalls = 0
  const quarantined = snapshot({
    disclosureAccepted: true,
    latestLease: 'QUARANTINED',
    latestVerdict: 'EXIT_UNCERTAIN',
    rebootRecoveryRequired: true,
  })
  const port = {
    status: async () => quarantined,
    recordDisclosure: async () => quarantined,
    recoverReboot: async () => {
      recoverCalls += 1
      return {
        recoveredCount: 1,
        snapshot: snapshot({
          disclosureAccepted: true,
          latestLease: 'RECOVERED_BY_VERIFIED_REBOOT',
          latestVerdict: 'EXIT_UNCERTAIN',
          rebootRecoveryRequired: false,
        }),
      }
    },
  }

  let renderer
  await act(async () => {
    renderer = TestRenderer.create(
      React.createElement(Tier1aHostSurface, {
        projectId: 7,
        port,
        initialSnapshot: quarantined,
      }),
    )
  })

  const recoverBtn = renderer.root.findAllByType('button').find(b => textOf(b.children).includes('核验系统重启并恢复'))
  assert.ok(recoverBtn)

  await act(async () => {
    await recoverBtn.props.onClick()
  })

  assert.equal(recoverCalls, 1)
  const afterText = textOf(renderer.toJSON())
  assertNoForbiddenClaim(afterText, 'recovered Tier1aHostSurface')
  assert.ok(afterText.includes('已核验系统重启并恢复 1 条隔离记录'))
  assert.equal(renderer.root.findAllByType('button').some(b => textOf(b.children).includes('核验系统重启并恢复')), false)
})
