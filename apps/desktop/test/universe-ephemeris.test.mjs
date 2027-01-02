// Task Pack 2 · E-3: the ephemeris marker of an instance.
//
// The marker is a star of the agent, a ring of the state, a ring of ticks
// of the role, and a plate of words that is quiet until the reader asks
// for it. The relations leave the cores on an arc that always bends the
// same way. The board reads in three distances, and the space switcher
// shows every space as a small sky of its own.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

const css = () => readFileSync(new URL('../src/universe/universe.css', import.meta.url), 'utf8')

test('five providers have a star of their own, the rest is uncatalogued', async () => {
  const { starKind, starPrefix, starNumber, UNCATEGORIZED_PREFIX } =
    await loadDesktopModule('/src/universe/spatial.ts')
  assert.equal(starKind('codex'), 'codex', 'Codex has a star')
  assert.equal(starKind('antigravity'), 'antigravity', 'Antigravity has a star')
  assert.equal(starKind('deepseek-harness'), 'deepseek', 'DeepSeek has a star')
  assert.equal(starKind('minimax-code'), 'minimax', 'MiniMax has a star')
  assert.equal(starKind('grok-build'), 'grok', 'Grok has a star')
  assert.equal(starKind('somebody-else'), 'uncataloged', 'an unknown agent waits for its star')
  assert.equal(starPrefix('codex'), 'CDX', 'the catalogue of Codex')
  assert.equal(starPrefix('antigravity'), 'AGY', 'the catalogue of Antigravity')
  assert.equal(starPrefix('deepseek-harness'), 'DSK', 'the catalogue of DeepSeek')
  assert.equal(starPrefix('minimax-code'), 'MMX', 'the catalogue of MiniMax')
  assert.equal(starPrefix('grok-build'), 'GRK', 'the catalogue of Grok')
  assert.equal(starPrefix('somebody-else'), UNCATEGORIZED_PREFIX, 'an unknown agent is not in a catalogue')
  assert.equal(starNumber('codex', 1), 'CDX\u00b701', 'the number of an instance in the catalogue of its agent')
  assert.equal(starNumber('grok-build', 12), 'GRK\u00b712', 'the number keeps two digits')
})

test('the role marks the ring of ticks', async () => {
  const { roleMajorTicks } = await loadDesktopModule('/src/universe/podView.ts')
  assert.deepEqual(roleMajorTicks('planner'), [0], 'the planner marks one point')
  assert.deepEqual(roleMajorTicks('coordinator'), [0, 120, 240], 'the coordinator marks three')
  assert.deepEqual(roleMajorTicks('auditor'), [0, 90, 180, 270], 'the reviewer marks four')
  assert.deepEqual(roleMajorTicks('integrator'), [155, 205], 'the integrator marks a pair')
  assert.deepEqual(roleMajorTicks('executor'), [], 'the executor marks none')
  assert.deepEqual(roleMajorTicks(null), [], 'an instance without a role marks none')
})

test('six states wear a ring of their own', async () => {
  const { ringState } = await loadDesktopModule('/src/universe/podView.ts')
  assert.equal(ringState('submitted'), 'submitted', 'a result that waits for a human')
  assert.equal(ringState('running'), 'running', 'a run that executes')
  assert.equal(ringState('awaiting'), 'dispatched', 'a run that is on its way')
  assert.equal(ringState('unknown'), 'unknown', 'a state the host never reported')
  assert.equal(ringState('failed'), 'failed', 'a failure')
  assert.equal(ringState('done'), 'done', 'a finished run')
  assert.equal(ringState('waiting'), 'plain', 'a state that waits quietly')
  assert.equal(ringState('unlinked'), 'plain', 'an instance that is not bound to a run')
})

test('the board is read in three distances', async () => {
  const { zoomBand } = await loadDesktopModule('/src/universe/spatial.ts')
  assert.equal(zoomBand(0.59), 'far', 'below 0.6 the board is far')
  assert.equal(zoomBand(0.6), 'mid', 'from 0.6 the board is read in the middle')
  assert.equal(zoomBand(0.99), 'mid', 'below 1 the board is still in the middle')
  assert.equal(zoomBand(1), 'near', 'from 1 the board is read close by')
  assert.equal(zoomBand(1.6), 'near', 'the board is never read further than it can go')
  assert.equal(zoomBand(0), 'far', 'a board that is not read at all is far')
})

