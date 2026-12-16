import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  allowedGoalTransitions,
  describeContinuityBlocker,
  executeContinuityMutation,
  legacyCheckpointNote,
  ownershipSeparationNote,
  parseContinuityInspect,
  parseContinuityList,
  parseContinuityLookup,
  parseContinuityWrite,
  taskIssueIdentity,
  validateGoalInput,
  validateTaskInput,
} from '../src/continuityModel.ts'

const SAMPLE_BASELINE = {
  repository: 'waynewayne893/Libravion',
  branch: 'codex/m5-resource-scheduler',
  worktree: 'm5-product-integration',
  sha: '5ecf1a7b465d29c09f68ad538b89b827580c4449',
}

test('continuity parsers enforce schema=1 and preserve unknown states honestly', () => {
  assert.throws(() => parseContinuityList({ schema: 2, goals: [] }), /schema=1/)
  assert.throws(() => parseContinuityWrite({ schema: 99, id: 1 }), /schema/)
  assert.throws(() => parseContinuityInspect({ schema: 2 }), /schema=1/)
  assert.throws(() => parseContinuityLookup({ schema: 1 }), /status/)

  const parsedList = parseContinuityList({
    schema: 1,
    goals: [
      {
        id: 1,
        project: 2,
        state: 'future_custom_state',
        version: 3,
        revision: 2,
        created: 1700000000,
        updated: 1700000100,
        history: [
          {
            revision: 1,
            at: 1700000000,
            goal: {
              objective: 'Obj 1',
              scope: 'Scope 1',
              constraints: 'Offline',
              criteria: ['C1'],
            },
          },
          {
            revision: 2,
            at: 1700000100,
            goal: {
              objective: 'Obj 2',
              scope: 'Scope 2',
              constraints: 'Offline',
              criteria: ['C1', 'C2'],
            },
          },
        ],
        tasks: [
          {
            id: 10,
            logical: 'task-a',
            revision: 1,
            epoch: 1,
            baseline: SAMPLE_BASELINE,
          },
        ],
      },
    ],
  })

  assert.equal(parsedList.length, 1)
  assert.equal(parsedList[0].state, 'future_custom_state')
  assert.equal(parsedList[0].tasks[0].revision, 1)
  assert.equal(parsedList[0].revision, 2)
})

test('executeContinuityMutation refreshes SQLite without retrying when channel event or receipt is lost', async () => {
  let sends = 0
  let refreshes = 0

  const okRes = await executeContinuityMutation({
    send: async onEvent => {
      sends += 1
      onEvent({ schema: 1, kind: 'continuity.changed', id: 42 })
      return { schema: 1, id: 42 }
    },
    refresh: async () => {
      refreshes += 1
    },
  })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.id, 42)
  assert.equal(sends, 1)
  assert.equal(refreshes, 0)

  // Missing channel event -> ambiguous receipt -> refresh once, never retry send.
  sends = 0
  refreshes = 0
  const lostChannel = await executeContinuityMutation({
    send: async () => {
      sends += 1
      return { schema: 1, id: 43 }
    },
    refresh: async () => {
      refreshes += 1
    },
  })
  assert.equal(lostChannel.ok, false)
  assert.equal(lostChannel.ambiguousReceipt, true)
  assert.equal(sends, 1)
  assert.equal(refreshes, 1)

  // Write error -> refresh once, never retry send.
  sends = 0
  refreshes = 0
  const writeErr = await executeContinuityMutation({
    send: async () => {
      sends += 1
      throw new Error('goal changed')
    },
    refresh: async () => {
      refreshes += 1
    },
  })
  assert.equal(writeErr.ok, false)
  assert.equal(writeErr.ambiguousReceipt, true)
  assert.match(writeErr.error, /goal changed/)
  assert.equal(sends, 1)
  assert.equal(refreshes, 1)
})

test('validators align with M4 Rust constraints (lowercase SHA, logical key, transitions)', () => {
  assert.deepEqual(
    validateGoalInput({
      objective: 'Build M4 UI',
      scope: 'apps/desktop',
      constraints: 'Offline only',
      criteria: ['C1'],
    }),
    [],
  )
  assert.ok(
    validateGoalInput({
      objective: '',
      scope: 's',
      constraints: 'c',
      criteria: [],
    }).length >= 2,
  )

  const baseSpec = {
    scope: 'UI',
    criteria: ['C1'],
    baseline: SAMPLE_BASELINE,
    sources: [],
    decisions: [],
    risks: [],
    tests: ['unit'],
    deliverables: ['binary'],
    risk_review: false,
    human: true,
    capability: 'ui',
    complexity: 2,
  }
  assert.deepEqual(validateTaskInput('m4-ui.v1', baseSpec), [])
  // Uppercase SHA must be rejected to match continuity::mod::hex()
  assert.ok(
    validateTaskInput('m4-ui', {
      ...baseSpec,
      baseline: { ...SAMPLE_BASELINE, sha: SAMPLE_BASELINE.sha.toUpperCase() },
    }).some(msg => msg.includes('40 位小写')),
  )
  assert.ok(validateTaskInput('Bad_Upper', baseSpec).some(msg => msg.includes('logical')))

  assert.deepEqual(allowedGoalTransitions('active'), ['paused', 'completed', 'cancelled'])
  assert.deepEqual(allowedGoalTransitions('paused'), ['active', 'cancelled'])
  assert.deepEqual(allowedGoalTransitions('completed'), ['archived'])
  assert.deepEqual(allowedGoalTransitions('archived'), [])
})

