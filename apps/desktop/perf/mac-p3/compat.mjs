// Compare against the immutable P2 export, including malformed wire replies.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { knownHistory, resolvePoll } from '../../src/previewPolling.ts'

const sha = 'c284e4a36b978a9c2d117404fba74f43fbcfd808'
const src = 'apps/desktop/src/'
for (const name of ['previewPolling.ts', 'nativePreviewModel.ts', 'sameProjection.ts']) {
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
