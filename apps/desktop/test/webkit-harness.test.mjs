import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The native WebKit harness must stay a dev tool: it measures and photographs
// the product frontend in the engine the macOS app renders in.

const swift = readFileSync(fileURLToPath(new URL('../harness/webkit-snapshot.swift', import.meta.url)), 'utf8')
const matrix = readFileSync(fileURLToPath(new URL('../harness/webkit-matrix.mjs', import.meta.url)), 'utf8')
const entry = readFileSync(fileURLToPath(new URL('../src/main.tsx', import.meta.url)), 'utf8')

test('the native snapshot is taken by the engine itself, not by screen recording', () => {
  assert.match(swift, /takeSnapshot/, 'the picture comes from WebKit')
  assert.doesNotMatch(swift, /screencapture/, 'the tool never asks for screen recording permission')
})

test('the native snapshot waits for the page to announce its own readiness', () => {
  assert.match(swift, /harnessReady/)
  assert.match(swift, /didFinish/)
  assert.match(swift, /the page did not load in time/, 'a page that never loads must fail, not park the run')
})

test('the native matrix measures overflow and fails on it', () => {
  assert.match(matrix, /overflowCount/)
  assert.match(matrix, /scrollWidth > state\.clientWidth/)
  assert.match(matrix, /harnessReady !== '1'/)
})

test('the native matrix never blocks the server that serves the page', () => {
  assert.doesNotMatch(matrix, /spawnSync\(binary/, 'a blocking child process starves the page server')
  assert.match(matrix, /await shoot\(/)
})

test('the native harness never reaches the shipped bundle', () => {
  assert.doesNotMatch(entry, /webkit/)
})
