import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, closeComponentServer, loadDesktopModule, React, TestRenderer, textOf } from './componentHarness.mjs'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let copied = null
const clipboard = { writeText: async value => { copied = value } }
if (!globalThis.navigator) globalThis.navigator = { clipboard }
else {
  try { Object.defineProperty(globalThis.navigator, 'clipboard', { value: clipboard, configurable: true }) }
  catch { globalThis.navigator.clipboard = clipboard }
}

const { parseMarkdown, inlineText } = await loadDesktopModule('/src/markdownParser.ts')
const { Markdown } = await loadDesktopModule('/src/Markdown.tsx')

const render = value => {
  let renderer
  act(() => {
    renderer = TestRenderer.create(React.createElement(Markdown, { value }))
  })
  return renderer
}

test('a fenced block keeps its code and its language', () => {
  const blocks = parseMarkdown('前面\n\n\`\`\`ts\nconst a = 1\n\`\`\`\n后面')
  assert.equal(blocks.length, 3)
  assert.equal(blocks[1].kind, 'code')
  assert.equal(blocks[1].lang, 'ts')
  assert.equal(blocks[1].value, 'const a = 1')
})

test('an answer that is still arriving keeps the open fence as a code block', () => {
  const blocks = parseMarkdown('\`\`\`python\nprint(1')
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].kind, 'code')
  assert.equal(blocks[0].value, 'print(1')
})

test('inline code, emphasis and strike are read', () => {
  const blocks = parseMarkdown('a `code` b **strong** c *soft* d ~~gone~~')
  assert.equal(blocks[0].kind, 'paragraph')
  const kinds = blocks[0].children.map(item => item.kind)
  assert.ok(kinds.includes('code'))
  assert.ok(kinds.includes('strong'))
  assert.ok(kinds.includes('em'))
  assert.ok(kinds.includes('strike'))
})

test('only http and https links become links', () => {
  const safe = parseMarkdown('[docs](https://example.com/x)')
  const link = safe[0].children.find(item => item.kind === 'link')
  assert.equal(link.href, 'https://example.com/x')
  const unsafe = parseMarkdown('[click](javascript:alert(1))')
  assert.equal(unsafe[0].children.some(item => item.kind === 'link'), false)
  assert.match(inlineText(unsafe[0].children), /javascript:alert\(1\)/)
})

test('a backslash escapes punctuation only, so a formula keeps its commands', () => {
  const blocks = parseMarkdown('公式 $\\hat{\\beta} = X^\\top y$ 与转义 \\*文字\\*')
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].kind, 'paragraph')
  const text = inlineText(blocks[0].children)
  assert.match(text, /\\hat\{\\beta\} = X\^\\top y/)
  assert.match(text, /\*文字\*/)
})

test('a formula stands alone as a block and sits inline in a sentence', () => {
  const blocks = parseMarkdown('行内 $a^2 + b^2 = c^2$ 结束。\n\n$$\n\\sum_{i=1}^{n} x_i\n$$\n')
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].kind, 'paragraph')
  const inline = blocks[0].children.find(item => item.kind === 'math')
  assert.equal(inline.value, 'a^2 + b^2 = c^2')
  assert.equal(blocks[1].kind, 'math')
  assert.equal(blocks[1].value, '\\sum_{i=1}^{n} x_i')
})

test('a price is not a formula', () => {
  const blocks = parseMarkdown('这本书 $5，另一本 $6。')
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].children.some(item => item.kind === 'math'), false)
  assert.match(inlineText(blocks[0].children), /\$5/)
})

test('an escaped dollar stays a dollar and the formula next to it still parses', () => {
  const blocks = parseMarkdown('价格 \\$5 与公式 $x$')
  assert.equal(blocks[0].children.filter(item => item.kind === 'math').length, 1)
  assert.equal(blocks[0].children.find(item => item.kind === 'math').value, 'x')
  assert.match(inlineText(blocks[0].children), /\$5/)
})

