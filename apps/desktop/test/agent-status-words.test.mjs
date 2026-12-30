import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  AGENT_STATUS_WORDS,
  AGENT_STATUS_READY_WORDS,
  isReadyStatusWord,
} from '../src/agentStatusWords.ts'
import { presentAgentStatus } from '../src/agentCapability.ts'

const readyManifest = {
  agentId: 'codex',
  displayName: 'Codex',
  badgeCode: 'CX',
  availability: 'ready',
  executionScope: 'local',
  models: [{ id: 'm', label: 'M', supportsThinkingEffort: false, thinkingLevels: [], effortOptions: [] }],
  capabilities: {
    plainTextChat: true, attachments: false, workspaceWriteAdmitted: false,
    cloudRelayAdmitted: false, autoDispatchAdmitted: false, quotaReporting: 'unknown',
  },
}

test('one word stands for one fact', () => {
  const words = Object.values(AGENT_STATUS_WORDS)
  assert.equal(new Set(words).size, words.length, 'two facts share a word')
  assert.ok(words.every(word => word.trim().length > 0))
})

test('the ready words are exactly the ones the account centre highlights', () => {
  assert.deepEqual([...AGENT_STATUS_READY_WORDS].sort(),
    [AGENT_STATUS_WORDS.chatReady, AGENT_STATUS_WORDS.connected, AGENT_STATUS_WORDS.connectable].sort())
  assert.ok(isReadyStatusWord(AGENT_STATUS_WORDS.chatReady))
  assert.ok(!isReadyStatusWord(AGENT_STATUS_WORDS.unavailable))
  assert.ok(!isReadyStatusWord(AGENT_STATUS_WORDS.connectedPending))
  assert.ok(!isReadyStatusWord(AGENT_STATUS_WORDS.handshakeOnly))
})

test('an agent that can take a message reads the same wherever it is shown', () => {
  // The capability layer proves admission and connection, so it says 可对话.
  assert.equal(presentAgentStatus(readyManifest).label, AGENT_STATUS_WORDS.chatReady)
  // The connection row still reports the pipe, not the chat gate.
  assert.equal(presentAgentStatus(readyManifest).connection, AGENT_STATUS_WORDS.connected)
  // The account centre highlights exactly that word.
  assert.ok(isReadyStatusWord(presentAgentStatus(readyManifest).label))
})

test('a gate, a handshake and a missing connection keep their own words', () => {
  const blocked = { ...readyManifest, availability: 'blocked_by_gate' }
  assert.equal(presentAgentStatus(blocked).label, AGENT_STATUS_WORDS.unavailable)
  assert.equal(presentAgentStatus(blocked).connection, AGENT_STATUS_WORDS.unavailable)
  assert.equal(presentAgentStatus(blocked).tone, 'is-blocked')
  const connecting = { ...readyManifest, availability: 'disconnected', connecting: true }
  assert.equal(presentAgentStatus(connecting).label, AGENT_STATUS_WORDS.connecting)
  assert.equal(presentAgentStatus(connecting).connection, AGENT_STATUS_WORDS.connecting)
  const disconnected = { ...readyManifest, availability: 'disconnected' }
  assert.equal(presentAgentStatus(disconnected).label, AGENT_STATUS_WORDS.disconnected)
  assert.equal(presentAgentStatus(disconnected).connection, AGENT_STATUS_WORDS.disconnected)
})

test('no surface reintroduces a second word for the same fact', () => {
  // Every one of these used to name a fact that now has one word.
  const legacy = [
    '已断开', '状态待核对', '连接待核对', '授权待核验', '对话未启用', '本机已授权 · 可连接',
    '未确认连接', '连接中', '连接待确认', '待核验', '连接未开放', '已握手', '未确认独立连接',
    '检查中', '尚未登录', '连接受限', '项目暂不可用',
  ]
  const dir = fileURLToPath(new URL('../src/', import.meta.url))
  const offenders = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.ts') && !name.endsWith('.tsx')) continue
    const text = readFileSync(dir + '/' + name, 'utf8')
    for (const word of legacy) {
      if (text.includes("'" + word + "'")) offenders.push(name + ' → ' + word)
    }
  }
  assert.deepEqual(offenders, [], 'a second word for a fact is back')
})
test('a model and a thinking effort are never described as connected', () => {
  // The words for a connection belong to a connection. A model or a thinking
  // effort is unknown, and saying it is "not connected" is a different claim.
  const dir = fileURLToPath(new URL('../src/', import.meta.url))
  const pattern = /(model|effort|模型|思考强度)[\s\S]{0,160}'(未连接|已连接|正在连接|仅已握手)'/gi
  const offenders = []
  for (const name of readdirSync(dir)) {
    if (name === 'agentStatusWords.ts') continue
    if (!name.endsWith('.ts') && !name.endsWith('.tsx')) continue
    const text = readFileSync(dir + '/' + name, 'utf8')
    for (const match of text.matchAll(pattern)) {
      offenders.push(name + ' → ' + match[0].replace(/\s+/g, ' ').slice(0, 60))
    }
  }
  assert.deepEqual(offenders, [], 'a model is not connected')
})


