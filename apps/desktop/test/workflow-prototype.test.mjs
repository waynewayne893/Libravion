import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const harness = fileURLToPath(new URL('../harness/', import.meta.url))
const src = fileURLToPath(new URL('../src/', import.meta.url))
const read = path => readFileSync(path, 'utf8')

const prototype = read(harness + 'workflow-prototype.tsx')
const entry = read(src + 'main.tsx')

test('the workflow prototype never reaches the shipped desktop bundle', () => {
  assert.doesNotMatch(entry, /workflow-prototype/)
  assert.doesNotMatch(entry, /harness\//)
  const shipped = read(src + 'Desktop.tsx')
  assert.doesNotMatch(shipped, /workflow-prototype/)
})

test('the prototype says on its own face that it is a design prototype', () => {
  assert.match(prototype, /设计原型/)
  assert.match(prototype, /尚未接入真实执行引擎/)
  assert.match(prototype, /静态样例/)
})

test('the prototype uses the design system instead of its own colours', () => {
  assert.match(prototype, /\.\.\/src\/design-tokens\.css/)
  assert.match(prototype, /\.\.\/src\/patterns\.css/)
  assert.doesNotMatch(prototype, /#[0-9a-fA-F]{3,8}\b/)
  for (const pattern of ['lr-page', 'lr-card', 'lr-status', 'lr-toolbar', 'lr-row', 'lr-detail']) {
    assert.ok(prototype.includes(pattern), 'pattern ' + pattern)
  }
})

test('the prototype shows every state a workflow node can be in', () => {
  for (const state of ['pending', 'running', 'waiting', 'done', 'failed', 'blocked']) {
    assert.ok(prototype.includes(state), 'node state ' + state)
  }
  for (const control of ['暂停', '继续', '停止', '重试失败节点', '批准', '拒绝']) {
    assert.ok(prototype.includes(control), 'control ' + control)
  }
})
