// Reproduce the three local workflow journeys, or inspect an existing export.
// A directory selected with --verify is data only. We never run programs or
// use path names from it. All replay commands execute fixed corpus bytes.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cases, chosen, filesFor, pretty, sha256 } from './workflow-cases.mjs'
import { independentReview } from './workflow-review.mjs'
import { verify, verifyDelivery, verifyJourney } from './workflow-verify.mjs'

const projects = Object.keys(cases)
const native = fileURLToPath(new URL('../src-tauri/',import.meta.url))
const write = (dir,name,text) => writeFileSync(join(dir,name),text,{flag:'wx',mode:0o600})
const names = id => [...filesFor(id),'review.json','verification.json','delivery.md']
const manifest = 'SHA256SUMS'

function checkedText(dir,name) {
  const path = join(dir,name)
  const info = lstatSync(path)
  assert.ok(info.isFile() && info.size > 0 && info.size <= 128 * 1024, 'expected a bounded file ' + name)
  const bytes = readFileSync(path)
  const text = bytes.toString('utf8')
  assert.ok(Buffer.from(text).equals(bytes))
  return text
}

function validate(id,{receipt:r,files}) {
  const input = chosen(id)
  assert.deepEqual(Object.keys(r).sort(),[
    'acceptance','attempts','boundaries','case','coldReopens','events','goal','handoff','outstanding',
    'plan','projection','publicationCount','recovery','rejectionReason','reuse','review','revision',
    'scope','state','synthetic','trace','usedAgentTurns','verificationCitations',
  ])
  assert.equal(r.case,id)
  assert.equal(r.synthetic,true)
  assert.deepEqual(r.boundaries, {codex:'synthetic turn rows',acp:'local DSH and Antigravity fixture acknowledgements',
    review:'separate offline computation',human:'simulated',liveProviderRequests:0})
  const published = r.trace.at(-1)?.label.match(/^已确认保存成果摘录 · produce · 第 2 次 · 资料 ([a-f0-9]{8})$/)
  assert.ok(published,'missing publication for the accepted attempt')
  assert.deepEqual(r.projection,{validated:49,mapped:32,previews:5,
    origin:{entryPrefix:published[1],version:1,sourceId:'produce',attempt:2,targetId:'inspect',mode:'full',turns:0},
    verified:['approval','canvasRejection','citations','files','inputSources','locked','published','reassigned','rejected','reused','shared','timeline']})
  for (const key of ['scope','goal','plan','acceptance']) assert.equal(r[key],input[key])
  assert.equal(r.state,'done')
  assert.equal(r.coldReopens,2)
  assert.equal(r.usedAgentTurns,5)
  assert.equal(r.outstanding,0)
  assert.equal(r.publicationCount,1)
  assert.deepEqual(r.reuse,{edition:1,nodes:9,state:'draft',turns:0})
  assert.deepEqual(r.attempts.map(x => [x.node,x.attempt,x.agent,x.outcome]),[
    ['plan',1,'codex','done'],['produce',1,'deepseek-harness','done'],['produce',2,'codex','done'],
    ['review',1,'antigravity','done'],['deliver',1,'codex','done'],
  ])
  assert.equal(new Set(r.attempts.map(a => a.requestDigest)).size,5)
  assert.ok(r.attempts.every(a => /^[a-f0-9]{64}$/.test(a.requestDigest)))
  assert.deepEqual(r.recovery,{state:'unknown',unknown:1,allowed:['reconcile'],
    requestDigest:r.attempts[1].requestDigest,resumed:'active',reassigned:'codex'})
  for (const attempt of r.attempts) {
    assert.deepEqual(Object.keys(attempt).sort(),['agent','attempt','node','outcome','requestDigest'])
  }
  assert.deepEqual(Object.keys(files).sort(),names(id).sort())
  assert.doesNotMatch(JSON.stringify({files,r}), /_LOCAL|private-session|private-runtime/)
  const selected = Object.fromEntries(filesFor(id).map(name => [name,files[name]]))
  const attached = filesFor(id).map(name => ({ name,bytes:Buffer.byteLength(files[name]),sha256:sha256(files[name]) }))
  assert.deepEqual(r.handoff,attached)
  assert.deepEqual(r.verificationCitations,[{sourceId:'produce',sourceAttempt:2,excerptDigest:sha256(input.claim)}])
  const audit = readJson(files['review.json'])
  const {promptDigest,...report} = audit
  assert.match(promptDigest,/^[a-f0-9]{64}$/)
  verifyJourney(r,promptDigest)
  assert.deepEqual(report,independentReview(id,{sourceId:'produce',sourceAttempt:2,material:{
    files:attached.map(f => ({...f,excerpt:files[f.name]})), acceptance:r.acceptance, diff:files['change.diff']?.trimEnd(),
  }}))
  const parent = realpathSync(tmpdir())
  const scratch = mkdtempSync(join(parent,'libravion-recheck-'))
  try {
    const result = verify(id,selected,audit,scratch)
    assert.deepEqual(readJson(files['verification.json']),result)
    verifyDelivery(id,result,files['delivery.md'])
    console.log(id, result.summary, '·', r.events, 'events ·', r.projection.validated, 'checked responses')
  } finally {
    assert.equal(dirname(realpathSync(scratch)),parent)
    assert.ok(basename(scratch).startsWith('libravion-recheck-'))
    rmSync(scratch,{recursive:true})
  }
}