test('distinguishes local draft identity, fixed revision retention, and M3 LocalStop vs M4 ownership', () => {
  assert.equal(taskIssueIdentity(undefined).kind, 'uninspected')
  assert.equal(taskIssueIdentity([]).kind, 'local-draft')
  assert.match(taskIssueIdentity([]).label, /本地草稿/)
  assert.equal(taskIssueIdentity(['waynewayne893/Libravion#16']).kind, 'bound')

  const inspected = parseContinuityInspect({
    schema: 1,
    task: 10,
    fixed: {
      schema: 1,
      project: 1,
      logical: 'm4-task-1',
      goal: 1,
      revision: 1,
      contract: { objective: 'Old rev', scope: 'S', constraints: 'C', criteria: ['C1'] },
      spec: {
        scope: 'S',
        criteria: ['C1'],
        baseline: SAMPLE_BASELINE,
        sources: [],
        decisions: [],
        risks: [],
        tests: ['unit'],
        deliverables: ['binary'],
        risk_review: true,
        human: true,
        capability: 'ui',
        complexity: 3,
      },
      dependencies: [],
    },
    current_goal: {
      revision: 2,
      state: 'active',
      contract: { objective: 'New rev', scope: 'S', constraints: 'C', criteria: ['C1', 'C2'] },
    },
    epoch: 1,
    head: {
      schema: 1,
      dispatch: 'disp-1',
      task: 10,
      stage: 'ui',
      attempt: 1,
      instance: 'inst-1',
      epoch: 1,
      seq: 3,
      execution: 'SUCCEEDED',
      ownership: 'RELEASE_PENDING',
      stop: 'STOP_CONFIRMED',
      pause: null,
      proof: 'ev-reconcile-1',
      decision: null,
      conflict: 0,
      checkpoint: 1,
      fingerprint: 'ab'.repeat(32),
      agent: 'agy',
      runtime: 'agy-rt',
      status: { execution: 'succeeded', review: 'pending', acceptance: 'pending' },
    },
    issues: [],
    history: ['disp-1'],
    checkpoint: {
      schema: 2,
      digest: 'cd'.repeat(32),
      revision: 1,
      execution: 'SUCCEEDED',
      proof_digest: 'ef'.repeat(32),
      work: {
        output: 'ef'.repeat(20),
        done: ['C1'],
        remaining: [],
        blockers: [],
        files: ['apps/desktop/src/Desktop.tsx'],
        patch: null,
        evidence: 'offline-verified',
        artifacts: { binary: '12'.repeat(32) },
        tests: { unit: '34'.repeat(32) },
        recipient: 'human',
        access: 'offline',
      },
    },
    blocks: ['goal_changed_or_inactive', 'owner_held'],
    requires_new_permit: true,
    complete: false,
  })

  assert.equal(inspected.fixed.revision, 1)
  assert.equal(inspected.current_goal.revision, 2)
  assert.equal(inspected.issues.length, 0)
  assert.equal(inspected.head?.ownership, 'RELEASE_PENDING')
  assert.equal(inspected.head?.status.review, 'pending')
  assert.match(ownershipSeparationNote(inspected.head), /不能直接视为 M4 所有权已释放/)
  assert.match(describeContinuityBlocker('owner_held'), /RELEASED/)
  assert.equal(inspected.checkpoint?.schema, 2)
  assert.equal(inspected.checkpoint?.proof_digest, 'ef'.repeat(32))
  assert.equal(legacyCheckpointNote(inspected.checkpoint), null)
  const legacy = { ...inspected.checkpoint, schema: 1, proof_digest: null }
  assert.match(legacyCheckpointNote(legacy) ?? '', /旧 v1 检查点仅可读取/)
  assert.match(legacyCheckpointNote(legacy) ?? '', /proof_digest/)
  assert.match(legacyCheckpointNote({ ...inspected.checkpoint, schema: null }) ?? '', /无法判断/)
  assert.match(legacyCheckpointNote({ ...inspected.checkpoint, proof_digest: null }) ?? '', /缺少/)
})

test('ContinuityPanel.tsx exposes only authorized continuity IPCs and shows local-draft/ownership guards', () => {
  const panel = readFileSync(new URL('../src/ContinuityPanel.tsx', import.meta.url), 'utf8')
  assert.match(panel, /本地草稿（未绑定远端 Issue）/)
  assert.match(panel, /空 blocks 不授权执行/)
  assert.match(panel, /ownershipSeparationNote/)
  assert.match(panel, /legacyCheckpointNote/)
  assert.doesNotMatch(panel, /bind_issue|ledger::release|ledger::claim|checkpoint::save|强行释放/)
})
