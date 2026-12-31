import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closeGuard, unreferencedFiles } from '../src/studio/model.ts'

function file(name) {
  return { name, webkitRelativePath: name }
}

function attachmentPanel(files) {
  return { id: 1, title: '附件', kind: 'attachment', project: null, files }
}

test('an attachment that never reached the draft is not dropped without an answer', () => {
  const panel = attachmentPanel([file('a.csv'), file('b.csv')])
  assert.deepEqual(unreferencedFiles(panel, undefined), ['a.csv', 'b.csv'])
  assert.equal(closeGuard(panel, { live: false, dirty: false }), 'unreferenced')
  assert.equal(
    closeGuard(panel, { live: false, dirty: false, referenced: new Set(['a.csv']) }),
    'unreferenced',
    'one quoted file does not clear the other',
  )
  assert.equal(
    closeGuard(panel, { live: false, dirty: false, referenced: new Set(['a.csv', 'b.csv']) }),
    null,
    'every file reached the draft, the tab may close',
  )
})

test('a running terminal and unsaved edits still hold their own reason', () => {
  const panel = attachmentPanel([file('a.csv')])
  assert.equal(closeGuard(panel, { live: true, dirty: true }), 'live')
  assert.equal(closeGuard(panel, { live: false, dirty: true }), 'dirty')
})

test('other kinds of tab are not guarded by the attachment rule', () => {
  const terminal = { id: 2, title: '终端', kind: 'terminal', project: null }
  const document = { id: 3, title: 'a.ts', kind: 'file', project: null }
  assert.deepEqual(unreferencedFiles(terminal), [])
  assert.deepEqual(unreferencedFiles(document), [])
  assert.equal(closeGuard(terminal, { live: false, dirty: false }), null)
  assert.equal(closeGuard(document, { live: false, dirty: false }), null)
})
