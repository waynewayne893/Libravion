import { test } from 'node:test'
import assert from 'node:assert/strict'
import { eventCursor, sessionChoice } from '../src/runtime.ts'

test('runtime cursor rejects stale, duplicate, cross-process and future-version frames', () => {
  const accept=eventCursor()
  const e={version:1,runtimeId:'r',seq:1}
  assert.equal(accept(e),'next')
  assert.equal(accept(e),'ignored')
  assert.equal(accept({...e,seq:2,version:2}),'ignored')
  assert.equal(accept({...e,seq:2,runtimeId:'other'}),'ignored')
  assert.equal(accept({...e,seq:3}),'gap')
  assert.equal(accept({...e,seq:2}),'ignored')
  assert.equal(accept({...e,seq:4}),'next')
})

test('choices stay per session, including notes after restored model', () => {
  const a={model:'a',effort:'high'}, b={model:'b',effort:'medium'}
  const saved=[{model:'a',requestedEffort:'high'},{model:null,requestedEffort:null}]
  assert.deepEqual(sessionChoice({1:a},2,[],b),b)
  assert.deepEqual(sessionChoice({1:a},1,[],b),a)
  assert.deepEqual(sessionChoice({},1,saved,b),a)
})
