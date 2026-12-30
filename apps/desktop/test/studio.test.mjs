import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layout, movePanel, quote } from '../src/studio/model.ts'

test('moving a terminal preserves its mounted panel identity', () => {
  const panels = [1,2,3].map(id => ({ id }))
  const reordered = movePanel(panels,1,3)
  assert.equal(reordered[2],panels[0])
  assert.deepEqual(reordered.map(p => p.id), [2,3,1])
  assert.equal(movePanel(panels,99,3),panels)
})
test('only presentation hints survive and invalid geometry is bounded', () => {
  globalThis.localStorage={getItem:()=>JSON.stringify({mode:'split',width:99999,command:'invalid',vertical:true})}
  try {
    assert.deepEqual(layout(),{mode:'split',width:1400,vertical:true})
    globalThis.localStorage.getItem=()=>'{'
    assert.equal(layout().mode,'chat')
  } finally { delete globalThis.localStorage }
})
test('material for a draft is visibly quoted on each line', () => {
  assert.equal(quote('demo','a\nb'),'引用 · demo\n> a\n> b')
})
