import { test } from 'node:test'
import assert from 'node:assert/strict'
import { focusAgent, peekAgentFocus, subscribeAgentFocus } from '../src/agentFocusStore.ts'

test('the agent that was asked about is kept', () => {
  focusAgent('antigravity')
  assert.equal(peekAgentFocus()?.agentId, 'antigravity')
})

test('asking again about the same agent is still a new ask', () => {
  focusAgent('codex')
  const first = peekAgentFocus()?.nonce
  focusAgent('codex')
  assert.notEqual(peekAgentFocus()?.nonce, first)
})

test('an event without an agent changes nothing', () => {
  focusAgent('deepseek-harness')
  const before = peekAgentFocus()
  focusAgent(undefined)
  focusAgent('')
  focusAgent(42)
  assert.equal(peekAgentFocus(), before)
})

test('a listener hears about the agent that was asked about', () => {
  let seen = 0
  const stop = subscribeAgentFocus(() => { seen += 1 })
  focusAgent('minimax-code')
  stop()
  focusAgent('grok-build')
  assert.equal(seen, 1)
})
