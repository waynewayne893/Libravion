// Offline test data for inject_at. No ACP implementation, provider, IPC
// command or directory supplied by the task. Files are from the closed corpus.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { json } from 'node:stream/consumers'
import { execFileSync } from 'node:child_process'
import { chosen, pretty } from '../../harness/workflow-cases.mjs'

const entry = chosen(process.argv[2])
const text = await json(process.stdin)
assert.ok(text.startsWith('【Libravion · 工作流任务 v1】\n'))
assert.ok(!/PLAN_LOCAL|PRODUCER_LOCAL|REVIEW_LOCAL|Hello world/.test(text))
const body = JSON.parse(text.slice(text.indexOf('{')))
assert.equal(body['总目标'],entry.goal)
assert.equal(body['前置任务'].length,1)
const input = body['前置任务'][0]
const job = body['任务']
assert.equal(input['来源节点'],{plan:'scope',produce:'brief',deliver:'verify'}[job])
assert.equal(input['来源类型'],'human')
let reply
const write = (name,source) => writeFileSync(name,source,{ encoding:'utf8',flag:'wx' })
switch (job) {
  case 'plan':
    assert.equal(input['结果'],entry.scope + ' SCOPE_LOCAL')
    reply = entry.plan + '\nPLAN_LOCAL'
    break
  case 'produce': {
    assert.equal(input['结果'],entry.plan)
    assert.ok(body['人工上下文'].includes('CORRECTION_LOCAL'))
    for (const [name, source] of Object.entries(entry.files)) write(name,source)
    if (process.argv[2] === 'empirical') {
      // The only program executed is our fixed sample, never a response.
      const out = execFileSync(process.execPath,['analysis.mjs'],{ encoding:'utf8', timeout:10000 })
      write('result.json',pretty(JSON.parse(out)))
    }
    const diff = entry.files['change.diff']
    reply = entry.claim + (diff ? '\n' + diff : '\n') + 'PRODUCER_LOCAL'
    break
  }
  case 'deliver':
    assert.ok(!/SCOPE_LOCAL|CORRECTION_LOCAL|Agy OK/.test(text))
    assert.ok(input['结果'].startsWith('产物已复验'))
    assert.ok(!input['人工选定交接'])
    assert.deepEqual(input['人工选定引文'],[{sourceId:'produce',sourceAttempt:2,excerpt:entry.claim}])
    reply = '合成任务交付 · ' + entry.goal + '\n' + input['结果'] +
      '\n范围限于本地固定样本和合成会话，真实厂商与本人验收待核。'
    write('delivery.md','# ' + entry.goal + '\n\n　　' + reply.split('\n').slice(1).join('\n\n　　') + '\n')
    break
  default: throw new Error('unrecognized example')
}
console.log(JSON.stringify(reply))
