import { test } from 'node:test'
import assert from 'node:assert/strict'
import { observeWorkspace, watchFrames } from '../src/performanceMetrics.ts'

test('workspace sampling settles on steady frames, resets on gaps and preserves interaction coverage', t => {
  let tick = 0
  let notify
  const frames = []
  const name = 'libravion.frameGap'
  performance.clearMeasures(name)
  t.mock.method(performance,'now',()=>tick)
  globalThis.document = { visibilityState:'visible' }
  globalThis.requestAnimationFrame = cb => frames.push(cb)
  globalThis.MutationObserver = class {
    constructor(cb) { notify=cb }
    observe() {}
    disconnect() {}
  }
  t.after(()=>{
    delete globalThis.MutationObserver
    delete globalThis.requestAnimationFrame
    delete globalThis.document
    performance.clearMeasures(name)
  })
  function advance(ms=16) {
    tick+=ms
    assert.equal(frames.length,1)
    frames.shift()()
  }
  const start = () => {
    observeWorkspace({querySelector:()=>true})
    notify()
  }
  start()
  for(let i=0;i<4;i++) advance()
  advance(75)
  assert.equal(performance.getEntriesByName(name).length,1)
  for(let i=0;i<6;i++) advance()
  assert.equal(frames.length,0,'a steady workspace does not keep requesting idle frames')
  start()
  advance()
  watchFrames()
  for(let i=0;i<10;i++) advance()
  advance(60)
  assert.equal(performance.getEntriesByName(name).length,2)
  document.visibilityState='hidden'
  advance()
  assert.equal(frames.length,0)
})
