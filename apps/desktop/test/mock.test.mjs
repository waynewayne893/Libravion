import test from 'node:test'
import assert from 'node:assert/strict'
import { createMockProvider } from './fixtures/mock.ts'

test('starts a project-free mock session without mutating the old snapshot', () => {
  const provider = createMockProvider()
  const before = provider.read()
  const session = provider.start(before.presets[0], '', '  示例  ')
  assert.equal(provider.dataSource, 'mock')
  assert.equal(session.project, '')
  assert.equal(session.title, '示例')
  assert.equal(provider.read().sessions.length, before.sessions.length + 1)
})

test('concurrent tabs retain independent messages and their original agents', () => {
  const provider = createMockProvider()
  const { presets, projects } = provider.read()
  const first = provider.start(presets[1], projects[0].name, '')
  const second = provider.start(presets[1], '', '')
  const updated = provider.append(first.id, 'hello')
  assert.notEqual(first.id, second.id)
  assert.equal(updated.preset.mode, 'Terminal')
  assert.equal(updated.preset.env, 'Native Cloud')
  assert.deepEqual(updated.messages, ['hello'])
  assert.deepEqual(second.messages, [])
  assert.deepEqual(first.messages, [])
})

test('invalid targets, blank messages and arbitrary adapters fail closed', () => {
  const provider = createMockProvider()
  const initial = provider.read()
  assert.throws(() => provider.start(initial.presets[0], 'not-present', ''))
  assert.throws(() => provider.start({ ...initial.presets[0], name: 'live' }, '', ''))
  assert.throws(() => provider.append(999, 'text'))
  assert.throws(() => provider.append(1, '  '))
  assert.equal(initial, provider.read())
})
