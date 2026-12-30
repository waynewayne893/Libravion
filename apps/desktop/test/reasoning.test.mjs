import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { effortPlaceholder, selectEffortOnModelChange, validateSelection } from '../src/models.ts'

const catalog = [
  {
    id: 'm1',
    model: 'model-a',
    displayName: 'Model A',
    reasoningCapability: 'supported',
    supportedReasoningEfforts: [
      { value: 'low', description: 'Fast' },
      { value: 'high', description: 'Deep' },
    ],
    defaultReasoningEffort: 'low',
  },
  {
    id: 'm2',
    model: 'model-b',
    displayName: 'Model B',
    reasoningCapability: 'supported',
    supportedReasoningEfforts: [
      { value: 'medium', description: 'Balanced' },
      { value: 'xhigh', description: 'Maximum' },
    ],
    defaultReasoningEffort: 'xhigh',
  },
  {
    id: 'm3',
    model: 'model-plain',
    displayName: 'Model Plain',
    reasoningCapability: 'unsupported',
    supportedReasoningEfforts: [],
    defaultReasoningEffort: null,
  },
  {
    id: 'm4',
    model: 'model-unknown',
    displayName: 'Model Unknown',
    reasoningCapability: 'unknown',
    supportedReasoningEfforts: [],
    defaultReasoningEffort: null,
  },
]

test('model switch updates effort to target default and drops incompatible tiers', () => {
  assert.equal(selectEffortOnModelChange(catalog, 'model-a'), 'low')
  assert.equal(selectEffortOnModelChange(catalog, 'model-b'), 'xhigh')
  assert.equal(selectEffortOnModelChange(catalog, 'model-plain'), '')
  assert.equal(selectEffortOnModelChange(catalog, 'model-unknown'), '')
  assert.equal(selectEffortOnModelChange(catalog, 'missing'), '')
})

test('validateSelection enforces strict capability checks without silent downgrade', () => {
  assert.deepEqual(validateSelection(catalog, 'model-a', 'high'), { ok: true, effort: 'high' })
  assert.equal(validateSelection(catalog, 'model-a', 'xhigh').ok, false)
  assert.equal(validateSelection(catalog, 'model-a', null).ok, false)
  assert.equal(validateSelection(catalog, 'model-b', 'low').ok, false)
  assert.deepEqual(validateSelection(catalog, 'model-plain', null), { ok: true, effort: null })
  assert.equal(validateSelection(catalog, 'model-plain', 'low').ok, false)
  assert.deepEqual(validateSelection(catalog, 'model-unknown', null), { ok: true, effort: null })
  assert.equal(validateSelection(catalog, 'model-unknown', 'low').ok, false)
  assert.equal(validateSelection(catalog, 'not-discovered', 'low').ok, false)
})

test('effortPlaceholder distinguishes not-connected, unsupported, unknown, and supported', () => {
  assert.equal(effortPlaceholder(undefined), '未连接 Codex')
  assert.equal(effortPlaceholder(catalog[2]), '不支持调整')
  assert.equal(effortPlaceholder(catalog[3]), '能力未知（不传参）')
  assert.equal(effortPlaceholder(catalog[0]), '请选择思考强度')
})

test('Alpha.2 wires the reasoning effort selector, catalogEpoch, and access block guard', () => {
  const src = readFileSync(new URL('../src/Desktop.tsx', import.meta.url), 'utf8')
  const picker = readFileSync(new URL('../src/AgentPicker.tsx', import.meta.url), 'utf8')
  // The thinking control is rendered by the capability driven picker. It only
  // exists when the selected model declares the capability.
  assert.match(picker, /aria-label="思考强度"/)
  assert.match(picker, /supportsThinkingEffort/)
  assert.match(src, /selectEffortOnModelChange/)
  assert.match(src, /validateSelection/)
  assert.match(src, /catalogEpoch/)
  assert.match(src, /adapter\?\.blocked/)
})
