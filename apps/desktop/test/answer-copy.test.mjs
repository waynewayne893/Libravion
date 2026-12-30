import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadDesktopModule } from './componentHarness.mjs'

const { answerText } = await loadDesktopModule('/src/UnifiedSessionView.tsx')

test('an answer is copied as prose, with a formula as its source', () => {
  const text = answerText([
    { kind: 'text', value: '最小二乘的闭式解是 ' },
    { kind: 'formula', tex: '\\hat{\\beta} = (X^\\top X)^{-1}', display: false },
    { kind: 'text', value: '，其中 X 是设计矩阵。' },
  ])
  assert.equal(text, '最小二乘的闭式解是 $\\hat{\\beta} = (X^\\top X)^{-1}$，其中 X 是设计矩阵。')
})

test('a formula on its own line keeps its own lines', () => {
  const text = answerText([
    { kind: 'text', value: '前面' },
    { kind: 'formula', tex: 'x^2', display: true },
    { kind: 'text', value: '后面' },
  ])
  assert.match(text, /前面\n\n\$x\^2\$\n\n后面/)
})

test('a formula the reader cannot read keeps its place and loses nothing', () => {
  const text = answerText([
    { kind: 'text', value: '前面 ' },
    { kind: 'formula', tex: '', display: false },
    { kind: 'text', value: ' 后面' },
  ])
  assert.equal(text, '前面  后面')
})
