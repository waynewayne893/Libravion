// Compare against the immutable P2 export, including malformed wire replies.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { knownHistory, resolvePoll } from '../../src/previewPolling.ts'
import { validHistoryTail } from '../../src/nativePreviewModel.ts'
import { markdownTail, parseMarkdown } from '../../src/markdownParser.ts'

const sha = 'c284e4a36b978a9c2d117404fba74f43fbcfd808'
const src = 'apps/desktop/src/'
for (const name of ['previewPolling.ts', 'nativePreviewModel.ts', 'sameProjection.ts', 'markdownParser.ts']) {
  assert.deepEqual(readFileSync(join(process.argv[2], src, name)), execFileSync('git', ['show', sha + ':' + src + name]))
}
const reference = await import(pathToFileURL(join(process.argv[2], src, 'previewPolling.ts')).href)

function run(caseId, previous, response) {
  // Both implementations must see the same reference topology. A direct
  // replay may share history arrays, a JSON round-trip never does.
  const [a, b] = structuredClone([previous, response])
  assert.deepEqual(knownHistory(a), reference.knownHistory(previous), 'known ' + caseId)
  const left = reference.resolvePoll(previous, response)
  const right = resolvePoll(a, b)
  assert.deepEqual(right, left, 'poll ' + caseId)
  assert.equal(left === previous, right === a, 'publication ' + caseId)
  assert.deepEqual(a, previous)
  assert.deepEqual(b, response)
}

let cases = 0
for (const count of [1, 3, 8, 20]) {
  const sessions = Array.from({ length: count }, (_, i) => ({
    id: 's' + i, agent: 'dsh', lifecycleRevision: 1, projectId: i, nativeSessionId: 'n' + i,
    historyTag: i.toString(16).padStart(64, '0'), locked: false, open: false, present: true,
    historyOffset: 3, config: { effort: 'low', values: [i, false, null] },
    history: [{ request: 'r' + i, prompt: 'offline', state: 'completed',
      outcome: { requestId: 'r' + i, sessionId: 'n' + i, runtimeId: 'fixture', businessResult: 'text', text: 'answer' } }],
  }))
  const base = { sessions, agents: { dsh: { connected: false } }, storeError: null }
  const refs = sessions.map(({ historyOffset, history, ...meta }) => ({ ...meta, historyUnchanged: true }))
  for (let i = 0; i < count; i++) {
    const next = refs[i]
    const variants = [
      refs, refs.toReversed(), refs.slice(i), refs.slice(0, i), [...refs, next],
      refs.with(i, sessions[i]), refs.with(i, null), [sessions[i], next], [next, sessions[i]],
      ...[...Object.keys(next), 'historyOffset', 'history', 'futureField'].flatMap(k => {
        const missing = { ...next }
        delete missing[k]
        return [missing, { ...next, [k]: null }, { ...next, [k]: 'changed' }].map(row => refs.with(i, row))
      }),
    ]
    for (const rows of variants) {
      for (const update of [{}, { closed: true }, { storeError: 'changed' }, { agents: { dsh: { connected: true } } }]) {
        const response = { ...base, ...update, sessions: rows }
        run(++cases, base, response)
        run(++cases, base, structuredClone(response))
      }
    }
  }
}
console.log(cases, 'offline status cases match P2')

const model = await import(pathToFileURL(join(process.argv[2], src, 'nativePreviewModel.ts')).href)
let tails = 0
function checkTail(s) {
  assert.equal(validHistoryTail(s), model.validHistoryTail(s), 'history tail ' + ++tails)
}
for (const length of [1, 8, 32, 128]) {
  const history = Array.from({ length }, (_, i) => ({
    state: 'completed', request: 'r' + i, prompt: 'question',
    outcome: { businessResult: 'text', requestId: 'r' + i, sessionId: 'local', runtimeId: 'fixture', text: 'answer' },
  }))
  const row = { historyOffset: 4, historyTag: 'ab'.repeat(32), locked: false, nativeSessionId: 'local', history }
  const invalid = [undefined, null, '', ' ', 'mismatch', 0, 2.3, false, true, {}, []]
  checkTail(row)
  checkTail({ ...row, history: [] })
  for (const key of ['historyOffset', 'historyTag', 'locked', 'nativeSessionId']) {
    for (const value of [...invalid, Number.MAX_SAFE_INTEGER, '0'.repeat(63), 'F'.repeat(64)]) {
      checkTail({ ...row, [key]: value })
    }
  }
  for (const i of new Set([0, length >> 1, length - 1])) {
    const turn = history[i]
    for (const value of invalid) {
      checkTail({ ...row, history: history.with(i, value) })
      for (const key of Object.keys(turn)) {
        checkTail({ ...row, history: history.with(i, { ...turn, [key]: value }) })
      }
      for (const key of Object.keys(turn.outcome)) {
        const outcome = { ...turn.outcome, [key]: value }
        checkTail({ ...row, history: history.with(i, { ...turn, outcome }) })
      }
    }
  }
}
console.log(tails, 'offline loaded history cases match P2')

// Compare the actual cursors and re-parsed suffixes, even at a split CRLF
// or surrogate pair. A separately updated full parser could share the bug.
const oldMarkdown = await import(pathToFileURL(join(process.argv[2], src, 'markdownParser.ts')).href)
let edits = 0
for (const eol of ['\n', '\r\n', '\r']) {
  const prefix = ('开头 **段落** 🚀' + eol + eol).repeat(24)
  const message = [
    '标点 "\\\\\u0000 / \ud800 ?\udfff 👩🏽‍💻', '> 引用\n> 二', '~~~ts\na & b\n\nc\n~~~',
    'a|b\n---|---\n1|2', '- 普通\n- [x] 完成', '$$x^2$$', '[链接](https://example.org/)',
  ].join('\n\n').replaceAll('\n', eol)
  for (const stride of [1, 7, 32]) {
    let previous
    const check = value => {
      const old = oldMarkdown.markdownTail(value, previous)
      assert.deepEqual(markdownTail(value, previous), old)
      assert.deepEqual(parseMarkdown(value), oldMarkdown.parseMarkdown(value))
      previous = old.cursor
      edits++
    }
    for (let i = 0; i < message.length; i += stride) check(prefix + message.slice(0, i))
    check(prefix + message)
    check(prefix + '改写')
    check('新会话' + eol + eol + message)
    check('')
  }
}
console.log(edits, 'offline Markdown edits match P2')