const readme = [
  '# Libravion · 三类生产力任务（合成数据验证）','',
  '　　[软件补丁](software/change.diff) · [金融样本及结果](empirical/result.json) · [研究论证](research/argument.md)','',
  '　　每个目录中的 delivery.md 是交付说明，review.json 是独立程序的复核，verification.json 是产物实跑结果，receipt.json 是工作流回执。五轮中包括一次被驳回的首轮执行。请求结束与人工验收分别记录。verificationCitations 保存汇总前选定的执行引文摘要和来源轮次。复核侧的本地收件回执不能用作复核结论。','',
  '　　projection 按原序重放 49 份合成命令响应，核对前端、工作流、Universe 投影和关键组件。原流程的 47 条事件按账本序号回看。用尽 5 轮后，同项目另一份零轮次草稿核对摘录来源，origin 记录原节点、尝试、目标节点、条目前缀与版本。界面核对完整条目标识，导出只保留与事件对照的前缀。画布驳回检查使用两次实际读取的响应，核对原请求、原因和持久化决定。它不证明安装版已经接入。','',
  '　　仅使用合成样本、模拟人工操作、Codex 测试账本和本地 ACP 程序。回执里的 Agent 名称只标识被测试的接口。复算由单独脚本完成。未发起真实厂商请求，未验证真实订阅计费。','',
  '　　如有另行留存的 SHA256SUMS 摘要，可在复验命令末尾加 --digest 和 64 位摘要值。仅有同目录校验和时可以查错，无法证明来源身份或防止整套替换。','',
  '　　在 source.json 对应的源码根目录，用 node apps/desktop/harness/workflow-productivity-check.mjs --verify 后接本目录路径，复验校验和、每次请求的事件顺序、人工决定、文件及结果。去掉 --verify 和路径可从头重跑三套任务。需要 Node、Git 与项目已缓存的 Rust 依赖。','',
].join('\n')

function contents(root) {
  const paths = ['README.md','source.json',...projects.flatMap(id =>
    [...names(id),'receipt.json'].map(name => id + '/' + name))]
  // Inspect exactly the bytes checked against the list, even if the
  // directory changes during verification.
  return Object.fromEntries(paths.sort().map(name => [name,checkedText(root,name)]))
}

function checksums(files) {
  return Object.entries(files).map(([name,text]) => sha256(text) + '  ' + name + '\n').join('')
}