test('the plate is quiet, peeks, and is pinned open', () => {
  const sheet = css()
  const body = sheet.match(/\n\.uni-pod-body\s*\{[^}]*\}/)
  assert.ok(body, 'the body of the plate has a rule')
  assert.match(body[0], /display:\s*none/, 'the plate is quiet by default')
  const open = sheet.match(/\n\.uni-planet:hover \.uni-pod-body,[^}]*\}/)
  assert.ok(open, 'the plate opens for the reader')
  assert.match(open[0], /\.uni-planet:hover \.uni-pod-body/, 'the pointer peeks at the plate')
  assert.match(open[0], /\[data-pinned='true'\] \.uni-pod-body/, 'a pinned plate stays open')
  const caret = sheet.match(/\n\.uni-planet\[data-pinned='true'\] \.uni-star-caret\s*\{[^}]*\}/)
  assert.ok(caret, 'the mark of the plate turns when it is pinned')
  assert.match(caret[0], /rotate\(180deg\)/, 'the caret of a pinned plate points up')
  // The far view is a still picture: even a pinned plate is read from far
  // away, and the pin is kept for the closer reading.
  const farPin = sheet.match(/\n\.uni-canvas\[data-zoom='far'\] \.uni-planet\[data-pinned='true'\][^}]*\}/)
  assert.ok(farPin, 'the far view has a rule for a pinned plate')
  assert.match(farPin[0], /display: none/, 'the far view reads a pinned plate from far away')
  // The far view folds the plate away whole: no faint strip is left
  // beside the core.
  const farPlate = sheet.match(/\n\.uni-canvas\[data-zoom='far'\][^}]*\.uni-star-plate[^}]*\}/)
  assert.ok(farPlate, 'the far view has a rule for the plate')
  assert.match(farPlate[0], /display: none/, 'the far view leaves no plate behind')
})

test('the far view keeps the stars and drops the ticks', () => {
  const sheet = css()
  const far = sheet.match(/\n\.uni-canvas\[data-zoom='far'\][^}]*\}/g) ?? []
  const joined = far.join('\n')
  assert.match(joined, /\.uni-star-ticks/, 'the far view drops the ticks')
  assert.match(joined, /\.uni-star-core/, 'the far view makes the core bigger')
  const core = sheet.match(/\n\.uni-canvas\[data-zoom='far'\] \.uni-star-core\s*\{[^}]*\}/)
  assert.ok(core, 'the core of the far view has a rule')
  assert.match(core[0], /scale\(1\.8\)/, 'the core of the far view is 1.8 times bigger')
  const ring = sheet.match(/\n\.uni-canvas\[data-zoom='far'\] \.uni-star-ring\s*\{[^}]*\}/)
  assert.ok(ring, 'the ring of the far view has a rule')
  assert.match(ring[0], /stroke-width:\s*2\.5/, 'the ring of the far view is thick enough to read')
})

test('the orbit of a relation always bends the same way', async () => {
  const { orbitArc, coreCenter, ARC_CLIP, ARC_CLIP_FAR } =
    await loadDesktopModule('/src/universe/Route.tsx')
  const arc = orbitArc({ x: 0, y: 0 }, { x: 400, y: 0 }, ARC_CLIP)
  // The curve bends to the same side every time: the board reads like a
  // clock. A relation that goes to the right bends upwards, a relation
  // that goes down bends to the right.
  const control = arc.path.match(/Q ([-\d.]+) ([-\d.]+)/)
  assert.ok(control, 'the arc has a control point')
  assert.ok(Number(control[2]) < 0, 'a relation that goes to the right bends upwards')
  const down = orbitArc({ x: 0, y: 0 }, { x: 0, y: 400 }, ARC_CLIP)
  const downControl = down.path.match(/Q ([-\d.]+) ([-\d.]+)/)
  assert.ok(downControl, 'the downward arc has a control point')
  assert.ok(Number(downControl[1]) > 0, 'a relation that goes down bends to the right')
  // The bend is never more than 72px, however far the two cores stand.
  const far = orbitArc({ x: 0, y: 0 }, { x: 4000, y: 0 }, ARC_CLIP)
  const farControl = far.path.match(/Q ([-\d.]+) ([-\d.]+)/)
  assert.ok(farControl, 'the far arc has a control point')
  const bend = Math.abs(Number(farControl[2]))
  assert.ok(bend <= 72.001, 'the bend of an arc never passes 72px')
  assert.ok(bend >= 71.999, 'the bend of a long arc is the 72px it is allowed')
  const near = orbitArc({ x: 0, y: 0 }, { x: 100, y: 0 }, ARC_CLIP)
  const nearControl = near.path.match(/Q ([-\d.]+) ([-\d.]+)/)
  assert.ok(nearControl, 'the near arc has a control point')
  assert.ok(Math.abs(Number(nearControl[2])) <= 0.18 * 100 + 0.001, 'the bend of a near arc is a fifth of the way')
  assert.ok(Math.abs(Number(nearControl[2])) >= 0.18 * 100 - 0.001, 'the bend of a near arc is a fifth of the way')
  // The ends are cut, so the line never lies on a core: the arc starts
  // 26px away from the middle of the core it leaves.
  assert.match(arc.path, /^M -?[\d.]+ -?[\d.]+ Q /, 'the arc starts at a cut end')
  const start = arc.path.match(/^M (-?[\d.]+) (-?[\d.]+)/)
  assert.ok(start, 'the arc has a start')
  const away = Math.hypot(Number(start[1]) - 0, Number(start[2]) - 0)
  assert.ok(Math.abs(away - ARC_CLIP) < 0.1, 'the arc leaves the core 26px away from its middle')
  assert.ok(ARC_CLIP_FAR > ARC_CLIP, 'the far view cuts the ends further')
  // The head stands in the middle of the curve.
  const middle = arc.at(0.5)
  assert.ok(Math.abs(middle.x - arc.headX) < 0.01, 'the head stands in the middle of the curve')
  assert.ok(Math.abs(middle.y - arc.headY) < 0.01, 'the head stands in the middle of the curve')
})

