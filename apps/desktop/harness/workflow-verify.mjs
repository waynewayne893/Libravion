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

// This fixture always takes the same recovery path. Check the order across
// nodes as well as the five distinct requests. A provider completion for
// produce #1 must remain visible alongside the human's negative decision.
export function verifyJourney(r, promptDigest, receiptVersion, localFiles) {
  const reason = '只有摘要，未交付约定的可复验产物。'
  assert.ok([1,2,3].includes(receiptVersion))
  if (receiptVersion >= 3) assert.equal(localFiles?.length,2)
  else assert.equal(localFiles,undefined)
  assert.equal(r.rejectionReason, reason)
  assert.equal(r.events, r.trace.length)
  const [plan, initial, retry, review, deliver] = r.attempts
  assert.deepEqual(r.review, {requestDigest:review.requestDigest, promptDigest})

  // Check the event that actually occurred, including who was assigned at
  // that save. The dispatcher and the human can disagree about success.
  const event = (label, state, node = null, attempt = 0, agent = null, request = null) => ({
    label, state, node, attempt, agent,
    requestDigest:request?.requestDigest ?? null,
    accepted:request && state === 'done' ? true : null,
    rejectionReason:label === '人工驳回 Agent 成果' ? reason : null,
  })
  const waiting = id => event('依赖已满足','waiting',id)
  const ready = job => event('依赖已满足','waiting',job.node,job.attempt-1,job.agent)
  const human = (id,label='人工完成') => event(label,'done',id,1)
  const turn = (job,label,state) => event(label,state,job.node,job.attempt,job.agent,job)
  const start = job => turn(job,'登记本轮请求，已确认核对前置交付','running')
  const reply = job => turn(job,'已收到回复，待人工验收。验收前不会解锁后续任务。','submitted')
  const accept = job => turn(job,'人工验收 Agent 成果','done')
  const pause = event('已核对，请手动继续','paused')
  const resume = event('继续工作流','active')
  let seq = 0, revision = 0
  function save(...rows) {
    ++revision
    for (const {agent,...entry} of rows) {
      ++seq
      // Older exports did not include either column. Never infer a missing
      // actor or accept mixed schemas inside a versioned evidence set.
      const extra = receiptVersion >= 2 ? {agent, revision} : {}
      assert.deepEqual(r.trace[seq-1],{seq,...entry,...extra},'inconsistent workflow event ' + seq)
    }
  }
  const finish = (job,next) => {
    save(start(job))
    save(reply(job))
    save(accept(job),waiting(next))
  }

  save(event('保存草稿','draft'))
  save(event('启动工作流','active'),waiting('scope'))
  save(human('scope'),ready(plan))
  finish(plan,'brief')
  save(human('brief','人工确认交接摘录 · plan · 第 1 次'),ready(initial))
  save(start(initial))
  save(turn(initial,'尚无完全匹配的终态回执，请在关联会话中核对。切勿重新派发。','unknown'),
    event('有任务待核对，已暂停派发','unknown'))
  save(reply(initial),pause)
  save(resume)
  save(turn(initial,'人工驳回 Agent 成果','failed'),event('任务未通过，已暂停派发','failed'))
  save(turn(initial,'人工修订任务上下文','failed'))
  save(event('人工指定 Agent','failed','produce',1,retry.agent),
    event('人工指定 · 本地排序第 1 · 近期回复 1，未通过 0，运行 0，待核对 0。实际费用未知，发送前复核。','failed','produce',1,retry.agent))
  save(event('安排重试','pending','produce',1,retry.agent),pause)
  save(resume,ready(retry))
  finish(retry,'share')
  save(human('share','人工确认交接摘录 · produce · 第 2 次'),ready(review))
  save(event('已暂停新任务，已在运行的任务继续','paused'))
  save(resume)
  finish(review,'verify')
  save({...human('verify'),...(localFiles && {localFiles})},ready(deliver))
  finish(deliver,'accept')
  save(human('accept','人工批准'),event('全部节点完成','done'))
  save(event('已确认保存成果摘录 · produce · 第 2 次 · 资料 '+r.projection.origin.entryPrefix,'done'))
  assert.equal(seq,r.trace.length)
  assert.equal(revision,r.revision,'inconsistent final workflow revision')
}

export function verifyDelivery(id, result, text) {
  assert.equal(text, '# ' + chosen(id).goal + '\n\n　　' + result.handover +
    '\n\n　　范围限于本地固定样本和合成会话，真实厂商与本人验收待核。\n')
}

export function verify(id, files, review, cwd, receiptVersion = 3) {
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
  // Reproduce older, explicitly listed filenames only for their original
  // receipts. New summaries list only material selected for handoff.
  const selected = receiptVersion < 3 ? [...filesFor(id),'review.json','verification.json'] : filesFor(id)
  return { synthetic:true, ...result,
    handover:'产物已复验。' + result.summary + ' 文件清单为 ' + selected.join('、') + '。' }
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
