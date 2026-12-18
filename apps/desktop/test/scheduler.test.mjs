import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  deriveSharedPoolRelations,
  deriveUnknownOccupancyReport,
  summarizeUnknownOccupancyObservation,
  describeUnknownOccupancyScope,
  describeEmptyPlannerState,
  describePendingFactor,
  describeSchedulerBlocker,
  formatCostMicros,
  formatUnixSeconds,
  parseAgentsResponse,
  parseEvaluateResponse,
  parsePolicyResponse,
  parsePoolsResponse,
  parseQuotaHistoryResponse,
  parseReservationsResponse,
  parseUsageResponse,
} from '../src/schedulerModel.ts'
import { parseContinuityInspect } from '../src/continuityModel.ts'

test('scheduler parsers enforce schema=1 and handle empty default Planner honestly', () => {
  assert.throws(() => parsePoolsResponse({ schema: 2, data: [] }), /schema/)
  assert.throws(() => parseEvaluateResponse({ schema: 1, data: { schema: 2 } }), /schema=1/)

  const pools = parsePoolsResponse({ schema: 1, data: [] })
  const policy = parsePolicyResponse({ schema: 1, data: null })
  const agents = parseAgentsResponse({ schema: 1, data: [] })
  const decision = parseEvaluateResponse({
    schema: 1,
    data: {
      schema: 1,
      policy_version: null,
      blocked: true,
      blockers: ['policy_missing'],
      recommended: null,
      alternatives: [],
      rejected: [],
      intent: null,
      review: null,
      handover: null,
      automatic_dispatch: false,
    },
  })
  const reservations = parseReservationsResponse({ schema: 1, data: [] })
  const usage = parseUsageResponse({ schema: 1, data: [] })

  assert.equal(pools.length, 0)
  assert.equal(policy, null)
  assert.equal(agents.length, 0)
  assert.equal(decision.blocked, true)
  assert.equal(decision.automatic_dispatch, false)
  assert.equal(reservations.length, 0)
  assert.equal(usage.length, 0)

  const reasons = describeEmptyPlannerState({
    pools,
    policy,
    agents,
    decision,
    taskId: null,
  })
  assert.equal(reasons.length, 4)
  assert.ok(reasons.some(r => r.includes('Resource Pool')))
  assert.ok(reasons.some(r => r.includes('policy=null')))
})

