import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequestGate } from '../src/requestGate.ts'

test('request gate accepts only the latest generation and explicit invalidation', () => {
  const gate = createRequestGate()
  const first = gate.begin()
  const second = gate.begin()
  assert.equal(first, 1)
  assert.equal(second, 2)
  assert.equal(gate.isCurrent(first), false)
  assert.equal(gate.isCurrent(second), true)
  gate.invalidate()
  assert.equal(gate.isCurrent(second), false)
  const third = gate.begin()
  assert.equal(gate.current(), third)
  assert.equal(gate.isCurrent(third), true)
})

test('a late response from an old generation cannot overwrite a newer selection state', async () => {
  const gate = createRequestGate()
  let releaseOld
  let releaseNew
  const oldResponse = new Promise(resolve => { releaseOld = resolve })
  const newResponse = new Promise(resolve => { releaseNew = resolve })
  let visible = 'initial'
  const oldToken = gate.begin()
  const oldRun = oldResponse.then(value => { if (gate.isCurrent(oldToken)) visible = value })
  // Selection changed before the old request returned: invalidate, then begin new.
  gate.invalidate()
  const newToken = gate.begin()
  const newRun = newResponse.then(value => { if (gate.isCurrent(newToken)) visible = value })
  releaseNew('new-task')
  await newRun
  releaseOld('old-task')
  await oldRun
  assert.equal(visible, 'new-task')
})

test('a selection change invalidates an in-flight request before the next effect refresh', () => {
  const gate = createRequestGate()
  const oldToken = gate.begin()
  gate.invalidate()
  assert.equal(gate.isCurrent(oldToken), false)
})
