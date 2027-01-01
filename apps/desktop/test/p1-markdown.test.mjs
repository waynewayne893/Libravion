import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as md from '../src/markdownParser.ts'

test('incremental and full parsing agree at every character, including unfinished constructs',()=>{
  for (const source of [
    'A **bold** and _italic_\n\n## 标题\n\n- [ ] 事项\n延续\n\n1. 任务\n',
    'intro\n\n```ts\nconst a = 1\n\n## not a heading\n```\n\nafter\n\n',
    '~~~\r\na\r\n\r\nb\r\n~~~\r\n\r\n> a\n> b\n\n[x](https://example.org)',
    'a\n$$\na^2\n$$ extra\n\n$$1$$ $$2$$\n\n#### 后续',
    '标题\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- end\n\n',
    'a\n\n$$\nx\n\n## 不闭合\n\n> - block\n\n- $f$\n  \nB',
    '$$x$$ ```\n\ncode\n\n```\n\nend\n\n\n---\n\n## h',
  ]){
    let cache
    for(let i=0;i<=source.length;i++){
      const prefix=source.slice(0,i)
      cache=md.extendMarkdown(prefix,cache)
      assert.deepEqual(cache.blocks,md.parseMarkdown(prefix),JSON.stringify(prefix))
    }
  }
})
test('reuses sealed blocks, replaces edits and never seals a blank line inside a fence',()=>{
  const a=md.extendMarkdown('hello\n\n```\nabc\n\n')
  const b=md.extendMarkdown(a.source+'def\n```\n\nlast',a)
  assert.equal(b.reused,1)
  assert.equal(b.blocks[0],a.blocks[0])
  assert.notEqual(b.blocks[1],a.blocks[1])
  assert.equal(b.blocks[1].value,'abc\n\ndef')
  const c=md.extendMarkdown(b.source+' plus',b)
  assert.equal(c.reused,2)
  assert.equal(c.blocks[1],b.blocks[1])
  for(const change of ['','replaced\n\nbody','hello\n\nnew']){
    const d=md.extendMarkdown(change,c)
    assert.equal(d.reused,0)
    assert.deepEqual(d.blocks,md.parseMarkdown(change))
  }
})
