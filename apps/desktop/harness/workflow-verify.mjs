// Verify handoff bytes in a new directory. Only the checked-in, fixed
// examples from workflow-cases may be executed. No provider content runs.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { json } from 'node:stream/consumers'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { chosen, filesFor, sha256 } from './workflow-cases.mjs'

const write = (dir,name,data) => writeFileSync(join(dir,name),data,{flag:'wx'})
const options = cwd => ({ cwd, timeout:15000, encoding:'utf8', env:{
  PATH:process.env.PATH, ...(process.platform === 'win32' && { SystemRoot:process.env.SystemRoot }),
  GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:process.platform === 'win32' ? 'NUL' : '/dev/null',
} })
const node = (cwd, name) => JSON.parse(execFileSync(process.execPath,[name],options(cwd)))

function checkPatch(cwd, files) {
  write(cwd,'mean.mjs', files['baseline.mjs'])
  write(cwd,'regression.mjs', files['regression.mjs'])
  const old = spawnSync(process.execPath,['regression.mjs'],options(cwd))
  assert.equal(old.status,1)
  assert.match(old.stderr,/ERR_ASSERTION/)
  const apply = (...flags) => execFileSync('git',['apply','--no-index','--whitespace=error-all',...flags,'-'],
    {...options(cwd),input:files['change.diff']})
  apply('--check')
  apply()
  const result = node(cwd,'regression.mjs')
  assert.equal(result.passed,6)
  apply('--reverse','--check')
  apply('--reverse')
  assert.equal(readFileSync(join(cwd,'mean.mjs'),'utf8'),files['baseline.mjs'])
  return { baselineFailed:true, passed:result.passed, reversed:true,
    summary:'复现旧版失败，应用 change.diff 后 6 个用例通过，反向应用后与基线逐字节一致。' }
}

function checkSample(cwd, files, review) {
  write(cwd,'sample.csv',files['sample.csv'])
  write(cwd,'analysis.mjs',files['analysis.mjs'])
  const computed = node(cwd,'analysis.mjs')
  assert.deepEqual(computed,JSON.parse(files['result.json']))
  assert.deepEqual(computed,{ rows:6, pairs:4, missing:['2025-04','2025-05'], meanExcessBps:8 })
  assert.deepEqual(computed.missing,review.missing)
  assert.equal(computed.pairs,review.paired)
  assert.equal(computed.meanExcessBps,review.mean)
  assert.equal(review.fundSum-review.benchmarkSum,computed.pairs*computed.meanExcessBps)
  const empty = join(cwd,'no-pairs')
  mkdirSync(empty)
  write(empty,'sample.csv','month,fund_bps,benchmark_bps\n2025-04,,5\n')
  write(empty,'analysis.mjs',files['analysis.mjs'])
  assert.equal(node(empty,'analysis.mjs').meanExcessBps,null)
  return { ...computed, emptySampleIsNull:true,
    summary:'6 个月有 4 组完整配对。剔除 4 月和 5 月，保留 2 月零收益。月均超额收益为 8 基点，空配对返回缺失值。' }
}

function checkArgument(review) {
  const rows = review.valuations
  assert.equal(rows.length,16)
  assert.equal(new Set(rows.map(r => [r.passed,r.review,r.auto,r.manual].join('/'))).size,16)
  for (const row of rows) {
    assert.ok([row.passed,row.review,row.auto,row.manual].every(b => typeof b === 'boolean'))
    const excluded = (row.passed && !row.review) || (row.review && !row.auto && !row.manual)
    assert.equal(row.firstTwo,!excluded)
    assert.equal(row.all,!(excluded || row.auto))
    assert.equal(row.claim,!(row.passed && !row.manual))
    if (row.all && row.passed) assert.equal(row.manual,true)
  }
  const exceptions = rows.filter(r => r.firstTwo && !r.claim)
  assert.deepEqual(exceptions,review.withoutThird)
  assert.equal(exceptions.length,1)
  assert.equal(exceptions[0].auto,true)
  return { valuations:rows.length, counterexamples:rows.filter(r => r.all && !r.claim).length, relaxed:exceptions.length,
    summary:'16 个真值组合均已核对，三条规则下无反例。去除 R3 后恰有 1 个反例。结论限于给定命题。' }
}

export function verify(id, files, review, cwd) {
  const entry = chosen(id)
  assert.equal(review.case,id)
  assert.equal(review.synthetic,true)
  assert.deepEqual(Object.keys(files).sort(),filesFor(id).sort())
  assert.deepEqual(Object.keys(review.checksums).sort(),filesFor(id).sort())
  for (const [name,text] of Object.entries(files)) {
    if (name !== 'result.json') assert.equal(text,entry.files[name])
    assert.equal(sha256(text),review.checksums[name])
  }
  const result = id === 'software' ? checkPatch(cwd,files) :
    id === 'empirical' ? checkSample(cwd,files,review) : checkArgument(review)
  return { synthetic:true, ...result,
    handover:'产物已复验。' + result.summary + ' 文件清单为 ' + [...filesFor(id),'review.json','verification.json'].join('、') + '。' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , operation, id] = process.argv
  if (operation === 'input') {
    const {goal,scope,plan,claim,acceptance} = chosen(id)
    console.log(JSON.stringify({ goal,scope,plan,claim,acceptance,files:filesFor(id) }))
  } else {
    assert.equal(operation,'verify')
    const {files,review} = await json(process.stdin)
    console.log(JSON.stringify(verify(id,files,review,process.cwd())))
  }
}
