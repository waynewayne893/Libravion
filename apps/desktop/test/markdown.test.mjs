import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import katex from 'katex'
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

test('KaTeX rendering options enforce trust false, maxSize 10, maxExpand 1000, and safe error fallback', () => {
  const src = readFileSync(new URL('../src/Markdown.tsx', import.meta.url), 'utf8')
  assert.match(src, /trust:\s*false/)
  assert.match(src, /maxSize:\s*10/)
  assert.match(src, /maxExpand:\s*1000/)
  assert.match(src, /throwOnError:\s*false/)

  const options = { displayMode: false, throwOnError: false, strict: false, trust: false, maxSize: 10, maxExpand: 1000 }
  const hrefHtml = katex.renderToString('\\href{https://example.com}{click} \\url{https://example.com}', options)
  assert.equal(/<a\b/i.test(hrefHtml), false, 'trust:false must not emit anchor tags')
  assert.equal(/href=/i.test(hrefHtml), false, 'trust:false must not emit href attributes')

  const imgHtml = katex.renderToString('\\includegraphics{https://example.com/a.png}', options)
  assert.equal(/<img\b/i.test(imgHtml), false, 'trust:false must not emit img tags')

  const bombHtml = katex.renderToString('\\def\\a{\\a\\a}\\a', options)
  assert.match(bombHtml, /katex-error/, 'macro expansion bomb must stop at maxExpand and fall back safely')

  const ruleHtml = katex.renderToString('\\rule{999em}{999em}', options)
  assert.match(ruleHtml, /width="10em" height="10em"/, 'maxSize must clamp MathML rule dimensions to 10em')
  assert.match(ruleHtml, /border-right-width:10em;border-top-width:10em/, 'maxSize must clamp HTML rule dimensions to 10em')

  const badHtml = katex.renderToString('\\frac{1}{', options)
  assert.match(badHtml, /katex-error/, 'malformed TeX must render safe fallback without throwing')
  assert.match(badHtml, /\\frac\{1\}\{/, 'malformed TeX must keep original source text')

  const unknownHtml = katex.renderToString('\\nonexistentcommand{abc}', options)
  assert.match(unknownHtml, /nonexistentcommand/, 'unknown command must keep original source text')
})

test('display math preserves trailing prose on both single-line and multi-line closings', () => {
  const single = parseMarkdown('$$x=1$$ 因此保留这个结论。\n下一段')
  assert.deepEqual(single.map(b => b.kind), ['math', 'paragraph'])
  assert.equal(single[0].value, 'x=1')
  assert.equal(inlineText(single[1].children), '因此保留这个结论。\n下一段')

  const separated = parseMarkdown('$$x=1$$ 因此保留这个结论。\n\n下一段')
  assert.deepEqual(separated.map(b => b.kind), ['math', 'paragraph', 'paragraph'])
  assert.equal(separated[0].value, 'x=1')
  assert.equal(inlineText(separated[1].children), '因此保留这个结论。')
  assert.equal(inlineText(separated[2].children), '下一段')

  const multi = parseMarkdown('$$\na+b\n$$ 闭合后的正文')
  assert.deepEqual(multi.map(b => b.kind), ['math', 'paragraph'])
  assert.equal(multi[0].value, 'a+b')
  assert.equal(inlineText(multi[1].children), '闭合后的正文')

  const twoBlocks = parseMarkdown('$$a=1$$ 与 $$b=2$$')
  assert.equal(twoBlocks[0].kind, 'math')
  assert.equal(twoBlocks[0].value, 'a=1')
  assert.equal(twoBlocks[1].kind, 'paragraph')
  assert.equal(twoBlocks[1].children.some(i => i.kind === 'math' && i.value === 'b=2'), true)
  assert.match(inlineText(twoBlocks[1].children), /与 /)
})

test('unclosed display math stays readable text and never swallows following headings or prose', () => {
  const unclosed = parseMarkdown('$$\n未闭合公式\n## 风险提示\n正文')
  assert.equal(unclosed.some(b => b.kind === 'math'), false)
  assert.equal(unclosed[0].kind, 'paragraph')
  assert.match(inlineText(unclosed[0].children), /\$\$/)
  assert.match(inlineText(unclosed[0].children), /未闭合公式/)
  assert.equal(unclosed[1].kind, 'heading')
  assert.equal(unclosed[1].level, 2)
  assert.equal(inlineText(unclosed[1].children), '风险提示')
  assert.equal(unclosed[2].kind, 'paragraph')
  assert.equal(inlineText(unclosed[2].children), '正文')

  // Streaming progression: unclosed becomes math only once closing $$ arrives.
  const partial = parseMarkdown('$$\n\\sum_{i=1}^{n} x_i')
  assert.equal(partial.some(b => b.kind === 'math'), false)
  assert.match(inlineText(partial[0].children), /\\sum_\{i=1\}\^\{n\} x_i/)
  const completed = parseMarkdown('$$\n\\sum_{i=1}^{n} x_i\n$$')
  assert.deepEqual(completed.map(b => b.kind), ['math'])
  assert.equal(completed[0].value, '\\sum_{i=1}^{n} x_i')
})

test('a block formula immediately after a paragraph or list item is recognized', () => {
  const afterPara = parseMarkdown('普通段落\n$$\nx=1\n$$')
  assert.deepEqual(afterPara.map(b => b.kind), ['paragraph', 'math'])
  assert.equal(inlineText(afterPara[0].children), '普通段落')
  assert.equal(afterPara[1].value, 'x=1')

  const afterList = parseMarkdown('- 条件 A\n$$\ny=2\n$$')
  assert.deepEqual(afterList.map(b => b.kind), ['list', 'math'])
  assert.equal(afterList[1].value, 'y=2')
})

test('financial amounts, currencies, and ranges stay plain text while adjacent formulas parse', () => {
  const plainCases = [
    '价格 $5-$10 区间',
    '价格 $5，另一本$6',
    'Q1: $1.2B, Q2: $1.5B, Q3: $1.8B',
    'US$100–US$200',
    '($50) 到 ($80)',
    '成本$5、售价$8',
  ]
  for (const input of plainCases) {
    const blocks = parseMarkdown(input)
    assert.equal(blocks[0].children.some(i => i.kind === 'math'), false, `should not mathify: ${input}`)
    assert.equal(inlineText(blocks[0].children), input, `must preserve exact text: ${input}`)
  }

  const mixedRange = parseMarkdown('价格 $5-$10，公式 $x+1$')
  assert.equal(mixedRange[0].children.filter(i => i.kind === 'math').length, 1)
  assert.equal(mixedRange[0].children.find(i => i.kind === 'math').value, 'x+1')
  assert.match(inlineText(mixedRange[0].children), /价格 \$5-\$10，公式 /)

  const mixedComma = parseMarkdown('价格 $5，公式$x$')
  assert.equal(mixedComma[0].children.filter(i => i.kind === 'math').length, 1)
  assert.equal(mixedComma[0].children.find(i => i.kind === 'math').value, 'x')
  assert.match(inlineText(mixedComma[0].children), /价格 \$5，公式/)
})

test('mathematical modeling, tables, fenced code blocks, and escapes coexist cleanly', () => {
  const model = parseMarkdown([
    '贴现模型 $\\text{NPV} = \\sum \\frac{CF_t}{(1+r)^t}$，约束 $0 \\le p \\le 1$。',
    '',
    '$$',
    '\\begin{aligned}',
    '\\hat{\\beta} &= (X^\\top X)^{-1} X^\\top y',
    '\\end{aligned}',
    '$$',
    '',
    '| 指标 | 数值 |',
    '| --- | ---: |',
    '| 单价 | $5-$10 |',
    '| 斜率 | $\\beta_1$ |',
    '',
    '```tex',
    '$$',
    'literal $x$ inside code',
    '$$',
    '```',
    '',
    '转义 \\$100 与换行 \\\\ 标记保留。',
  ].join('\n'))
  assert.equal(model[0].kind, 'paragraph')
  assert.equal(model[0].children.filter(i => i.kind === 'math').length, 2)
  assert.equal(model[1].kind, 'math')
  assert.match(model[1].value, /\\begin\{aligned\}/)
  assert.equal(model[2].kind, 'table')
  assert.equal(model[2].rows[0][1].some(i => i.kind === 'math'), false)
  assert.equal(inlineText(model[2].rows[0][1]), '$5-$10')
  assert.equal(model[2].rows[1][1].some(i => i.kind === 'math' && i.value === '\\beta_1'), true)
  assert.equal(model[3].kind, 'code')
  assert.match(model[3].value, /\$\$/)
  assert.match(inlineText(model[4].children), /\$100/)
  assert.match(inlineText(model[4].children), /\\/)
})

test('syntax highlighting produces safe React token spans without raw HTML', async () => {
  const { highlightCode, resolveHighlightLanguage, supportedHighlightLanguages } = await loadDesktopModule('/src/markdownHighlight.ts')
  assert.equal(resolveHighlightLanguage('ts'), 'typescript')
  assert.equal(resolveHighlightLanguage('rs'), 'rust')
  assert.equal(resolveHighlightLanguage('unknown-lang-xyz'), null)
  assert.ok(supportedHighlightLanguages().length >= 15)

  const tsTokens = highlightCode('ts', 'const answer: number = 42')
  assert.ok(tsTokens.some(t => t.className === 'lr-tok-keyword' && t.text === 'const'))
  assert.ok(tsTokens.some(t => t.className === 'lr-tok-number' && t.text === '42'))

  const xssTokens = highlightCode('html', '<script>alert(1)</script>')
  assert.equal(xssTokens.map(t => t.text).join(''), '<script>alert(1)</script>')

  const fallbackTokens = highlightCode('nonexistent', 'plain text')
  assert.deepEqual(fallbackTokens, [{ text: 'plain text' }])

  const renderer = render('```rust\nfn main() { let x = 1; }\n```')
  const keywordSpans = renderer.root.findAll(node => node.type === 'span' && node.props.className === 'lr-tok-keyword')
  assert.ok(keywordSpans.length >= 2)
})
