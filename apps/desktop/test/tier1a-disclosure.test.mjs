// Tier 1A disclosure UI tests (work package `WP-S01-UI-01`).
//
// Covers the contract alignment with the Rust `Tier1aHostSnapshot` DTO, the
// disclosure content, the honest Stop / admission wording and the guard that
// keeps containment claims out of the rendered UI.
//
// The forbidden phrase list is rebuilt here independently of the production
// guard so the test stays a real check instead of a tautology.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule, textOf, React, TestRenderer, act } from './componentHarness.mjs'

after(closeComponentServer)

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
    assert.ok(!text.includes(claim), `${label} contains the forbidden claim ${JSON.stringify(claim)}`)
  }
}

const RUST_CAMEL_CASE_FIELDS = [
  'admissionStatus',
  'liveLaunchAllowed',
  'disclosureVersion',
  'disclosureAccepted',
  'boundProjectId',
  'boundVolumeUuid',
  'boundInode',
  'latestLease',
  'latestVerdict',
  'rebootRecoveryRequired',
  'knownResidualBlocked',
]

const model = await loadDesktopModule('/src/tier1aDisclosureModel.ts')
const { Tier1aDisclosureModal } = await loadDesktopModule('/src/Tier1aDisclosureModal.tsx')
const { Tier1aStatusBanner } = await loadDesktopModule('/src/Tier1aStatusBanner.tsx')

function snapshot(overrides = {}) {
  return {
    admissionStatus: 'disabled_pending_auth_b4',
    liveLaunchAllowed: false,
    disclosureVersion: 'tier1a-non-containment-v1',
    disclosureAccepted: false,
    boundProjectId: null,
    boundVolumeUuid: null,
    boundInode: null,
    latestLease: null,
    latestVerdict: null,
    rebootRecoveryRequired: false,
    knownResidualBlocked: false,
    ...overrides,
  }
}

async function mount(element) {
  let renderer
  await act(async () => {
    renderer = TestRenderer.create(element)
  })
  return renderer
}

// --- contract -----------------------------------------------------------------

test('the host snapshot contract mirrors the Rust serde camelCase field set', () => {
  assert.deepEqual(model.TIER1A_HOST_SNAPSHOT_FIELDS, RUST_CAMEL_CASE_FIELDS)
  assert.equal(model.TIER1A_HOST_SNAPSHOT_FIELDS.length, 11)
})

test('the current disclosure version matches the Rust constant', () => {
  assert.equal(model.TIER1A_DISCLOSURE_VERSION, 'tier1a-non-containment-v1')
})

// --- admission and disclosure bookkeeping -------------------------------------

test('an unknown admission status is reported as unknown instead of being guessed', () => {
  assert.equal(model.tier1aAdmissionStatus(snapshot()), 'disabled_pending_auth_b4')
  assert.equal(model.tier1aAdmissionStatus(snapshot({ admissionStatus: 'ready_for_step3' })), 'ready_for_step3')
  assert.equal(model.tier1aAdmissionStatus(snapshot({ admissionStatus: 'something_else' })), 'unknown')
  assert.equal(model.tier1aAdmissionStatus(null), 'unknown')
})

test('the disclosure is requested again when the version changes or the acceptance is missing', () => {
  assert.equal(model.needsTier1aDisclosure(snapshot()), true)
  assert.equal(model.needsTier1aDisclosure(null), true)
  assert.equal(
    model.needsTier1aDisclosure(snapshot({ disclosureAccepted: true })),
    false,
  )
  assert.equal(
    model.needsTier1aDisclosure(snapshot({ disclosureAccepted: true, disclosureVersion: 'tier1a-v0' })),
    true,
  )
})

test('the acceptance payload records the disclosure version and the accepting identity', () => {
  const acceptance = model.buildTier1aDisclosureAcceptance(snapshot(), ' local-user ', '2026-12-26T00:00:00Z')
  assert.deepEqual(acceptance, {
    disclosureVersion: 'tier1a-non-containment-v1',
    acceptedBy: 'local-user',
    acceptedAt: '2026-12-26T00:00:00Z',
  })
  assert.throws(() => model.buildTier1aDisclosureAcceptance(snapshot(), '   ', '2026-12-26T00:00:00Z'))
})

// --- disclosure content --------------------------------------------------------

