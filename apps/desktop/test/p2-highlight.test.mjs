import { test } from 'node:test'
import assert from 'node:assert/strict'
import { highlightCode } from '../src/markdownHighlight.ts'

const code = (lane, rows) => Array.from({length:rows}, (_,i) =>
  'const p' + lane + '_' + i + ' = ' + i + ' // 片段\n').join('')

test('four growing code fences cannot retain an entire succession of large token trees', () => {
  const first = highlightCode('ts', code(0,150))
  assert.equal(highlightCode('typescript',code(0,150)),first)
  const last = []
  for (let update=0;update<8;update++) {
    for (let lane=0;lane<4;lane++) {
      const source = code(lane,150+10*update)
      const tokens = highlightCode('ts',source)
      assert.equal(tokens.map(t=>t.text).join(''),source)
      last[lane] = tokens
    }
  }
  for (let lane=0;lane<4;lane++) assert.equal(highlightCode('ts',code(lane,220)),last[lane])
  const again = highlightCode('ts',code(0,150))
  assert.equal(first !== again,true,'earliest revision should have been evicted')
  assert.deepEqual(again,first)
})

test('long comments are bounded by source length even when highlighting produces few tokens', () => {
  const large = i => '// '+i+'a'.repeat(48000)
  const first = highlightCode('ts',large(0))
  for(let i=1;i<=7;i++) {
    const tokens = highlightCode('ts',large(i))
    assert.equal(tokens.map(t=>t.text).join(''),large(i))
  }
  assert.equal(first !== highlightCode('ts',large(0)),true,'a small token count must not mask large keys')
  const tooLong = 'a'.repeat(65537)
  assert.deepEqual(highlightCode('ts',tooLong), [{text:tooLong}])
})
