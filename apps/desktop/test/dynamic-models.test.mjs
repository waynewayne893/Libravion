import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultThinkingFor,
  isModelSelectionValid,
  reconcileCapabilitySelection,
} from '../src/agentCapability.ts'

function manifest(models) {
  return {
    agentId: 'codex',
    displayName: 'Codex',
    badgeCode: 'CX',
    availability: 'ready',
    executionScope: 'local',
    models,
    capabilities: {
      plainTextChat: true,
      attachments: false,
      workspaceWriteAdmitted: false,
      cloudRelayAdmitted: false,
      autoDispatchAdmitted: false,
      quotaReporting: 'unknown',
    },
  }
}

const model = (id, efforts, extra = {}) => ({
  id,
  label: id,
  supportsThinkingEffort: efforts.length > 0,
  thinkingLevels: [],
  effortOptions: efforts.map(value => ({ value, label: value, level: null })),
  ...extra,
})

test('dynamic model catalogs keep a selection valid without hardcoded provider names', () => {
  const initial = manifest([model('host-model-a', ['low', 'high'], { defaultThinkingValue: 'high' })])
  assert.deepEqual(reconcileCapabilitySelection(initial, 'host-model-a', 'high'), {
    modelId: 'host-model-a',
    thinking: 'high',
  })

  // A refreshed catalog removes the chosen model: follow the backend's first model.
  const replaced = manifest([model('host-model-b', ['balanced', 'ultra-custom'], { defaultThinkingValue: 'balanced' })])
  assert.deepEqual(reconcileCapabilitySelection(replaced, 'host-model-a', 'high'), {
    modelId: 'host-model-b',
    thinking: 'balanced',
  })
})

test('unknown backend effort values are preserved by exact value and rebound when removed', () => {
  const first = manifest([model('host-model', ['custom-effort', 'deep'])])
  assert.equal(reconcileCapabilitySelection(first, 'host-model', 'custom-effort').thinking, 'custom-effort')
  const refreshed = manifest([model('host-model', ['deep', 'other'])])
  assert.equal(reconcileCapabilitySelection(refreshed, 'host-model', 'custom-effort').thinking, 'deep')
})

test('the same model can lose thinking support or all models can disappear', () => {
  const withEffort = manifest([model('host-model', ['low'])])
  const withoutEffort = manifest([model('host-model', [])])
  assert.equal(isModelSelectionValid(withEffort, 'host-model', 'low'), true)
  assert.equal(isModelSelectionValid(withEffort, 'host-model', 'gone'), false)
  assert.equal(reconcileCapabilitySelection(withoutEffort, 'host-model', 'low').thinking, '')
  assert.equal(isModelSelectionValid(withoutEffort, 'host-model', ''), true)
  assert.deepEqual(reconcileCapabilitySelection(manifest([]), 'host-model', 'low'), { modelId: '', thinking: '' })
})

test('backend default effort and first option remain the fallback contract', () => {
  const m = model('dynamic', ['alpha', 'beta'], { defaultThinkingValue: 'beta' })
  assert.equal(defaultThinkingFor(m), 'beta')
  assert.equal(defaultThinkingFor({ ...m, defaultThinkingValue: undefined }), 'alpha')
  assert.equal(isModelSelectionValid(manifest([m]), 'missing', 'beta'), false)
})
