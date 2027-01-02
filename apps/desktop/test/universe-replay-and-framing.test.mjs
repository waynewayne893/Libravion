// Task Pack 2 · T2-2: the framing of a space, the timeline of a run and
// the reading of a past step.
//
// The framing keeps the instances clear of the edge of the drawing area and
// of the floating controls. The timeline puts the events of every instance
// in one line. A past step is a reading: the banner says so and every
// write of the space is locked.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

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

async function render(Component, props) {
  let root
  await act(async () => {
    root = TestRenderer.create(React.createElement(Component, props))
  })
  return root.root
}

// The room the floating controls take at the top and at the bottom.
const BANDS = { top: 90, bottom: 64 }

// The instances of a space, in the coordinates of the flow.
const BOUNDS = { x: 60, y: 134, width: 968, height: 411 }

// Where the instances end up on the screen, given a frame.
function place(frame, width, height) {
  // The canvas centres the point the frame names.
  const centre = { x: frame.centreX * frame.zoom, y: frame.centreY * frame.zoom }
  const translate = { x: width / 2 - centre.x, y: height / 2 - centre.y }
  const left = BOUNDS.x * frame.zoom + translate.x
  const top = BOUNDS.y * frame.zoom + translate.y
  return {
    left,
    right: left + BOUNDS.width * frame.zoom,
    top,
    bottom: top + BOUNDS.height * frame.zoom,
  }
}

test('the framing keeps the instances clear of every edge', async () => {
  const { frameSpace, FRAME_MARGIN } = await loadDesktopModule('/src/universe/podView.ts')
  for (const [width, height] of [[1280, 622], [1440, 802], [800, 462], [900, 402], [820, 382]]) {
    const frame = frameSpace({
      bounds: BOUNDS,
      width,
      height,
      minZoom: 0.25,
      maxZoom: 1.05,
      top: BANDS.top,
      bottom: BANDS.bottom,
    })
    const box = place(frame, width, height)
    assert.ok(box.left >= FRAME_MARGIN, 'the leftmost instance stays ' + FRAME_MARGIN + 'px from the left edge at ' + width)
    assert.ok(box.right <= width - FRAME_MARGIN, 'the rightmost instance stays inside the right edge at ' + width)
    assert.ok(box.top >= FRAME_MARGIN + BANDS.top - 0.5, 'the instances stay below the band of the controls at ' + width)
    assert.ok(box.bottom <= height - FRAME_MARGIN - BANDS.bottom + 0.5, 'the instances stay above the dock at ' + width)
  }
})

test('the framing never zooms past the limit of the canvas', async () => {
  const { frameSpace } = await loadDesktopModule('/src/universe/podView.ts')
  const small = frameSpace({
    bounds: BOUNDS, width: 800, height: 462, minZoom: 0.25, maxZoom: 1.05,
    top: BANDS.top, bottom: BANDS.bottom,
  })
  assert.ok(small.zoom <= 1.05, 'the view never zooms in past the limit')
  const huge = frameSpace({
    bounds: { x: 0, y: 0, width: 9000, height: 9000 }, width: 800, height: 462,
    minZoom: 0.25, maxZoom: 1.05, top: BANDS.top, bottom: BANDS.bottom,
  })
  assert.ok(huge.zoom >= 0.25, 'the view never zooms out past the limit')
})

test('the events of every instance make one line', async () => {
  const { mergeTimeline } = await loadDesktopModule('/src/universe/podView.ts')
  const timeline = mergeTimeline({
    planets: [{ id: 'p1' }, { id: 'p2' }],
    details: {
      // The host lists the newest event first.
      p1: { events: [
        { id: 'event-3', at: 1767000002000, label: '复核完成', state: 'done', agent: 'codex' },
        { id: 'event-1', at: 1767000000000, label: '开始取证', state: 'running', agent: 'codex' },
      ] },
      p2: { events: [
        { id: 'event-2', at: 1767000001000, label: '等待人工确认', state: 'submitted', agent: 'antigravity' },
      ] },
    },
  })
  assert.deepEqual(timeline.map((entry) => entry.eventId), ['event-1', 'event-2', 'event-3'], 'the line follows the order of the run')
  assert.deepEqual(timeline.map((entry) => entry.seq), [1, 2, 3], 'every step is numbered')
})

test('an event without a time says so and is never given one', async () => {
  const { mergeTimeline, timelineCaption } = await loadDesktopModule('/src/universe/podView.ts')
  const timeline = mergeTimeline({
    planets: [{ id: 'p1' }],
    details: { p1: { events: [
      { id: 'event-2', at: 1767000001000, label: '有时间的��件', state: 'done', agent: 'codex' },
      { id: 'event-1', at: 0, label: '没有时间的事件', state: 'running', agent: 'codex' },
    ] } },
  })
  const untimed = timeline.find((entry) => entry.eventId === 'event-1')
  assert.ok(untimed, 'the event without a time is in the line')
  assert.equal(timelineCaption(untimed), '#' + untimed.seq + ' · 时间未报告', 'the caption says the time was not reported')
  const timed = timeline.find((entry) => entry.eventId === 'event-2')
  assert.doesNotMatch(timelineCaption(timed), /时间未报告/, 'an event with a time shows it')
  assert.doesNotMatch(timelineCaption(timed), /1970|00:00:00/, 'no time is made up')
})

