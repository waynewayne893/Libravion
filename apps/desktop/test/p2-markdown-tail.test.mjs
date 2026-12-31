import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as md from '../src/markdownParser.ts'

test('a stream cursor can discard parsed blocks while reusing the rendered prefix', () => {
  const source = '引言\r\n\r\n~~~ts\r\nconst a = "中文"\r\n\r\n~~~\r\n\r\n> 继续\n\n|a|b|\n|---|---|\n|1|2|\n\n$$x^2$$\n\n完'
  let cursor, output = []
  const show = input => {
    const update = md.markdownTail(input,cursor)
    // The caller retains the cursor and rendered output. No reference to
    // the parsed block array is needed for the next revision.
    cursor = update.cursor
    assert.deepEqual(Object.keys(cursor).sort(), ['offset','sealed','source'])
    output = output.slice(0,update.reused).concat(update.suffix.map(block=>JSON.stringify(block)))
    assert.deepEqual(output,md.parseMarkdown(input).map(block=>JSON.stringify(block)))
    return update
  }
  for (let i=0; i<=source.length; i++) show(source.slice(0,i))
  const next = show(source+'成')
  assert.ok(next.reused>0)
  assert.equal(next.suffix.length,1)
  for (const edit of ['开头改写','','<plain>','a\n\n~~~\n\n']) assert.equal(show(edit).reused,0)
  const closed = show('a\n\n~~~\n\nb\n~~~\n\nend')
  assert.equal(closed.reused,1)
  assert.equal(closed.suffix[0].value,'\nb')
})

test('four independently growing streams use their own cursor across edits and repeated reads', () => {
  const lanes=Array.from({length:4},()=>({cursor:undefined,rows:[]}))
  for (let n=0; n<64; n++) {
    for (const [i,lane] of lanes.entries()) {
      const body=('**段落 '+i+'**\n\n- 示例\n- text\n\n').repeat(n%25+1)
      const update=md.markdownTail(body,lane.cursor)
      lane.rows=lane.rows.slice(0,update.reused).concat(update.suffix)
      lane.cursor=update.cursor
      assert.deepEqual(lane.rows,md.parseMarkdown(body))
      const again=md.markdownTail(body,lane.cursor)
      assert.equal(again.reused,lane.rows.length)
      assert.deepEqual(again.suffix,[])
    }
  }
})
