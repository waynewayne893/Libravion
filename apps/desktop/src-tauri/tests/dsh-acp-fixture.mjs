// Synthetic ACP peer for M5-C stdio transport tests. It never contacts a model
// provider, never starts DSH and emits only newline-delimited JSON-RPC frames.
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
const configOptions = JSON.parse((await import('node:fs')).readFileSync(fileURLToPath(new URL('../src/dsh_native_fixture_config.json', import.meta.url)), 'utf8'))
let current = structuredClone(configOptions)
let sessionId = 'native-fixture-1'
let cwd = process.cwd()
let pendingPrompt = null
const send = value => process.stdout.write(JSON.stringify(value) + '\n')
const rpc = (id, result) => send({ jsonrpc: '2.0', id, result })
function handle(message) {
  const { id, method, params } = message
  if (method === 'initialize') return rpc(id, { protocolVersion: 1, agentInfo: { name: 'deepseek-harness-acp', version: '0.0.1' }, agentCapabilities: { sessionCapabilities: { list: {}, resume: {}, close: {} }, promptCapabilities: { image: true, audio: false, embeddedContext: false } }, authMethods: [] })
  if (method === 'session/new') { cwd = params.cwd; return rpc(id, { sessionId, configOptions: current }) }
  if (method === 'session/resume') { cwd = params.cwd; return rpc(id, { configOptions: current }) }
  if (method === 'session/list') return rpc(id, { sessions: [{ sessionId, cwd, title: 'synthetic fixture', updatedAt: '2026-12-15T00:00:00Z' }], nextCursor: null })
  if (method === 'session/close') return rpc(id, {})
  if (method === 'session/set_config_option') {
    const opt = current.find(x => x.id === params.configId)
    if (!opt) return send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'unknown config' } })
    opt.currentValue = params.value
    return rpc(id, { configOptions: current })
  }
  if (method === 'session/prompt') {
    if (pendingPrompt) return send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'prompt already pending' } })
    pendingPrompt = id
    const sid = params.sessionId
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_thought_chunk', messageId: 'fixture-m1', content: { type: 'text', text: 'FIXTURE_PRIVATE_THOUGHT' } } } })
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', messageId: 'fixture-m1', content: { type: 'text', text: 'fixture-' } } } })
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', messageId: 'fixture-m1', content: { type: 'text', text: 'ok' } } } })
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'usage_update', used: 275, size: 1048576 } } })
    pendingPrompt = null
    return rpc(id, { stopReason: 'end_turn' })
  }
  if (method === 'session/cancel') { pendingPrompt = null; return }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'synthetic fixture: method not found' } })
}
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', line => { if (!line.trim()) return; try { handle(JSON.parse(line)) } catch (e) { process.stderr.write('fixture error ' + e.message + '\n') } })
rl.on('close', () => process.exit(0))