function readJson(text) {
  const value = JSON.parse(text)
  assert.equal(pretty(value),text,'expected a single, canonical JSON document')
  return value
}

function replay(path, expectedDigest) {
  const root = realpathSync(path)
  assert.deepEqual(readdirSync(root).sort(),['README.md','source.json',manifest,...projects].sort())
  for (const id of projects) {
    const dir = join(root,id)
    assert.ok(lstatSync(dir).isDirectory())
    assert.deepEqual(readdirSync(dir).sort(),[...names(id),'receipt.json'].sort())
  }
  const list = checkedText(root,manifest)
  if (expectedDigest !== undefined) {
    assert.match(expectedDigest,/^[a-f0-9]{64}$/)
    assert.equal(sha256(list),expectedDigest,'the supplied manifest digest does not match')
  }
  const snapshot = contents(root)
  assert.equal(list,checksums(snapshot),'file integrity mismatch')
  assert.equal(snapshot['README.md'],readme,'unexpected evidence notice')
  const source = readJson(snapshot['source.json'])
  assert.deepEqual(Object.keys(source).sort(),['dirty','generatedUtc','revision','synthetic'])
  assert.equal(new Date(source.generatedUtc).toISOString(),source.generatedUtc)
  assert.match(source.revision,/^[0-9a-f]{40}$/)
  assert.equal(source.synthetic,true)
  assert.equal(typeof source.dirty,'boolean')
  for (const id of projects) {
    const files = Object.fromEntries(names(id).map(n => [n,snapshot[id + '/' + n]]))
    validate(id,{files,receipt:readJson(snapshot[id + '/receipt.json'])})
  }
  console.log('Validated synthetic files',root)
  console.log('SHA256SUMS digest',sha256(list))
}

function generate(parent) {
  const git = (...args) => execFileSync('git',args,{cwd:native,encoding:'utf8'}).trim()
  const revision = git('rev-parse','HEAD')
  const changed = () => Boolean(git('status','--porcelain','--untracked-files=normal','--','..'))
  const dirty = changed()
  const result = spawnSync('cargo',['test','--offline','--locked','--bin','Libravion','workflow::tests::scenarios::',
    '--','--nocapture','--test-threads=1'],{
    cwd:native, encoding:'utf8', maxBuffer:8*1024*1024,
    env:{...process.env,CARGO_PROFILE_TEST_DEBUG:'0',LIBRAVION_EXPORT_SYNTHETIC_PRODUCTS:'1'},
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr.slice(-2100) + result.stdout.slice(-850))
  assert.equal(git('rev-parse','HEAD'),revision)
  assert.equal(changed(),dirty)
  const records = result.stdout.split(/\r?\n/).filter(line => line.startsWith('PRODUCTIVITY_RESULT '))
    .map(line => JSON.parse(line.slice('PRODUCTIVITY_RESULT '.length)))
  assert.deepEqual(records.map(r => r.receipt.case).sort(),projects.slice().sort())
  const root = mkdtempSync(join(realpathSync(parent),'libravion-productivity-'))
  write(root,'source.json',pretty({synthetic:true,revision,dirty,generatedUtc:new Date().toISOString()}))
  for (const {receipt, files} of records) {
    const id = receipt.case
    const dir = join(root,id)
    mkdirSync(dir,{mode:0o700})
    for (const name of names(id)) write(dir,name,files[name])
    write(dir,'receipt.json',pretty(receipt))
  }
  write(root,'README.md',readme)
  write(root,manifest,checksums(contents(root)))
  replay(root)
}

const args = process.argv.slice(2)
if (args.length === 0) generate(tmpdir())
else if (args.length === 2 && args[0] === '--out-parent') generate(args[1])
else if (args.length === 2 && args[0] === '--verify') replay(args[1])
else if (args.length === 4 && args[0] === '--verify' && args[2] === '--digest') replay(args[1],args[3])
else throw new Error('Use --out-parent <existing directory> or --verify <evidence directory> [--digest <sha256>]')
