// Independent offline calculation. Reads only the selected message from
// stdin. Never imports the producer or executes its code.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

function software(files, diff) {
  assert.equal(diff, files['change.diff'].trimEnd())
  const lines = diff.split('\n')
  assert.deepEqual(lines.slice(0, 4), ['diff --git a/mean.mjs b/mean.mjs', '--- a/mean.mjs', '+++ b/mean.mjs', '@@ -1,4 +1,4 @@'])
  const hunk = lines.slice(4)
  assert.ok(hunk.every(l => [' ', '+', '-'].includes(l[0])))
  const preimage = hunk.filter(l => !l.startsWith('+')).map(l => l.slice(1)).join('\n') + '\n'
  assert.equal(preimage, files['baseline.mjs'])
  assert.deepEqual(hunk.filter(l => l[0] !== ' '), [
    '-  const rows = values.filter(Boolean)', '+  const rows = values.filter(Number.isFinite)',
  ])
  assert.ok(preimage.includes('rows.length ? rows.reduce((sum, x) => sum + x, 0) / rows.length : null'))
  assert.match(files['regression.mjs'], /\[\[0, 4, null\], 2\]/)
  const example = [0, 4, null]
  const before = example.filter(Boolean)
  const after = example.filter(Number.isFinite)
  const average = values => values.reduce((s,n) => s+n, 0) / values.length
  assert.equal(average(before), 4)
  assert.equal(average(after), 2)
  return { conclusion:'差异只替换过滤条件。反例 [0,4,null] 的均值从 4 改为 2。仍须另行运行补丁测试。',
    before:4, after:2, changedLines:1 }
}

function empirical(files) {
  const [header,...rows] = files['sample.csv'].trimEnd().split('\n')
  assert.equal(header, 'month,fund_bps,benchmark_bps')
  const seen = new Set(), missing = []
  let fund = 0n, index = 0n, n = 0n
  for (const row of rows) {
    const [month, a, b, extra] = row.split(',')
    assert.equal(extra, undefined)
    assert.match(month, /^2025-0[1-6]$/)
    assert.ok(!seen.has(month))
    seen.add(month)
    if (a === '' || b === '') { missing.push(month); continue }
    assert.ok([a,b].every(x => /^-?\d+$/.test(x)))
    fund += BigInt(a)
    index += BigInt(b)
    n++
  }
  assert.equal(seen.size, 6)
  assert.ok(n > 0n)
  const value = JSON.parse(files['result.json'])
  assert.equal(value.rows, seen.size)
  assert.equal(value.pairs, Number(n))
  assert.deepEqual(value.missing, missing)
  assert.equal(BigInt(value.meanExcessBps) * n, fund - index)
  assert.ok(files['analysis.mjs'].includes('differences.push'))
  return { conclusion:'分别汇总基金和基准的完整月份，合计差 ' + (fund - index) + ' 基点，' +
    n + ' 组配对的月均差为 ' + value.meanExcessBps + ' 基点。只描述合成样本。',
    fundSum:Number(fund), benchmarkSum:Number(index), paired:Number(n), mean:value.meanExcessBps, missing }
}

function research(files) {
  const refs = files['sources.md']
  const proof = files['argument.md']
  assert.match(refs, /R1.*通过初审.*必须进入复核/)
  assert.match(refs, /R2.*自动复核或人工复核.*一项/)
  assert.match(refs, /R3.*均未进入自动复核/)
  assert.match(proof, /R1.*R2.*R3.*因此该稿件进入人工复核/)
  assert.match(proof, /删去 R3.*只接受自动复核/)
  const valuations = []
  for (let i = 0; i < 16; i++) {
    const [passed, review, auto, manual] = [8,4,2,1].map(bit => !!(i & bit))
    const firstTwo = (!passed || review) && (!review || auto || manual)
    const all = firstTwo && !auto
    const claim = !passed || manual
    valuations.push({ passed, review, auto, manual, firstTwo, all, claim })
  }
  const counterexamples = valuations.filter(r => r.all && !r.claim)
  const relaxed = valuations.filter(r => r.firstTwo && !r.claim)
  assert.equal(counterexamples.length, 0)
  assert.ok(valuations.some(r => r.all && r.passed))
  assert.equal(relaxed.length, 1)
  return { conclusion:'穷举 16 个真值组合，无满足三条规则却推翻结论的组合。删去 R3 后存在一例仅走自动复核的反例。',
    counterexamples, withoutThird:relaxed, valuations }
}

export function independentReview(id, selection) {
  assert.equal(selection.sourceId, 'produce')
  assert.equal(selection.sourceAttempt, 2)
  const {files, acceptance, diff} = selection.material
  assert.ok(acceptance.trim())
  const data = Object.create(null)
  const checksums = {}
  for (const {name,bytes,sha256,excerpt} of files) {
    assert.match(name, /^[a-z-]+\.(mjs|csv|json|md|diff)$/)
    assert.ok(!Object.hasOwn(data, name))
    assert.equal(typeof excerpt,'string')
    assert.equal(Buffer.byteLength(excerpt),bytes)
    assert.equal(createHash('sha256').update(excerpt).digest('hex'),sha256)
    data[name] = excerpt
    checksums[name] = sha256
  }
  const verify = { software, empirical, research }
  assert.ok(Object.hasOwn(verify,id))
  assert.equal(files.length, id === 'research' ? 2 : 3)
  if (id !== 'software') assert.equal(diff,undefined)
  return { synthetic:true, case:id, checksums, ...verify[id](data, diff) }
}

// The runner supplies the exact JSON-encoded handoff sent to the existing
// ACP transport fixture. Its acknowledgement is never a substantive review.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = JSON.parse(readFileSync(0,'utf8'))
  assert.ok(text.startsWith('【Libravion · 工作流任务 v1】\n'))
  assert.doesNotMatch(text,/SCOPE_LOCAL|PLAN_LOCAL|CORRECTION_LOCAL|PRODUCER_LOCAL|Hello world/)
  const body = JSON.parse(text.slice(text.indexOf('{')))
  assert.equal(body['任务'],'review')
  assert.equal(body['前置任务'].length,1)
  const input = body['前置任务'][0]
  assert.equal(input['来源节点'],'share')
  assert.equal(input['来源类型'],'human')
  assert.deepEqual(input['证据'],['worktree:synthetic'])
  const review = independentReview(process.argv[2],input['人工选定交接'])
  console.log(JSON.stringify({...review, promptDigest:createHash('sha256').update(text).digest('hex')}))
}
