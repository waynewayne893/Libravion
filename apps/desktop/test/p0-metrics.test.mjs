import test from 'node:test'
import assert from 'node:assert/strict'
import {measureLocal, observeWorkspace, selectSession, sessionMounted, watchFrames} from '../src/performanceMetrics.ts'

test('a sidebar switch sample is bound to the expected visible conversation, with numeric detail only', () => {
  const name = 'libravion.sessionSwitch'
  performance.clearMeasures(name)
  selectSession('dsh:s-local')
  sessionMounted('codex:1')
  sessionMounted('["dsh","s-local","n"]')
  assert.equal(performance.getEntriesByName(name).length,0)
  selectSession('dsh:s-local')
  sessionMounted('["dsh","s-local","n"]')
  selectSession('codex:1')
  sessionMounted('codex:1')
  const entries = performance.getEntriesByName(name)
  assert.equal(entries.length,2)
  assert.doesNotMatch(JSON.stringify(entries), /s-local|codex|dsh/)
  for (const {detail} of entries) {
    assert.deepEqual(Object.keys(detail),['jsHeapBytes'])
    assert.equal(detail.jsHeapBytes, null)
  }
})

test('sampling is bounded, a hidden view does no animation work and missing User Timing is harmless',t=>{
  for (let i=0;i<200;i++) measureLocal('status',1,2)
  const statuses=performance.getEntriesByName('libravion.status')
  assert.ok(statuses.length>0 && statuses.length<=64)
  globalThis.document={visibilityState:'hidden'}
  globalThis.requestAnimationFrame=()=>assert.fail('hidden frame')
  t.after(()=>{delete globalThis.document;delete globalThis.requestAnimationFrame})
  watchFrames()
  t.mock.method(performance,'measure',()=>{throw new Error('unsupported')})
  assert.doesNotThrow(()=>measureLocal('frameGap',0,100))
})

test('workspace records one navigation-to-shell sample and disconnects',t=>{
  let ready=false, callback, cleaned=false
  globalThis.MutationObserver=class {
    constructor(fn){ callback=fn }
    observe(){}
    disconnect(){ cleaned=true }
  }
  t.after(()=>{delete globalThis.MutationObserver})
  performance.clearMeasures('libravion.workspace')
  observeWorkspace({ querySelector: selector=>ready && selector==='.alpha2-main' })
  callback()
  assert.equal(cleaned,false)
  ready=true
  callback()
  assert.equal(cleaned,true)
  assert.equal(performance.getEntriesByName('libravion.workspace').length,1)
})