test('the banner of the replay names the step and says it is a reading', async () => {
  const { replayBanner } = await loadDesktopModule('/src/universe/podView.ts')
  assert.equal(replayBanner(3), '历史回放中 · #3 · 只读', 'the banner names the step')
})

test('a step shows the run as it was', async () => {
  const { mergeTimeline, timelineStatusAt } = await loadDesktopModule('/src/universe/podView.ts')
  const timeline = mergeTimeline({
    planets: [{ id: 'p1' }, { id: 'p2' }],
    details: {
      p1: { events: [{ id: 'event-1', at: 1767000000000, label: '开始', state: 'running', agent: 'codex' }] },
      p2: { events: [{ id: 'event-2', at: 1767000001000, label: '完成', state: 'done', agent: 'codex' }] },
    },
  })
  const live = { p1: 'running', p2: 'done', p3: 'unlinked' }
  const first = timelineStatusAt({ timeline, step: 1, live })
  assert.equal(first.p1, 'running', 'the instance shows the state of the step')
  assert.equal(first.p2, 'unknown', 'an instance the host said nothing about yet stays unknown')
  assert.equal(first.p3, 'unlinked', 'an instance that is bound to nothing keeps that fact')
  const second = timelineStatusAt({ timeline, step: 2, live })
  assert.equal(second.p2, 'done', 'the later step shows the later state')
})

test('the follow points at the instance that just needs the reader', async () => {
  const { newAttention } = await loadDesktopModule('/src/universe/podView.ts')
  const now = [
    { planetId: 'p1', name: '一', tone: 'failed' },
    { planetId: 'p2', name: '二', tone: 'awaiting' },
  ]
  assert.equal(newAttention([], now)?.planetId, 'p1', 'a failure comes first')
  assert.equal(newAttention(['p1'], now)?.planetId, 'p2', 'the next one the reader has not seen')
  assert.equal(newAttention(['p1', 'p2'], now), null, 'nothing new means nothing to follow')
})

test('a run with one event has no line to walk through', async () => {
  const { ReplayScrubber } = await loadDesktopModule('/src/universe/ReplayScrubber.tsx')
  const { mergeTimeline } = await loadDesktopModule('/src/universe/podView.ts')
  const timeline = mergeTimeline({
    planets: [{ id: 'p1' }],
    details: { p1: { events: [
      { id: 'event-1', at: 1767000000000, label: '开始取证', state: 'running', agent: 'codex' },
    ] } },
  })
  const root = await render(ReplayScrubber, {
    timeline,
    step: null,
    nameOf: () => '资料取证',
    onStep: () => {},
  })
  assert.match(textOf(root), /暂无可回放事件/, 'the view says there is nothing to replay')
  assert.equal(
    root.findAll((node) => node.type === 'input' && node.props['aria-label'] === '回放进度').length,
    0,
    'no slider is offered for a single event',
  )
})

test('a short drawing area asks for the compact controls', async () => {
  const { isCompactCanvas, usableCanvasHeight } = await loadDesktopModule('/src/universe/podView.ts')
  assert.equal(usableCanvasHeight({ height: 462, top: 100, bottom: 63 }), 299, 'the room the controls leave is measured')
  assert.equal(isCompactCanvas({ height: 462, top: 100, bottom: 63 }), true, 'a short area is compact')
  assert.equal(isCompactCanvas({ height: 622, top: 90, bottom: 64 }), false, 'a roomy area keeps the ordinary controls')
})

test('the scrubber reads the run and returns to the live one', async () => {
  const { ReplayScrubber } = await loadDesktopModule('/src/universe/ReplayScrubber.tsx')
  const { mergeTimeline } = await loadDesktopModule('/src/universe/podView.ts')
  const timeline = mergeTimeline({
    planets: [{ id: 'p1' }],
    details: { p1: { events: [
      { id: 'event-1', at: 1767000000000, label: '开始取证', state: 'running', agent: 'codex' },
      { id: 'event-2', at: 1767000001000, label: '完成取证', state: 'done', agent: 'codex' },
    ] } },
  })
  let step = null
  const root = await render(ReplayScrubber, {
    timeline,
    step,
    nameOf: () => '资料取证',
    onStep: (next) => { step = next },
  })
  assert.match(textOf(root), /实时/, 'the space starts on the live run')
  const range = root.findAll((node) => node.type === 'input' && node.props['aria-label'] === '回放进度')[0]
  assert.ok(range, 'the reader can walk through the line')
  assert.equal(range.props.max, 2, 'the line has two steps')
  await act(async () => {
    range.props.onChange({ target: { value: '1' } })
  })
  assert.equal(step, 1, 'the reader steps into the line')
})

test('a past step locks the card of an instance', async () => {
  const { planetNodeData } = await loadDesktopModule('/src/universe/Planet.tsx')
  const planet = {
    id: 'planet-1', agent: 'codex', name: '资料取证', role: 'coordinator',
    sessionId: 'session-1', nodeId: 'node-1', x: 0, y: 0,
  }
  const live = planetNodeData(planet, 'awaiting', true, false, '摘要', true, 'model', 'running', true, 'submitted')
  assert.equal(live.locked, false, 'a live space offers the card its writes')
  const reading = planetNodeData(planet, 'awaiting', true, false, '摘要', true, 'model', 'running', true, 'submitted', true)
  assert.equal(reading.locked, true, 'a reading locks the card')
})
