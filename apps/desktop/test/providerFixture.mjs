// Adapt the shared provider wire format to the pre-existing transport
// fixtures. This is not imported by src. Assert the actual route and owner
// before a fixture can publish a simulated native event.
import assert from 'node:assert/strict'

export function transportFixture(command, args) {
  if (!['provider_request', 'provider_stream'].includes(command)) return [command, args]
  const { provider, action } = args.request
  const { op, ...data } = action
  const stream = command === 'provider_stream'
  const events = stream ? { onmessage: event => args.events.onmessage({ provider, event }) } : undefined
  const agent = provider === 'deepseek-harness' ? 'dsh' : provider === 'grok-build' ? 'cursor-agent' : provider
  assert.ok(provider === null || ['codex','deepseek-harness','antigravity','minimax-code','grok-build'].includes(provider))
  if (op === 'access') {
    assert.equal(provider, null)
    assert.equal(stream, false)
    return ['provider_access', {}]
  }
  if (['probe','startLogin','cancelLogin','clearFlow','authStatus'].includes(op)) {
    assert.equal(stream, false)
    assert.notEqual(provider, 'grok-build')
    return ['agent_auth_request', { request: op === 'authStatus' ? { op: 'status' } :
      { op, agent: provider } }]
  }
  if (provider === 'codex') {
    assert.equal(stream, op === 'connect')
    switch (op) {
      case 'discover': return ['adapter', {}]
      case 'connect': return ['connect', { events }]
      case 'disconnect': return ['disconnect', data]
      case 'readAccount':
        assert.deepEqual(data.request, { op: 'read' })
        return ['agent_account_request', data]
      case 'send':
        assert.equal(data.turn.kind, 'appServer')
        return ['send_text', data.turn.input]
      case 'cancel':
        assert.equal(data.binding.kind, 'appServer')
        return ['cancel_turn', { binding: data.binding.target }]
      case 'reconcile': {
        const { kind, ...target } = data.target
        assert.equal(kind, 'appServer')
        return ['reconcile', target]
      }
      default: assert.fail('Unexpected Codex operation ' + op)
    }
  }
  assert.equal(stream, true)
  if (op === 'windowsDsh') {
    assert.equal(provider, 'deepseek-harness')
    return ['dsh_live_request', { request: data.request, events }]
  }
  const turn = op === 'send' ? data.turn : op === 'cancel' ? data.binding : op === 'reconcile' ? data.target : null
  if (turn) {
    const { kind, ...payload } = turn
    assert.equal(kind, 'acp')
    return ['native_preview_request', { request: { op, agent, ...payload }, events }]
  }
  return ['native_preview_request', { request: provider ? { agent, ...action } : action, events }]
}