test('the middle of a core is a fixed reach from its anchor', async () => {
  const { coreCenter, CORE_REACH } = await loadDesktopModule('/src/universe/Route.tsx')
  assert.deepEqual(coreCenter(100, 40, 'top'), { x: 100, y: 40 + CORE_REACH }, 'the top anchor points down')
  assert.deepEqual(coreCenter(100, 40, 'bottom'), { x: 100, y: 40 - CORE_REACH }, 'the bottom anchor points up')
  assert.deepEqual(coreCenter(100, 40, 'left'), { x: 100 + CORE_REACH, y: 40 }, 'the left anchor points right')
  assert.deepEqual(coreCenter(100, 40, 'right'), { x: 100 - CORE_REACH, y: 40 }, 'the right anchor points left')
})

test('a space says what the host reported, and nothing more', async () => {
  const { galaxyStatusLine } = await loadDesktopModule('/src/universe/podView.ts')
  assert.equal(
    galaxyStatusLine(null),
    '运行状态：宿主未报告',
    'a space the host did not report says so',
  )
  assert.equal(
    galaxyStatusLine({}),
    '运行状态：宿主未报告',
    'a space without a report says so',
  )
  const line = galaxyStatusLine({ a: 'submitted', b: 'running', c: 'done', d: 'unknown' })
  assert.match(line, /1 成果待验收/, 'the line counts the results that wait')
  assert.match(line, /1 运行中/, 'the line counts the runs that execute')
  assert.match(line, /1 已完成/, 'the line counts the finished runs')
})

test('the perspective of the compute says what the host did not report', async () => {
  const { xrayCapability, xrayWindow, xraySuggestion } =
    await loadDesktopModule('/src/universe/EnergyCard.tsx')
  assert.equal(xrayCapability(null), '宿主未报告', 'a missing capability says so')
  assert.equal(xrayWindow(null), '宿主未报告', 'a missing window says so')
  assert.equal(xraySuggestion(null), '宿主未报告', 'a missing suggestion says so')
})

test('the catalogue of an instance keeps its own column', () => {
  const sheet = css()
  const cat = sheet.match(/\n\.uni-star-cat\s*\{[^}]*\}/)
  assert.ok(cat, 'the catalogue has a rule')
  const width = Number((cat[0].match(/width:\s*([\d.]+)px/) || [0, 0])[1])
  const plate = sheet.match(/\n\.uni-star-plate\s*\{[^}]*\}/)
  assert.ok(plate, 'the plate has a rule')
  const left = Number((plate[0].match(/left:\s*([\d.]+)px/) || [0, 0])[1])
  assert.ok(width > 0 && left > 0, 'both columns are measured')
  assert.ok(
    width < left,
    'the catalogue of an instance never reaches the column of its plate (' + width + 'px vs ' + left + 'px)',
  )
  // The number and the role each keep a line of their own, so the column
  // can never grow past its box.
  const lines = sheet.match(/\n\.uni-star-cat-id,\n\.uni-star-cat-role\s*\{[^}]*\}/)
  assert.ok(lines, 'the number and the role have a rule of their own')
  assert.match(lines[0], /display:\s*block/, 'the number and the role each keep a line')
})

test('the node layer paints without a filter', () => {
  const sheet = css()
  // Every rule of the node layer, one by one.
  const blocks = sheet.split(/\n(?=\.)/).filter(block =>
    /^\.(uni-planet|uni-star|uni-pod|uni-xray|uni-handle)/.test(block),
  )
  assert.ok(blocks.length > 5, 'the node layer has rules of its own')
  for (const block of blocks) {
    const name = block.split('\n')[0]
    assert.doesNotMatch(block, /(?<!-webkit-)backdrop-filter/, 'the node layer never blurs what is behind it: ' + name)
    assert.doesNotMatch(block, /(^|[\s;])filter\s*:/, 'the node layer never filters itself: ' + name)
  }
})

test('the sky of the board is deep and quiet', () => {
  const sheet = css()
  assert.match(sheet, /\.uni-deep-space/, 'the board has a deep space')
  assert.match(sheet, /radial-gradient\([^)]*rgba\(30, 58, 138, 0\.08\)/, 'the halo of the corners is 8%')
  assert.match(sheet, /\.uni-stars/, 'the deep space carries stars')
  assert.match(sheet, /:root\[data-theme='light'\] \.uni-stars\s*\{\s*\n?\s*display: none/, 'the paper theme has no stars')
  assert.match(sheet, /:root\[data-theme='light'\] \.uni-canvas\s*\{\s*\n?\s*background-image: none/, 'the paper theme has no halo')
})
