// Task Pack 2 · T2-3: the perspective of the compute (the x-ray) and the
// chain of an excerpt.
//
// The perspective says what the host reported: the capability of the model,
// the state of the quota window, the agent the host recommends and the
// budget of the project. A field the host did not report says so, and the
// recommendation is a note that never switches anything.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { closeComponentServer, loadDesktopModule } from './componentHarness.mjs'

globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.removeEventListener = () => {}
globalThis.document = {
  documentElement: { dataset: {} },
  title: '',
  addEventListener() {},
  removeEventListener() {},
  getElementById() { return null },
}

after(closeComponentServer)

test('the perspective writes the words of the host', async () => {
  const { xrayCapability, xrayWindow, xraySuggestion } =
    await loadDesktopModule('/src/universe/EnergyCard.tsx')
  const evidence = {
    model: 'gpt-6.3-astra',
    capability: '旗舰规划',
    quota: { label: 'Codex 额度', state: '充足' },
    suggestion: { agent: 'codex', model: 'gpt-6.3-astra' },
  }
  assert.equal(xrayCapability(evidence), '旗舰规划', 'the capability is the word of the host')
  assert.equal(xrayWindow(evidence), 'Codex 额度 · 充足', 'the window state is the word of the host')
  assert.equal(xraySuggestion(evidence), 'Codex / gpt-6.3-astra', 'the recommendation names the agent and the model')
})

test('a field the host did not report says so', async () => {
  const { xrayCapability, xrayWindow, xraySuggestion } =
    await loadDesktopModule('/src/universe/EnergyCard.tsx')
  assert.equal(xrayCapability(null), '宿主未报告', 'no evidence means no capability')
  assert.equal(xrayWindow(null), '宿主未报告', 'no evidence means no window')
  assert.equal(xraySuggestion(null), '宿主未报告', 'no evidence means no recommendation')
  assert.equal(xrayWindow({ quota: { label: 'Codex 额度' } }), 'Codex 额度', 'the label alone is still the word of the host')
  assert.equal(xrayCapability({ model: 'gpt-6.3-astra' }), 'gpt-6.3-astra', 'the model stands in when no capability was reported')
})

test('the first candidate is the next thing the host named', async () => {
  const { xraySuggestion } = await loadDesktopModule('/src/universe/EnergyCard.tsx')
  const suggestion = xraySuggestion({
    candidates: [
      { agent: 'codex', model: 'gpt-6.3-astra' },
      { agent: 'antigravity', model: 'gemini' },
    ],
  })
  assert.equal(suggestion, 'Codex / gpt-6.3-astra', 'the first candidate comes first')
})

test('the recommendation is a note and never a switch', async () => {
  const { XRAY_SUGGESTION_NOTE } = await loadDesktopModule('/src/universe/EnergyCard.tsx')
  assert.equal(XRAY_SUGGESTION_NOTE, '只读建议，不自动切换', 'the note says the recommendation changes nothing')
})

test('a field that has the focus keeps its own keys', async () => {
  const { xrayKeyIntent, isTextField } = await loadDesktopModule('/src/universe/EnergyCard.tsx')
  assert.equal(
    xrayKeyIntent({ key: 'e', phase: 'down', target: { tagName: 'INPUT' } }),
    null,
    'a field does not open the perspective',
  )
  assert.equal(
    xrayKeyIntent({ key: 'e', phase: 'down', target: { tagName: 'TEXTAREA' } }),
    null,
    'a text area does not open it either',
  )
  assert.equal(
    xrayKeyIntent({ key: 'e', phase: 'down', target: { tagName: 'DIV' } }),
    'hold',
    'the key opens the perspective',
  )
  assert.equal(xrayKeyIntent({ key: 'e', phase: 'up' }), 'release', 'letting the key go restores it')
  assert.equal(xrayKeyIntent({ key: 'a', phase: 'down' }), null, 'another key does nothing')
  assert.equal(
    isTextField({ tagName: 'DIV', isContentEditable: true }),
    true,
    'an editable field keeps its own keys',
  )
})

test('a gesture of the reader stops the follow and says so', async () => {
  const { followAfterGesture } = await loadDesktopModule('/src/universe/EnergyCard.tsx')
  const on = followAfterGesture(true)
  assert.equal(on.follow, false, 'the follow steps back')
  assert.match(String(on.notice), /已暂停跟焦/, 'and it says so')
  const off = followAfterGesture(false)
  assert.equal(off.notice, null, 'a view the reader moves on their own says nothing')
})

test('the budget of the project is the share the host counts', async () => {
  const { budgetSummary } = await loadDesktopModule('/src/universe/podView.ts')
  const line = budgetSummary({
    limits: { maxAgentTurns: 4, parallel: 1 },
    usedAgentTurns: 2,
  })
  assert.match(line, /轮次 2\/4/, 'the share is the number the host reported')
  assert.equal(budgetSummary(null), '', 'a budget the host did not report says nothing at all')
})