test('the disclosure carries every approved safeguard, risk and debt item', () => {
  const safeguardIds = model.TIER1A_MANDATORY_SAFEGUARDS.map(item => item.id)
  const riskIds = model.TIER1A_RESIDUAL_RISKS.map(item => item.id)
  const debtIds = model.TIER1A_DEFERRED_DEBT.map(item => item.id)

  assert.deepEqual(safeguardIds, [
    'SG-01', 'SG-02', 'SG-03', 'SG-04', 'SG-05',
    'SG-06', 'SG-07', 'SG-08', 'SG-09', 'SG-10',
  ])
  assert.deepEqual(riskIds, ['RR-A1', 'RR-A2', 'RR-A3', 'RR-A4', 'RR-A5', 'RR-A6'])
  assert.deepEqual(debtIds, ['TD-01', 'TD-02', 'TD-03', 'TD-04', 'TD-05', 'TD-06'])

  for (const item of [
    ...model.TIER1A_MANDATORY_SAFEGUARDS,
    ...model.TIER1A_RESIDUAL_RISKS,
    ...model.TIER1A_DEFERRED_DEBT,
  ]) {
    assert.ok(item.title.length > 0, `${item.id} has no title`)
    assert.ok(item.detail.length > 0, `${item.id} has no detail`)
    assertNoForbiddenClaim(`${item.title} ${item.detail}`, item.id)
  }
})

test('the non-containment statement stays free of containment claims', () => {
  assertNoForbiddenClaim(model.TIER1A_NON_CONTAINMENT_STATEMENT, 'non-containment statement')
  assert.ok(model.TIER1A_NON_CONTAINMENT_STATEMENT.includes('非遏制'))
})

// --- forbidden claim guard -----------------------------------------------------

test('the forbidden claim guard catches a containment claim', () => {
  const hits = model.findForbiddenTier1aClaims('本次运行已' + '遏制' + '，进程已清理。')
  assert.ok(hits.length > 0, 'the guard must report a containment claim')
})

test('the forbidden claim guard does not fire on the honest copy', () => {
  const honest = [
    model.TIER1A_NON_CONTAINMENT_STATEMENT,
    model.describeTier1aLease('TIER1A_KNOWN_RESIDUAL_DETECTED').detail,
    model.describeTier1aLease('TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN').detail,
    model.buildTier1aStatusView(snapshot()).detail,
  ].join(' ')
  assert.deepEqual(model.findForbiddenTier1aClaims(honest), [])
})

// --- lease wording --------------------------------------------------------------

test('each lease state is described without overstating the outcome', () => {
  const known = model.describeTier1aLease('QUARANTINED')
  assert.equal(known.tone, 'warning')
  assert.ok(known.title.includes('QUARANTINED'))

  const residual = model.describeTier1aLease('TIER1A_KNOWN_RESIDUAL_DETECTED')
  assert.equal(residual.tone, 'danger')

  const unknownResiduals = model.describeTier1aLease('TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN')
  assert.equal(unknownResiduals.tone, 'warning')

  const recovered = model.describeTier1aLease('RECOVERED_BY_VERIFIED_REBOOT')
  assert.equal(recovered.tone, 'success')

  const missing = model.describeTier1aLease(null)
  assert.equal(missing.tone, 'warning')
  assert.ok(missing.title.includes('无法确认'))
})

// --- status banner -------------------------------------------------------------

test('the status banner reports the closed admission and the honest stop verdict', async () => {
  const renderer = await mount(
    React.createElement(Tier1aStatusBanner, {
      snapshot: snapshot({
        latestLease: 'TIER1A_KNOWN_RESIDUAL_DETECTED',
        knownResidualBlocked: true,
        rebootRecoveryRequired: true,
      }),
    }),
  )
  const text = textOf(renderer.root)
  assert.ok(text.includes('实时准入未开放'))
  assert.ok(text.includes('DisabledPendingAuthB4'))
  assert.ok(text.includes('TIER1A_KNOWN_RESIDUAL_DETECTED'))
  assert.ok(text.includes('kern.bootsessionuuid'))
  assert.ok(text.includes('本版本不会启动真实 Provider'))
  assertNoForbiddenClaim(text, 'status banner')
})

test('the status banner refuses to invent a state when the snapshot is missing', async () => {
  const renderer = await mount(React.createElement(Tier1aStatusBanner, { snapshot: null }))
  const text = textOf(renderer.root)
  assert.ok(text.includes('无法确认'))
  assertNoForbiddenClaim(text, 'status banner without snapshot')
})