test('a table keeps its header, its rows and its alignment', () => {
  const blocks = parseMarkdown('| 名称 | 值 |\n| --- | ---: |\n| a | 1 |')
  const table = blocks[0]
  assert.equal(table.kind, 'table')
  assert.equal(table.header.length, 2)
  assert.equal(table.rows.length, 1)
  assert.equal(table.align[1], 'right')
})

test('lists, task items and quotes are read', () => {
  const blocks = parseMarkdown('- 第一项\n- [x] 完成\n- [ ] 未完成\n\n1. 有序')
  const list = blocks[0]
  assert.equal(list.kind, 'list')
  assert.equal(list.ordered, false)
  assert.equal(list.items.length, 3)
  assert.equal(list.items[1].checked, true)
  assert.equal(list.items[2].checked, false)
  const ordered = blocks[1]
  assert.equal(ordered.ordered, true)
  const quote = parseMarkdown('> 引用一句')[0]
  assert.equal(quote.kind, 'quote')
})

test('a heading in an answer never takes the page heading level', () => {
  const renderer = render('# 标题')
  const headings = renderer.root.findAll(node => node.type === 'h1' || node.type === 'h2')
  assert.equal(headings.length, 0)
  const h3 = renderer.root.findAll(node => node.type === 'h3')
  assert.equal(h3.length, 1)
})

test('the answer text can never inject markup', () => {
  const renderer = render('<script>alert(1)</script> and <img src=x onerror=alert(1)>')
  const html = renderer.root.findAllByType('script')
  assert.equal(html.length, 0)
  assert.match(textOf(renderer.root), /<script>alert\(1\)<\/script>/)
})

test('a code block offers a copy action that copies the code', async () => {
  copied = null
  const renderer = render('\`\`\`\nline one\nline two\n\`\`\`')
  const button = renderer.root.findAll(node => node.type === 'button')[0]
  assert.ok(button)
  await act(async () => { await button.props.onClick() })
  assert.equal(copied, 'line one\nline two')
})

test('a table renders a real table with a header row', () => {
  const renderer = render('| a | b |\n| --- | --- |\n| 1 | 2 |')
  const table = renderer.root.findAll(node => node.type === 'table')
  assert.equal(table.length, 1)
  const header = renderer.root.findAll(node => node.type === 'th')
  assert.equal(header.length, 2)
  const cells = renderer.root.findAll(node => node.type === 'td')
  assert.equal(cells.length, 2)
})

test('plain prose still renders as one paragraph', () => {
  const renderer = render('只有一句话。')
  const paragraphs = renderer.root.findAll(node => node.type === 'p')
  assert.equal(paragraphs.length, 1)
  assert.match(textOf(renderer.root), /只有一句话。/)
})

test('a quote that quotes itself for thousands of lines keeps its words', () => {
  const blocks = parseMarkdown('> '.repeat(8000) + 'text')
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].kind, 'quote')
  let node = blocks[0]
  while (node.kind === 'quote') node = node.blocks[0]
  assert.equal(node.kind, 'paragraph')
  assert.match(inlineText(node.children), /text/)
})

test('the nesting of a quote stops instead of walking the stack', () => {
  const blocks = parseMarkdown('> '.repeat(200) + 'text')
  let node = blocks[0]
  let depth = 0
  while (node && node.kind === 'quote') {
    depth += 1
    node = node.blocks[0]
  }
  assert.ok(depth > 1 && depth <= 32, 'the nesting stops at a depth a reader can follow: ' + depth)
  assert.equal(depth, 32)
  assert.equal(node.kind, 'paragraph')
  assert.match(inlineText(node.children), /text/)
})

test('a quote inside a quote is still read as a quote', () => {
  const blocks = parseMarkdown('> > > text')
  assert.equal(blocks[0].kind, 'quote')
  assert.equal(blocks[0].blocks[0].kind, 'quote')
  assert.equal(blocks[0].blocks[0].blocks[0].kind, 'quote')
  assert.equal(blocks[0].blocks[0].blocks[0].blocks[0].kind, 'paragraph')
})

test('an answer with a deep quote still renders in the conversation', () => {
  const renderer = render('> '.repeat(8000) + 'text')
  assert.match(textOf(renderer.root), /text/)
})