test('parses synthetic M5 scheduler queries, shared pools, rejections, unknown occupancy, and null usage', () => {
  const pools = parsePoolsResponse({
    schema: 1,
    data: [
      {
        id: 'shared',
        revision: 1,
        limits: { capacity: 4, concurrency: 2, state: 'available', windows: ['5h', 'weekly'] },
        reserved: 1,
        free: 3,
        concurrent: 1,
        samples: {
          '5h': [
            1,
            {
              schema: 1,
              window: '5h',
              status: 'Available',
              remaining: 10,
              limit: 20,
              reset: 1700005000,
              observed: 1700000000,
              valid_until: 1700004000,
              source: 'Synthetic',
              grade: 'Observed',
              evidence: 'fixture-5h',
            },
          ],
        },
        remaining: 9,
        valid_until: 1700004000,
        blockers: [],
      },
      {
        id: 'solo',
        revision: 1,
        limits: { capacity: 2, concurrency: 1, state: 'available', windows: ['5h'] },
        reserved: 0,
        free: 2,
        concurrent: 0,
        samples: {},
        remaining: null,
        valid_until: null,
        blockers: ['quota_missing/5h'],
      },
    ],
  })

  const quotaHist = parseQuotaHistoryResponse({
    schema: 1,
    data: [
      {
        id: 1,
        sample: {
          schema: 1,
          window: '5h',
          status: 'Available',
          remaining: 10,
          limit: 20,
          reset: 1700005000,
          observed: 1700000000,
          valid_until: 1700004000,
          source: 'Synthetic',
          grade: 'Observed',
          evidence: 'fixture-5h',
        },
      },
    ],
  })
  assert.equal(quotaHist[0].sample.source, 'Synthetic')

  const agents = parseAgentsResponse({
    schema: 1,
    data: [
      {
        runtime: {
          id: 'rt-b',
          provider_id: 'openai',
          agent_id: 'codex',
          adapter_id: 'codex-app',
          adapter_version: '0.178.0',
          account_id: 'acct-shared-1',
          location: 'local',
          resource_pool: 'shared',
        },
        availability: 'available',
      },
      {
        runtime: {
          id: 'rt-d',
          provider_id: 'deepseek',
          agent_id: 'dsh',
          adapter_id: 'dsh-stub',
          adapter_version: '0.1.0',
          account_id: 'acct-shared-2',
          location: 'local',
          resource_pool: 'shared',
        },
        availability: 'unavailable',
      },
      {
        runtime: {
          id: 'rt-unbound',
          provider_id: 'other',
          agent_id: 'misc',
          adapter_id: 'misc',
          adapter_version: '1.0',
          account_id: 'acct-misc',
          location: 'remote_runtime',
          resource_pool: null,
        },
        availability: 'unknown',
      },
    ],
  })

  const policy = parsePolicyResponse({
    schema: 1,
    data: {
      version: 2,
      policy: {
        agent: null,
        preferred: ['rt-b'],
        forbidden: ['rt-paused'],
        reserve: { shared: 1 },
        min_complexity: { 'rt-a': 4 },
        max_micros: 100000,
        prefer_by_capability: { ui: ['agy'] },
      },
    },
  })
  assert.equal(policy?.version, 2)

  const makeCandidate = (runtime, blockers = [], pending = []) => ({
    runtime,
    agent: runtime === 'rt-d' ? 'dsh' : 'codex',
    provider: 'openai',
    model: 'gpt-6.3-astra',
    account: runtime === 'rt-d' ? 'acct-shared-2' : 'acct-shared-1',
    fault_domain: 'fd-1',
    pool: pools[0],
    evidence: 'fixture-ev',
    valid_until: 1700004000,
    offer_digest: 'ab'.repeat(32),
    factors: {
      preferred: runtime === 'rt-b' ? 0 : null,
      role: null,
      capacity_margin: 1,
      extras: 0,
      verified_deliveries: [],
      headroom: 6,
      micros: null,
      seconds: null,
    },
    blockers,
    pending,
  })

  const decision = parseEvaluateResponse({
    schema: 1,
    data: {
      schema: 1,
      policy_version: 2,
      blocked: false,
      blockers: ['legacy_occupancy_unknown'],
      recommended: makeCandidate('rt-b', [], ['synthetic_only', 'cost_unknown']),
      alternatives: [makeCandidate('rt-c', [], ['delivery_unverified'])],
      rejected: [makeCandidate('rt-d', ['host_not_admitted', 'reserved_for_complex'], [])],
      intent: {
        task: 1,
        stage: 'impl',
        attempt: 1,
        dispatch: 'd-1',
        runtime: 'rt-b',
        pool: 'shared',
        units: 2,
        fingerprint: 'cd'.repeat(32),
      },
      review: {
        deterministic_tests: true,
        human_acceptance: true,
        independent: true,
        scope: 'state_and_concurrency',
        authority: 'R2',
      },
      handover: {
        execution: 'UNKNOWN',
        previous_runtime: 'rt-old',
        blocked_alternatives: ['rt-c'],
        requires: [
          'positive_reconciliation',
          'stop_proof',
          'verified_checkpoint',
          'new_permit',
          'core_ownership_change',
        ],
      },
      automatic_dispatch: false,
    },
  })

  const reservations = parseReservationsResponse({
    schema: 1,
    data: [
      {
        dispatch: 'd-old',
        instance: 'inst-old',
        pool: 'shared',
        units: 1,
        state: 'bound',
        expires: 1700004000,
        reason: null,
        policy: 2,
        created: 1700000000,
        changed: 1700000050,
        plan: makeCandidate('rt-old'),
        execution: 'UNKNOWN',
        ownership: 'HELD',
      },
    ],
  })

  const usage = parseUsageResponse({
    schema: 1,
    data: [
      {
        dispatch: 'd-old',
        task: 1,
        attempt: 1,
        stage: 'impl',
        provider: 'openai',
        agent: 'codex',
        runtime: 'rt-old',
        pool: 'shared',
        usage: {
          started: 1700000010,
          ended: null,
          tokens: null,
          cost_micros: null,
          interventions: 1,
          rework: 0,
          tests: null,
          delivery: null,
          failure: 'interrupted',
          source: 'Manual',
          evidence: 'manual-check',
        },
      },
    ],
  })

  assert.equal(formatCostMicros(usage[0].usage.cost_micros), '未知 (null)')
  assert.equal(formatUnixSeconds(usage[0].usage.ended), '未知 (null)')

  const shared = deriveSharedPoolRelations({ pools, agents, decision, reservations })
  const sharedEntry = shared.relations.find(r => r.poolId === 'shared')
  assert.ok(sharedEntry?.shared)
  assert.ok(sharedEntry?.runtimes.includes('rt-b'))
  assert.ok(sharedEntry?.runtimes.includes('rt-d'))
  assert.equal(shared.unboundRuntimes.length, 1)
  assert.equal(shared.unboundRuntimes[0].runtime.id, 'rt-unbound')

  const dummyInspect = parseContinuityInspect({
    schema: 1,
    task: 1,
    fixed: {
      schema: 1,
      project: 1,
      logical: 't1',
      goal: 1,
      revision: 1,
      contract: { objective: 'o', scope: 's', constraints: 'c', criteria: ['x'] },
      spec: {
        scope: 's',
        criteria: ['x'],
        baseline: { repository: 'r', branch: 'b', worktree: 'w', sha: 'a'.repeat(40) },
        sources: [],
        decisions: [],
        risks: [],
        tests: ['unit'],
        deliverables: ['bin'],
        risk_review: false,
        human: true,
        capability: 'ui',
        complexity: 1,
      },
      dependencies: [],
    },
    current_goal: {
      revision: 1,
      state: 'active',
      contract: { objective: 'o', scope: 's', constraints: 'c', criteria: ['x'] },
    },
    epoch: 1,
    head: {
      schema: 1,
      dispatch: 'd-old',
      task: 1,
      stage: 'impl',
      attempt: 1,
      instance: 'inst-old',
      epoch: 1,
      seq: 2,
      execution: 'UNKNOWN',
      ownership: 'HELD',
      stop: 'STOP_UNKNOWN',
      pause: null,
      proof: null,
      decision: null,
      conflict: 0,
      checkpoint: 0,
      fingerprint: 'ab'.repeat(32),
      agent: 'codex',
      runtime: 'rt-old',
      status: { execution: 'blocked', review: 'pending', acceptance: 'pending' },
    },
    issues: [],
    history: ['d-old'],
    checkpoint: null,
    blocks: ['owner_held', 'reconciliation'],
    requires_new_permit: true,
    complete: false,
  })

  const unknownReport = deriveUnknownOccupancyReport({
    reservations,
    decision,
    inspect: dummyInspect,
  })
  assert.equal(unknownReport.instanceCount, 1)
  assert.equal(unknownReport.instances[0].dispatch, 'd-old')
  assert.deepEqual(unknownReport.instances[0].sources, ['reservation', 'continuity'])
  assert.ok(unknownReport.signals.some(i => i.source === 'reservation'))
  assert.ok(unknownReport.signals.some(i => i.source === 'decision'))
  assert.ok(unknownReport.signals.some(i => i.source === 'handover'))
  assert.ok(unknownReport.signals.some(i => i.source === 'continuity'))
  assert.equal(unknownReport.signalCount, 4)

  const completeObservations = {
    taskId: 1,
    reservations: { scope: { projectId: 1, taskId: 1, poolId: null }, selectionEpoch: 2, requestId: 3, status: 'known', data: reservations, error: null, missing: [] },
    decision: { scope: { projectId: 1, taskId: 1, poolId: null }, selectionEpoch: 2, requestId: 3, status: 'known', data: decision, error: null, missing: [] },
    inspect: { scope: { projectId: 1, taskId: 1, poolId: null }, selectionEpoch: 2, requestId: 4, status: 'known', data: dummyInspect, error: null, missing: [] },
  }
  assert.equal(summarizeUnknownOccupancyObservation(completeObservations).count, 1)
  assert.equal(summarizeUnknownOccupancyObservation(completeObservations).signalCount, 4)
  for (const failed of ['loading', 'error', 'partial', 'unknown', 'not_loaded']) {
    const gated = summarizeUnknownOccupancyObservation({
      ...completeObservations,
      reservations: { ...completeObservations.reservations, status: failed },
    })
    assert.equal(gated.complete, false)
    assert.equal(gated.count, null, 'deterministic zero/count must require all three observations Known')
    assert.equal(gated.signalCount, null)
    assert.equal(gated.scope.count, null)
  }
  const unscoped = summarizeUnknownOccupancyObservation({
    ...completeObservations,
    taskId: null,
    reservations: { ...completeObservations.reservations, data: [] },
    decision: { ...completeObservations.decision, data: null },
    inspect: { ...completeObservations.inspect, data: null },
  })
  assert.equal(unscoped.complete, false)
  assert.equal(unscoped.count, null)
  assert.equal(unscoped.scope.taskScoped, false)

  assert.match(describeSchedulerBlocker('host_not_admitted'), /AdapterHub/)
  assert.match(describePendingFactor('synthetic_only'), /Synthetic/)
})