test('the status banner reports an unrecognised admission status as unknown', async () => {
  const renderer = await mount(
    React.createElement(Tier1aStatusBanner, { snapshot: snapshot({ admissionStatus: 'mystery' }) }),
  )
  const text = textOf(renderer.root)
  assert.ok(text.includes('无法确认'))
  assertNoForbiddenClaim(text, 'status banner with unknown admission')
})

// --- disclosure modal -----------------------------------------------------------

test('the disclosure modal renders every disclosure item and no containment claim', async () => {
  const renderer = await mount(
    React.createElement(Tier1aDisclosureModal, { snapshot: snapshot(), onAccept: () => {} }),
  )
  const text = textOf(renderer.root)
  for (const id of [
    'SG-01', 'SG-02', 'SG-03', 'SG-04', 'SG-05', 'SG-06', 'SG-07', 'SG-08', 'SG-09', 'SG-10',
    'RR-A1', 'RR-A2', 'RR-A3', 'RR-A4', 'RR-A5', 'RR-A6',
    'TD-01', 'TD-02', 'TD-03', 'TD-04', 'TD-05', 'TD-06',
  ]) {
    assert.ok(
      renderer.root.findAll(node => node.props['data-tier1a-item'] === id).length === 1,
      `the modal must render exactly one ${id} entry`,
    )
    assert.ok(text.includes(id), `the modal text must mention ${id}`)
  }
  assert.ok(text.includes('非遏制'))
  assertNoForbiddenClaim(text, 'disclosure modal')
})

test('the disclosure modal is an accessible modal dialog', async () => {
  const renderer = await mount(
    React.createElement(Tier1aDisclosureModal, { snapshot: snapshot(), onAccept: () => {} }),
  )
  const dialog = renderer.root.findAll(node => node.props.role === 'dialog')
  assert.equal(dialog.length, 1)
  assert.equal(dialog[0].props['aria-modal'], 'true')
  assert.ok(dialog[0].props['aria-labelledby'])
})

test('the disclosure modal only accepts after the disclosure was read', async () => {
  const accepted = []
  const renderer = await mount(
    React.createElement(Tier1aDisclosureModal, {
      snapshot: snapshot(),
      onAccept: acceptance => accepted.push(acceptance),
    }),
  )

  const buttons = renderer.root.findAll(node => node.type === 'button')
  const acceptButton = buttons.find(node => textOf(node).includes('接受披露'))
  assert.ok(acceptButton, 'the modal must offer an acceptance button')
  assert.equal(acceptButton.props.disabled, true, 'the acceptance button starts disabled')

  const checkbox = renderer.root.findAll(node => node.type === 'input' && node.props.type === 'checkbox')[0]
  assert.ok(checkbox, 'the modal must offer an acknowledgement checkbox')

  await act(async () => {
    checkbox.props.onChange({ target: { checked: true } })
  })
  assert.equal(acceptButton.props.disabled, false)

  await act(async () => {
    acceptButton.props.onClick()
  })
  assert.equal(accepted.length, 1)
  assert.equal(accepted[0].disclosureVersion, 'tier1a-non-containment-v1')
  assert.equal(accepted[0].acceptedBy, 'local-user')
  assert.ok(accepted[0].acceptedAt.length > 0)
})

test('the disclosure modal does not ask again once the current version was accepted', async () => {
  const accepted = []
  const renderer = await mount(
    React.createElement(Tier1aDisclosureModal, {
      snapshot: snapshot({ disclosureAccepted: true }),
      onAccept: acceptance => accepted.push(acceptance),
    }),
  )
  const text = textOf(renderer.root)
  assert.ok(text.includes('当前披露版本已被接受'))
  const acceptButton = renderer.root
    .findAll(node => node.type === 'button')
    .find(node => textOf(node).includes('接受披露'))
  assert.equal(acceptButton.props.disabled, true)
  assert.equal(accepted.length, 0)
})

test('the disclosure modal blocks the acceptance when the host snapshot is missing', async () => {
  const accepted = []
  const renderer = await mount(
    React.createElement(Tier1aDisclosureModal, { snapshot: null, onAccept: a => accepted.push(a) }),
  )
  const acceptButton = renderer.root
    .findAll(node => node.type === 'button')
    .find(node => textOf(node).includes('接受披露'))
  assert.equal(acceptButton.props.disabled, true)
  await act(async () => {
    acceptButton.props.onClick()
  })
  assert.equal(accepted.length, 0)
})
