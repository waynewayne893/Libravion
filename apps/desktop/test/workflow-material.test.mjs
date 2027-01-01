import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { inspectFile, originalLines, selectedText, validMaterial, validSelection, verifyFile } from '../src/workflow/material.ts'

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

test('a selected range maps to the original occurrence across mixed line endings and UTF-16 offsets', async () => {
  const original = '🙂未选\r\n甲\n乙\r保留\r\n甲\r\n乙\r\n未选'
  const value = original.replace(/\r\n?/g,'\n')
  const field = { value,selectionStart:value.lastIndexOf('甲'),selectionEnd:value.lastIndexOf('乙') + 1 }
  const excerpt = selectedText(original,field)
  assert.equal(excerpt,'甲\r\n乙')
  const file = new File([original],'sample.txt')
  const { reference } = await inspectFile(file)
  assert.ok(await verifyFile(file,{...reference,excerpt}))
  assert.equal(selectedText('X' + original,field),'')
  assert.equal(selectedText(original,{ ...field,selectionStart:0,selectionEnd:1 }),'')
  assert.equal(originalLines(original,'乙\n保留\n甲'),'乙\r保留\r\n甲')
  assert.equal(originalLines(original,'乙\n外加文字'),'乙\n外加文字')
  const ambiguous = '甲\r\n乙\n甲\r乙'
  assert.equal(originalLines(ambiguous,'甲\n乙'),'甲\n乙')
  assert.equal(ambiguous.includes(originalLines(ambiguous,'甲\n乙')),false)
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
