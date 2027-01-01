import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { inspectFile, validMaterial, validSelection, verifyFile } from '../src/workflow/material.ts'

test('reselecting the same file checks the exact bytes and excerpt, with no path or body in the reference', async () => {
  const data = '字段,结果\r\n甲,41\r\n未选行,私有内容\r\n'
  const original = new File([data], '样本 01.csv')
  const { reference, preview } = await inspectFile(original)
  assert.equal(preview, data)
  assert.deepEqual(reference, { name:'样本 01.csv', bytes:Buffer.byteLength(data),
    sha256:createHash('sha256').update(data).digest('hex') })
  const selected = { ...reference, excerpt:'甲,41' }
  assert.ok(await verifyFile(original, selected))
  assert.equal(await verifyFile(new File([data.replace('41','42')], reference.name), selected), false)
  assert.equal(await verifyFile(new File([data],'other.csv'), selected), false)
  assert.equal(await verifyFile(original, { ...selected, excerpt:'甲,42' }), false)
  const material = { acceptance:'核对变动', files:[selected], diff:'@@ -1 +1 @@\n-40\n+41' }
  const packet = { sourceId:'work', sourceAttempt:1, material }
  assert.ok(validSelection(packet))
  assert.ok(validMaterial(material, '结果\n' + material.diff))
  assert.equal(validMaterial(material, '另一个版本'), false)
  assert.doesNotMatch(JSON.stringify(packet), /私有内容|未选行/)
  for (const altered of [
    { ...selected, path:'/tmp/hidden' }, { ...selected, sha256:'?' }, { ...selected, bytes:0 },
    { ...selected, name:'..' }, { ...selected, name:'folder/a.csv' }, { ...selected, name:'ab\u202ecd' },
  ]) assert.equal(validMaterial({ ...material, files:[altered] }), false)
  assert.equal(validMaterial({ ...material, files:[selected, selected] }), false)
  assert.equal(validSelection({ ...packet, sourceAttempt:0 }), false)
  assert.equal(validSelection({ ...packet, grant:true }), false)
})

test('unreadable, changed or oversized input cannot provide a file proof', async () => {
  assert.equal((await inspectFile(new File([new Uint8Array([255,0,254])], 'binary.dat'))).preview, '')
  assert.equal((await inspectFile(new File(['a'.repeat(131073)], 'large.txt'))).preview, '')
  assert.equal((await inspectFile(new File(['<analysis>internal</analysis>'], 'unsafe.txt'))).preview, '')
  for (const name of ['.env','../ab','C:\\file','/file',' a.csv']) {
    await assert.rejects(inspectFile(new File(['data'], name)))
  }
  await assert.rejects(inspectFile({ name:'file.txt', size:1, arrayBuffer:async () => new ArrayBuffer(0) }))
  let touched = false
  await assert.rejects(inspectFile({ name:'large.txt', size:16777217, arrayBuffer:async () => { touched = true } }))
  assert.equal(touched, false)
})
