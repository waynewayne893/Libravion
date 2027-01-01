import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markdownTail, parseMarkdown } from '../src/markdownParser.ts'

function stream() {
  let cursor
  const blocks = []
  return input => {
    const next = markdownTail(input, cursor)
    blocks.length = next.reused
    blocks.push(...next.suffix)
    cursor = next.cursor
    const lf = input.replace(/\r\n?/g, '\n')
    assert.equal(cursor.source, lf)
    assert.deepEqual(blocks, parseMarkdown(lf))
    assert.deepEqual(parseMarkdown(input), blocks)
    return next
  }
}

test('short suffixes preserve text across CRLF, surrogate and markup boundaries', () => {
  const step = stream()
  let source = '开头 **内容**\r\n\r\n' + '正文'.repeat(140) + '\r\n\r\n'
  step(source)
  for (const chunk of [
    '短', '\r', '\n', '段落 \ud83d', '\ude80 与 \u0000', '\u2028\u2029"\\', '\r\n\r\n',
    '> 引用\r\n> **下一行**', '\r\r', '~~~js\r\n', 'a\\b\r\n\r\n', '~~~\r\n\r\n',
    '独立代理项 \ud800 与 \udfff', '\n\n', '<img src="x">\n\n', '[描述](https://example.org/)',
  ]) {
    source += chunk
    assert.ok(step(source).reused > 0)
  }
  assert.equal(step(source.replace('开头', '更正')).reused, 0)
  assert.equal(step('').reused, 0)
})

test('small and large suffixes produce the same blocks through an unfinished code fence', () => {
  const prefix = '序言'.repeat(5000) + '\n\n'
  for (const size of [8191, 8192, 8193, 10002, 24000]) {
    const step = stream()
    step(prefix)
    const source = prefix + '~~~\n' + '文'.repeat(size - 4)
    assert.equal(step(source).reused, 1)
    const end = step(source + '\n~~~\n\n- [x] 完成')
    assert.equal(end.suffix[0].kind, 'code')
    assert.equal(end.suffix[0].value.length, size - 4)
  }
})
