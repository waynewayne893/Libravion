// Synthetic negative controls and an independent replay of the fixed examples.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { chosen, pretty, sha256 } from '../harness/workflow-cases.mjs'
import { independentReview } from '../harness/workflow-review.mjs'
import { verify, verifyDelivery } from '../harness/workflow-verify.mjs'

function material(id, files) {
  const items = Object.entries(files).map(([name,excerpt]) => ({
    name,excerpt,bytes:Buffer.byteLength(excerpt),sha256:sha256(excerpt),
  }))
  return { sourceId:'produce',sourceAttempt:2, material:{
    acceptance:chosen(id).acceptance,files:items,diff:files['change.diff']?.trimEnd(),
  }}
}
for (const id of ['software','empirical','research']) {
  test('a selected ' + id + ' handoff supports replay and rejects mismatched bytes, attempts and conclusions', t => {
    const parent = realpathSync(tmpdir())
    const cwd = mkdtempSync(join(parent,'libravion-product-replay-'))
    t.after(() => {
      assert.equal(realpathSync(cwd),cwd)
      assert.equal(dirname(cwd),parent)
      rmSync(cwd,{recursive:true})
    })
    const files = {...chosen(id).files}
    if (id === 'empirical') files['result.json'] = pretty({rows:6,pairs:4,missing:['2025-04','2025-05'],meanExcessBps:8})
    const selected = material(id,files)
    const checked = independentReview(id,selected)
    const run = verify(id,files,checked,cwd)
    assert.match(run.handover,/产物已复验/)
    const summary = '# ' + chosen(id).goal + '\n\n　　' + run.handover + '\n'
    const delivery = summary + '\n　　范围限于本地固定样本和合成会话，真实厂商与本人验收待核。\n'
    verifyDelivery(id,run,delivery)
    assert.throws(() => verifyDelivery(id,run,summary))
    assert.throws(() => verifyDelivery(id,run,delivery + '额外结论。'))
    assert.throws(() => verifyDelivery(id,run,delivery.replace(chosen(id).goal,'其他任务')))
    assert.ok(selected.material.files.every(f => [...f.excerpt].length <= 1000))
    assert.throws(() => independentReview(id,{...selected,sourceAttempt:1}))
    const changed = structuredClone(selected)
    changed.material.files[0].excerpt += '!'
    assert.throws(() => independentReview(id,changed))
    const wrong = {...files}
    if (id === 'software') wrong['change.diff'] = wrong['change.diff'].replace('Number.isFinite','Boolean')
    if (id === 'empirical') wrong['result.json'] = wrong['result.json'].replace('Bps": 8','Bps": 7')
    if (id === 'research') wrong['argument.md'] = wrong['argument.md'].replace('因此该稿件进入','因此该稿件没有进入')
    assert.throws(() => independentReview(id,material(id,wrong)))
    assert.throws(() => verify(id,wrong,checked,cwd))
  })
}