test('ControlCenterNative.tsx and Desktop.tsx wire read-only scheduler governance and Workspace context', () => {
  const cc = readFileSync(new URL('../src/ControlCenterNative.tsx', import.meta.url), 'utf8')
  const desktop = readFileSync(new URL('../src/Desktop.tsx', import.meta.url), 'utf8')

  for (const section of [
    'Agent 列表',
    'Resource Pool',
    '共享额度池关系',
    '额度窗口',
    '候选推荐与淘汰原因',
    '资源预占',
    'Usage Ledger',
    '当前调度策略',
    'UNKNOWN 占用',
  ]) {
    assert.ok(cc.includes(section), `ControlCenterNative missing section: ${section}`)
  }
  assert.match(cc, /automatic_dispatch=/)
  assert.doesNotMatch(cc, /invoke\([^)]*(?:claim_reserved|cancel_unstarted|observe_quota|ledger::release)/)
  assert.doesNotMatch(cc, /<button[^>]*>[^<]*(?:立即派工|强制释放|修改额度|批准授权)/)

  assert.match(desktop, /ControlCenterNative/)
  assert.match(desktop, /ContinuityPanel/)
  // Alpha.2 states the execution scope and the one-session-one-agent rule in
  // the unified workspace instead of the retired workspace context bar.
  const unified = readFileSync(new URL('../src/UnifiedSessionView.tsx', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../src/Alpha2App.tsx', import.meta.url), 'utf8')
  assert.match(unified, /lockAgent/)
  assert.match(app, /对话模式 · 本地/)
})

test('UI-F06 scopes UNKNOWN occupancy to the selected Task and never invents a global zero', () => {
  const globalUnknown = describeUnknownOccupancyScope(null, 0)
  assert.equal(globalUnknown.taskScoped, false)
  assert.equal(globalUnknown.count, null)
  assert.match(globalUnknown.label, /无权威全局观测/)
  assert.match(globalUnknown.note, /未知/)
  assert.match(globalUnknown.empty, /不能确认全局/)
  const scoped = describeUnknownOccupancyScope(7, 2)
  assert.equal(scoped.taskScoped, true)
  assert.equal(scoped.taskId, 7)
  assert.equal(scoped.count, 2)
  assert.match(scoped.label, /仅 Task #7/)
  assert.match(scoped.label, /非全局/)
  assert.match(scoped.note, /非全局计数/)
  const cc = readFileSync(new URL('../src/ControlCenterNative.tsx', import.meta.url), 'utf8')
  assert.match(cc, /summarizeUnknownOccupancyObservation/)
  assert.match(cc, /observationStatusLabel/)
  assert.match(cc, /data-unknown-scope/)
  assert.match(cc, /unknownSummary.complete/)
  assert.doesNotMatch(cc, /当前无未释放占用/)
})

test('UI-F07 guards refresh, inspect and scheduler responses by generation and selection', () => {
  const desktop = readFileSync(new URL('../src/Desktop.tsx', import.meta.url), 'utf8')
  assert.match(desktop, /createRequestGate/)
  for (const gate of ['continuityGate', 'inspectGate', 'lookupGate', 'schedulerGate']) {
    assert.ok(desktop.includes(gate + '.current'), `missing request gate: ${gate}`)
  }
  assert.ok(desktop.includes('gate.isCurrent(request)'))
  assert.ok(desktop.includes('selectionRef.current.taskId === taskId'))
  assert.ok(desktop.includes('selectionRef.current.poolId === poolId'))
  assert.ok(desktop.includes('selectionRef.current.taskId !== taskId'))
  assert.ok(desktop.includes('schedulerGate.current.invalidate()'))
  assert.ok(desktop.includes('inspectGate.current.invalidate()'))
})
