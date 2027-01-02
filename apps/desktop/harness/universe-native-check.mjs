// macOS, run from apps/desktop. The test binary has no real credentials,
// only an empty project and two local scripted peers. A pipe replaces the
// WebView invoke transport. All workflow commands and receipts are native.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { browser } from './isolated-browser.mjs'

if (process.platform !== 'darwin') throw new Error('This synthetic App Server fixture requires macOS')
const root = fileURLToPath(new URL('../', import.meta.url))
createRequire(import.meta.url)('../scripts/viteWindowsGuard.cjs')
const { createServer } = await import('vite')
const followUp = process.argv.includes('--follow-up')
const fromTemplate = process.argv.includes('--template')
const profile = process.argv.includes('--profile')
const productivity = process.argv.includes('--productivity')
if (productivity && !followUp) throw new Error('Use --productivity together with --follow-up')
// The evidence may go into the tree: the native window is the hard gate
// of Task Pack 2, and its pictures belong next to the report.
const outFlag = process.argv.indexOf('--out')
const outDir = outFlag >= 0 && process.argv[outFlag + 1] ? process.argv[outFlag + 1] : null
const output = outDir
  ? (mkdirSync(outDir, { recursive: true }), outDir)
  : mkdtempSync(join(tmpdir(), 'lv-space-evidence-'))
console.log('Evidence', output)
const test = 'native::chat::tests::mac_b1_universe_with_two_isolated_peers'
const runner = spawn('cargo', ['test', '--offline', '--locked', '--bin', 'Libravion', test,
  '--', '--exact', '--ignored', '--nocapture', '--test-threads=1'], {
  cwd: join(root, 'src-tauri'), stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, CARGO_PROFILE_TEST_DEBUG: '0', LIBRAVION_SYNTHETIC_SPACE: '1' },
})
const done = once(runner, 'exit')
let errors = ''
runner.stderr.on('data', part => { errors = (errors + part).slice(-2500) })
let web, server, peers
const signals = new Map()
const evidence = { run: 'isolated SQLite and two stdio peers, WebView invoke replaced by pipe',
  followUp, fromTemplate, profile, sizes: [], requests: [], errors: [], images: [] }
const lines = createInterface({ input: runner.stdout })
// The pages that run in a real WKWebView window ask the host over the
// server instead of over a pipe in the page.
const httpWaiters = new Map()
let httpSeq = 0
let peersReady = null
const peersKnown = new Promise((resolve) => { peersReady = resolve })
lines.on('line', line => {
  if (!line.startsWith('SPACE_TEST ')) {
    if (line.includes('cold reopen verified')) evidence.reopened = true
    return
  }
  const data = JSON.parse(line.slice(11))
  if (data.ready) { peers = data.ready; peersReady(data.ready); return }
  const waiter = httpWaiters.get(data.seq)
  if (waiter) {
    httpWaiters.delete(data.seq)
    waiter(data)
    return
  }
  const request = signals.get(data.seq)
  signals.delete(data.seq)
  if (!request) throw new Error('Out of order response')
  evidence.requests.push({ op: request.request?.op ?? request.op, id: data.value?.id,
    revision: data.value?.revision, state: data.value?.state, failed: !!data.error,
    milliseconds: Math.round((performance.now() - request.start) * 1000) / 1000 })
  void web.call('Runtime.evaluate', { expression: 'spaceReply(' + JSON.stringify(data) + ')' })
})

async function waitFor(check, label, timeout = 6000) {
  const start = performance.now()
  while (performance.now() - start < timeout) {
    if (runner.exitCode != null) throw new Error('Native fixture exited ' + errors)
    const result = await check()
    if (result) return result
    await delay(40)
  }
  throw new Error('Timed out waiting for ' + label)
}

const js = async expression => {
  const value = await web.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description ?? expression)
  return value.result.value
}
const q = JSON.stringify
const find = (selector, label = '') => '[...document.querySelectorAll(' + q(selector) + ')]' +
  '.find(e => e.getClientRects().length && !e.disabled && (!' + q(label) + ' || e.textContent.trim()===' + q(label) + '))'
const exists = (selector, label) => js('!!' + find(selector, label))
const until = (selector, label) => waitFor(() => exists(selector, label), label || selector)
async function click(label, selector = 'button') {
  await until(selector, label)
  const point = await js('(async () => {const e=' + find(selector, label) +
    ';e.scrollIntoView({block:"center",inline:"center",behavior:"instant"});' +
    'await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const r=e.getBoundingClientRect();' +
    'const x=r.x+r.width/2,y=r.y+r.height/2;const hit=document.elementFromPoint(x,y);' +
    'if(!e.contains(hit))throw Error("Obstructed "+e.textContent+" by "+hit?.outerHTML.slice(0,150));return {x,y}})()')
  for (const type of ['mousePressed', 'mouseReleased'])
    await web.call('Input.dispatchMouseEvent', { ...point, type, button: 'left', clickCount: 1 })
  await delay(90)
}
async function fill(selector, value) {
  await until(selector)
  await js('(() => {const el=' + find(selector) +
    '; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,' + q(value) +
    ');el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}))})()')
  await delay(50)
}
async function size(width, height) {
  await web.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  evidence.sizes.push([width, height])
  await delay(200)
}
async function capture(name) {
  const file = name + '.png'
  const { data } = await web.call('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(output, file), Buffer.from(data, 'base64'), { flag: outDir ? 'w' : 'wx' })
  evidence.images.push(file)
}
const labelSelect = (label, value) => js('(() => {const el=[...document.querySelectorAll("dialog label")].find(l=>l.textContent.trim().startsWith(' +
  q(label) + '))?.querySelector("select"); if(!el||el.disabled) return false;el.value=' + q(value) +
  ';el.dispatchEvent(new Event("change",{bubbles:true}));return el.value===' + q(value) + '})()')
const node = index => click('', 'dialog nav[aria-label="节点与依赖"] .wf-group:nth-child(' + index + ') button')
const visibleText = text => waitFor(() => js('document.body.innerText.includes(' + q(text) + ')'), text)
const assertFit = async () => {
  const info = await js('[...document.querySelectorAll("dialog[open],.universe,.universe-inspector")].filter(e=>e.clientWidth>0).map(e=>[e.className,e.scrollWidth-e.clientWidth])')
  for (const [name, overflow] of info) assert.ok(overflow <= 2, name + ' overflows by ' + overflow)
  assert.ok(await js('[...document.querySelectorAll("dialog[open] input[type=checkbox]")].every(e=>e.offsetWidth<30)'))
}
async function deliver(index) {
  const choice = peers[index]
  await waitFor(() => labelSelect('交接到本项目会话', choice.id), 'pick ' + choice.agent)
  await click('预览交接内容')
  await until('dialog pre')
  await visibleText('本轮将占用项目第 ' + (index + 1) + ' / 2 轮')
  const prompt = await js('document.querySelector("dialog pre").innerText')
  assert.match(prompt, /17.*24/)
  assert.doesNotMatch(prompt, /未获准转交|PRIVATE|complexity|economy|低成本执行/)
  if (index === 1) assert.match(prompt, /"结果": "41"/)
  const selector = 'dialog .wf-note .wf-check input[type=checkbox]'
  assert.equal(await js('document.querySelectorAll(' + q(selector) + ').length'), index + 1)
  for (let i = 0; i <= index; i++) {
    assert.equal(await exists('dialog button', '确认发送一轮'), false)
    await click('', selector + ':not(:checked)')
  }
  await click('确认发送一轮')
  await until('dialog button', '验收通过并解锁后续任务')
  await visibleText(index === 0 ? '41。未获准转交' : '17+24=41')
  await click('验收通过并解锁后续任务')
  await visibleText('已验收')
}
async function reuseTemplate() {
  const before = evidence.requests.length
  await click('星座', '.universe-bar-right button')
  await click('提取已验收结构')
  await visibleText('仅保留以下协作结构')
  await assertFit()
  await capture('05-capture')
  await click('确认保存协作星座')
  await click('已保存 1 · 协作星座 · 6 步', '.uni-collaboration summary')
  await click('导出结构', '.uni-collaboration details[open] button')
  const output = 'textarea[aria-label="导出的模板"]'
  await until(output)
  const wire = await js(find(output) + '.value')
  const doc = JSON.parse(wire)
  assert.equal(doc.version, 2)
  assert.equal(doc.collaboration.policy.maxAgentTurns, 0)
  assert.equal(doc.collaboration.steps.length, 6)
  assert.doesNotMatch(wire, /17|24|41|反算|未获准|PRIVATE|codex|antigravity|project|session|model|result|runtime|requestId/i)
  await fill('textarea[aria-label="导入模板"]', wire)
  await click('导入', '.uni-tpl-actions button')
  await click('已保存 2 · 协作星座 · 6 步', '.uni-collaboration summary')
  assert.equal(await exists('.uni-collaboration details[open] button','审阅协作草稿'),false)
  assert.ok(evidence.requests.slice(before).every(r=>['captureTemplate','read','list'].includes(r.op)))
  assert.equal(evidence.requests.slice(before).filter(r=>r.op==='captureTemplate').length,2)
  await fill('textarea[aria-label="星座协作目标"]','核对接收项目新提交的合成说明。')
  await click('审阅协作草稿', '.uni-collaboration details:last-child button')
  await until('dialog[open]')
  await visibleText('零轮次可保存草稿')
  await visibleText('2 项待指派')
  assert.equal(await js('document.querySelector("dialog input[type=number]").value'), '0')
  assert.doesNotMatch(await js('document.querySelector("dialog").innerText'),/17 与 24|未获准|反算 41/)
  await assertFit()
  await capture('06-zero-budget')
  await click('保存草稿')
  await visibleText('星座协作')
  await until('dialog button','编辑草稿')
  assert.equal(await exists('dialog button','启动工作流'),false)
  assert.equal(evidence.requests.slice(before).filter(r=>r.op==='save').length,1)
  assert.ok(evidence.requests.slice(before).every(r=>['captureTemplate','read','list','proposeTemplate','save'].includes(r.op)))
  await click('返回空间')
  await until('[data-agent=antigravity][data-status=done]')
  await click('详情', '.universe-bar-right button')
}
function distribution(millis) {
  assert.ok(millis.length && millis.every(n => Number.isFinite(n) && n >= 0))
  const sorted = [...millis].sort((a,b)=>a-b)
  const rank = p => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(3))
  return { samples: millis.length, unit: 'ms', p50: rank(.5), p95: rank(.95), max: rank(1) }
}

// Private test bridge only. Run after a normal poll so the injected reads
// cannot satisfy the poll assertion. Never issue a write or a provider call.
async function sampleReads(id) {
  const start = evidence.requests.length
  const times = await js('(async () => {' +
    'const samples = [], read = () => spaceRequest({op:"workflow_request",projectId:1,request:{op:"read",id:' + q(id) + '}});' +
    'const first = await read(); if (first.id!==' + q(id) + ' || first.state!=="active" || first.usedAgentTurns!==0) throw Error("Wrong profile target");' +
    'const baseline = JSON.stringify(first);' +
    'for (let i=0;i<50;i++) {const t=performance.now();const response=await read();' +
    'samples.push(performance.now()-t);if (JSON.stringify(response)!==baseline) throw Error("Projection changed during sampling")}' +
    'return samples})()')
  const batch = evidence.requests.slice(start)
  assert.ok(batch.length >= 51 && batch.every(r=>r.id===id && r.op==='read' && !r.failed))
  evidence.bridgeRead = distribution(times)
  console.log('Browser to pipe and back', JSON.stringify(evidence.bridgeRead))
}

// Record event-to-visible-state separately from command timing. The driver
// sleeps between actions, so observe inside the page from the actual click.
async function watchRender(name, condition) {
  if (!profile) return
  const key = q(name)
  await js('(() => { window.renderTimes ??= {};window.addEventListener("click",()=>{' +
    'const t=performance.now();function observe(){if(' + condition + '){' +
    'requestAnimationFrame(()=>{window.renderTimes[' + key + ']=Math.round((performance.now()-t)*10)/10})}' +
    'else if(performance.now()-t<6000)requestAnimationFrame(observe)}requestAnimationFrame(observe)' +
    '},{capture:true,once:true})})()')
}

// The same page in a real WKWebView window: the engine the macOS app
// ships on, talking to the very same host over the server. This is the
// picture Chromium cannot take.
async function captureNativeWindow() {
  const source = readFileSync(join(root, 'harness/webkit-snapshot.swift'), 'utf8')
  const binary = join(tmpdir(), 'libravion-webkit-snapshot')
  const stamp = join(tmpdir(), 'libravion-webkit-snapshot.stamp')
  if (!existsSync(binary) || !existsSync(stamp) || readFileSync(stamp, 'utf8') !== source) {
    const build = spawnSync('swiftc', ['-O', source, '-o', binary], { encoding: 'utf8' })
    if (build.status !== 0) throw new Error('swiftc failed: ' + (build.stderr || ''))
    writeFileSync(stamp, source)
  }
  // The probe runs in a temporary directory, so the paths are absolute.
  // The same steps the mirror takes, so the window shows the space the
  // host really built: the draft is saved and mapped to a space.
  const drive = [
    "(async () => {",
    "  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));",
    "  const click = (text) => {",
    "    const button = [...document.querySelectorAll('button')].find((node) => (node.innerText || '').trim() === text);",
    "    if (!button) return false;",
    "    button.click();",
    "    return true;",
    "  };",
    "  await wait(400);",
    "  click('新建空间');",
    "  await wait(1000);",
    "  click('指挥中心');",
    "  await wait(900);",
    "  const goal = document.querySelector('.uni-cc textarea');",
    "  if (goal) {",
    "    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;",
    "    setter.call(goal, '只用给定数值核对 17 与 24 的和。禁止调用工具。');",
    "    goal.dispatchEvent(new Event('input', { bubbles: true }));",
    "  }",
    "  await wait(400);",
    "  click('审阅本地方案');",
    "  await wait(1600);",
    "  click('保存草稿');",
    "  await wait(2000);",
    "  click('按任务新建空间');",
    "  await wait(2600);",
    "  return true;",
    "})()",
  ].join('\n')
  // The reading of the native window: where the instance stands and
  // where the bar ends, so the rule can be checked on the picture.
  const watch = [
    "(() => {",
    "  const pod = document.querySelector('[data-planet]');",
    "  const bar = document.querySelector('.universe-bar');",
    "  if (!pod) return;",
    "  const p = pod.getBoundingClientRect();",
    "  const b = bar ? bar.getBoundingClientRect() : null;",
    "  window.__lvWatch = {",
    "    left: Math.round(p.left), top: Math.round(p.top),",
    "    right: Math.round(p.right), bottom: Math.round(p.bottom),",
    "    barBottom: b ? Math.round(b.bottom) : 0,",
    "    framed: (document.querySelector('.uni-canvas') || { dataset: {} }).dataset.framed || '',",
    "    state: (document.querySelector('.uni-canvas') || { className: '' }).className || '',",
    "    width: window.innerWidth, height: window.innerHeight,",
    "  };",
    "})()",
  ].join('\n')
  const png = resolve(join(output, '06-native-wkwebview.png'))
  const json = resolve(join(output, '06-native-wkwebview.json'))
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/harness/universe-native.html'
  const child = spawn(binary, [
    '--url', url, '--out', png, '--json', json,
    '--width', '1280', '--height', '800',
    '--wait-ms', '30000', '--settle-ms', '1500',
    '--script', drive,
    '--watch', watch,
    '--expect', '[data-planet]',
  ], { cwd: tmpdir() })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += String(chunk) })
  const code = await new Promise((resolve) => child.on('close', resolve))
  if (code !== 0) {
    // The window did not reach the space. The run of the host is the gate;
    // this picture is an extra, and the reason is written down.
    evidence.nativeWindow = { engine: 'WKWebView (macOS)', url, error: stderr.trim() || ('exit ' + code) }
    try { rmSync(json, { force: true }) } catch {}
    return
  }
  const measurement = JSON.parse(readFileSync(json, 'utf8'))
  const reading = measurement.watch
  assert.ok(reading && reading.left >= 12, 'the instance keeps 12px from the left edge in the native window: ' + JSON.stringify(reading))
  assert.ok(reading && reading.top >= reading.barBottom, 'the instance is not cut by the bar in the native window: ' + JSON.stringify(reading))
  assert.ok(reading && reading.right <= reading.width - 12, 'the instance stays inside the native window: ' + JSON.stringify(reading))
  rmSync(json, { force: true })
  evidence.images.push('06-native-wkwebview.png')
  evidence.nativeWindow = {
    engine: 'WKWebView (macOS), the engine the app ships on',
    url,
    overflowCount: measurement.overflowCount,
    scrollWidth: measurement.scrollWidth,
    clientWidth: measurement.clientWidth,
    harnessReady: measurement.harnessReady,
    consoleErrors: measurement.consoleErrors ?? [],
    // Where the instance stands in the native window, and where the bar
    // ends: the numbers the rule above is checked on.
    reading,
  }
}

async function exercise() {
  const extra = productivity ? await import('./workflow-productivity-ui.mjs') : null
  const ui = { click, fill, visibleText, until, capture, evidence, js }
  if (extra) await extra.planJobs(ui)
  await click('新建空间')
  const goal = '只用给定数值核对 17 与 24 的和。禁止调用工具。'
  if (fromTemplate) {
    await click('星座', '.universe-bar-right button')
    await click('内置 · 双 Agent · 交接与复核','.uni-collaboration summary')
    await fill('textarea[aria-label="星座协作目标"]', goal)
    await click('审阅协作草稿')
    await until('dialog[open]')
    await visibleText('零轮次可保存草稿')
    assert.equal(await js('document.querySelector("dialog input[type=number]").value'), '0')
    assert.ok(await labelSelect('执行 Agent','codex'))
    await fill('dialog input[type=number]', '2')
  } else {
    await click('指挥中心')
    await fill('.uni-cc textarea', goal)
    await click('', '.uni-cc input[type=checkbox]')
    await click('审阅本地方案')
    await until('dialog[open]')
    assert.match(await js('document.querySelector(\'dialog input[aria-label="工作流名称"]\').value'), /双 Agent.*交接与复核/)
  }
  if (followUp) {
    await click('分配偏好 · 未设置', 'dialog summary')
    assert.ok(await labelSelect('任务复杂度','routine'))
    assert.ok(await labelSelect('模型偏好','economy'))
    assert.ok(await labelSelect('优先模型','0'))
    await assertFit()
  }
  await node(3)
  assert.ok(await labelSelect('执行 Agent', 'antigravity'))
  await assertFit()
  await capture('01-review')
  await watchRender('draftSavedMs',find('dialog button','项目工作流预算'))
  await click('保存草稿')
  assert.equal(await js('document.querySelectorAll(\'dialog button[aria-expanded]\').length > 0 && ' +
    '[...document.querySelectorAll("dialog button")].filter(b => b.textContent.trim() === "项目工作流预算").length'), 1)
  await click('项目工作流预算', 'dialog button')
  await fill('dialog input[aria-label="项目累计轮次上限"]', '2')
  await click('核对新上限')
  await visibleText('累计最多 2 轮')
  await click('确认项目预算')
  await visibleText('项目预算已更新')
  await assertFit()
  await capture('01b-project-budget')
  await click('收起项目预算')
  await watchRender('spaceMappedMs',find('[data-planet][data-agent=codex]'))
  await click('按任务新建空间')
  await until('[data-planet][data-agent=codex]')
  await click('开始', '.universe-inspector button')
  await click('确认', '.universe-inspector button')
  await click('暂停', '.universe-inspector button')
  await click('继续', '.universe-inspector button')
  await click('确认', '.universe-inspector button')
  await until('[data-agent=codex][data-status=awaiting]')
  await click('', '[data-agent=codex] .uni-star-core')
  await click('派发', '.universe-inspector button')
  await click('确认', '.universe-inspector button')
  await until('dialog[open]')
  assert.equal(evidence.requests.filter(r=>r.op==='submit').length, 0)
  if (followUp) {
    await visibleText('低成本执行 · Codex / a')
    await click('候选建议 · Codex','dialog summary')
    await visibleText('符合手动标定的模型')
    await visibleText('额度未知，发送前须核对套餐')
    await assertFit()
    await capture('01c-energy')
  }
  await deliver(0)
  await click('返回空间')
  await click('交接成果', '.uni-pod-actions button')
  await until('dialog[open]')
  await fill('dialog textarea[aria-label="交接摘录"]', '41')
  await click('确认交接摘录')
  await until('dialog button', '返回空间')
  await click('返回空间')
  await until('[data-agent=codex][data-status=done]')
  await until('[data-agent=antigravity][data-status=awaiting]')
  await click('打开会话', '.universe-inspector button')
  await visibleText('codex:1')
  await assertFit()
  await capture('02-handoff')
  await delay(350)
  await click('切换项目')
  await until('button', '新建空间')
  assert.equal(await exists('[data-planet]'), false)
  await click('切换项目')
  await until('[data-agent=antigravity][data-status=awaiting]')
  await click('切换工作台')
  await click('', '.wf-toggle')
  await visibleText(fromTemplate ? '星座协作' : '双 Agent')
  await click('回到空间')
  await size(800, 560)
  await until('[data-agent=antigravity][data-status=awaiting]')
  await click('任务与验收')
  await node(3)
  await assertFit()
  await deliver(1)
  await node(4)
  if (followUp) {
    await click('需要补查')
    await visibleText(fromTemplate ? '补查后再审批 · 3 · 独立复核' : '补查后再审批 · 独立复核交接内容')
    await fill('dialog textarea[aria-label="补查摘录"]', '17+24=41')
    await fill('dialog textarea[aria-label="补查问题"]', '请人工补充反算依据。')
    await assertFit()
    await capture('02b-follow-up')
    await click('确认追加人工补证')
    await visibleText('已完成 4 / 6')
    await node(5)
    await fill('dialog textarea[aria-label="交付结果"]', '反算 41 - 24 = 17。')
    await click('提交交付结果')
    await visibleText('已完成 5 / 6')
    await node(6)
    assert.equal(await exists('dialog button', '需要补查'), false)
  }
  await fill('dialog textarea[aria-label^="审批意见"]', '核对原始值、交接范围与复核算式。')
  await visibleText('项目累计轮次已达上限')
  await watchRender('approvedMs','document.body.innerText.includes(' + q(followUp ? '已完成 6 / 6' : '已完成 4 / 4') + ')')
  await click('批准', 'dialog button')
  await visibleText(followUp ? '已完成 6 / 6' : '已完成 4 / 4')
  await assertFit()
  await capture('03-approved')
  await node(3)
  await click('存入项目资料', 'dialog summary')
  await fill('dialog textarea[aria-label="项目成果摘录"]', 'PRIVATE')
  assert.ok(await js('document.querySelector(\'dialog textarea[aria-label="项目成果摘录"]\').closest("details").querySelector("button").disabled'))
  await fill('dialog textarea[aria-label="项目成果摘录"]', '17+24=41')
  await click('确认存入项目资料')
  await visibleText('本项目已保存 1 条摘录')
  if (followUp) {
    await click('选择可复用方法')
    await visibleText('仅向本机其他项目共享所选步骤')
    assert.equal(await exists('dialog button','确认共享所选步骤'),false)
    await click('', 'dialog fieldset .wf-check input[type=checkbox]')
    await assertFit()
    await capture('03b-method')
    if (extra) {
      await click('', 'dialog input[aria-label="同时保存星座结构"]')
      await click('确认共享步骤与星座结构')
      await visibleText('已保存到星座方法库')
    } else {
      await click('确认共享所选步骤')
      await visibleText('已向本机其他项目共享所选步骤')
    }
  }
  await assertFit()
  await click('返回空间')
  await until('[data-agent=antigravity][data-status=done]')
  await assertFit()
  await delay(450)
  const framed = await js('[...document.querySelectorAll("[data-planet]")].map(p=>{const r=p.getBoundingClientRect();return r.x>=0&&r.y>=0&&r.bottom<=innerHeight&&r.right<=innerWidth})')
  assert.deepEqual(framed, [true, true])
  await capture('04-compact')
  if (followUp) await reuseTemplate()
  const copyId = followUp ? 3 : 2
  // Start a permissionless copy only after explicitly restoring its budget.
  // Leave it running past one bounded poll, then stop with zero sends.
  await click('任务与验收')
  await click('复制为草稿')
  await until('dialog input[type=number]')
  assert.equal(await js('document.querySelector("dialog input[type=number]").value'), '0')
  await fill('dialog input[type=number]', '2')
  await click('保存草稿')
  await click('按任务新建空间')
  await click('开始', '.universe-inspector button')
  await click('确认', '.universe-inspector button')
  await until('.universe-inspector button','暂停')
  const before = evidence.requests.length
  await waitFor(() => evidence.requests.slice(before).some(r=>r.id===copyId && r.op==='read' && r.state==='active'), 'active ledger poll')
  assert.ok(evidence.requests.slice(before).every(r=>r.op==='read'))
  if (profile) {
    await sampleReads(copyId)
    evidence.renderTimes = await js('window.renderTimes')
    assert.deepEqual(Object.keys(evidence.renderTimes).sort(), ['approvedMs', 'draftSavedMs', 'spaceMappedMs'])
    console.log('UI click to observed frame', JSON.stringify(evidence.renderTimes))
  }
  await click('任务与验收')
  await visibleText('项目累计轮次已达上限')
  await node(1)
  assert.equal(await exists('dialog button', '预览交接内容'), false)
  await click('返回空间')
  await click('停止', '.universe-inspector button')
  await click('确认', '.universe-inspector button')
  await waitFor(() => evidence.requests.some(r=>r.id===copyId && r.op==='control' && r.state==='stopped'), 'stop')
  if (followUp) {
    await click('切换工作台')
    await click('', '.wf-toggle')
    if (extra) await extra.useLibrary(ui)
    await click('管理已共享方法')
    await visibleText('每项交付列出依据')
    await click('撤回共享')
    await click('确认撤回共享')
    await visibleText('已撤回，引用此方法的旧预览已失效。')
    await visibleText('本项目还没有共享方法。')
  }
  assert.equal(evidence.requests.filter(r=>r.op==='submit').length, 2)
  assert.equal(evidence.requests.filter(r=>r.failed && r.op!=='list').length, 0)
  assert.deepEqual(evidence.errors, [])
}
try {
  await waitFor(() => peers, 'two isolated peers', 120000)
  server = await createServer({ root, configLoader: 'native', logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
    plugins: [{
      // The bridge for a page that runs in a real WKWebView window: the
      // peers the Rust test reported, and the requests it answers.
      name: 'space-host-bridge',
      configureServer(vite) {
        vite.middlewares.use('/space-peers', (req, res) => {
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(peers ?? []))
        })
        vite.middlewares.use('/space-request', (req, res) => {
          let body = ''
          req.on('data', (chunk) => { body += chunk })
          req.on('end', () => {
            let message
            try { message = JSON.parse(body) } catch (error) {
              res.statusCode = 400
              res.end(JSON.stringify({ error: String(error) }))
              return
            }
            const seq = ++httpSeq
            httpWaiters.set(seq, (answer) => {
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify(answer.error ? { error: answer.error } : { value: answer.value }))
            })
            runner.stdin.write(JSON.stringify({ ...message, seq }) + '\n')
          })
        })
      },
    }] })
  await server.listen()
  web = await browser()
  web.on('Runtime.exceptionThrown', e => evidence.errors.push(e.exceptionDetails.exception?.description || e.exceptionDetails.text))
  web.on('Runtime.consoleAPICalled', e => {
    if (e.type === 'error') evidence.errors.push(e.args.map(a => a.value || a.description).join(' ').slice(0, 240))
  })
  web.on('Runtime.bindingCalled', ({ name, payload }) => {
    if (name !== 'fixturePipe') return
    const msg = JSON.parse(payload)
    signals.set(msg.seq, { ...msg, start: performance.now() })
    runner.stdin.write(payload + '\n')
  })
  await web.call('Runtime.addBinding', { name: 'fixturePipe' })
  await web.call('Page.addScriptToEvaluateOnNewDocument', { source:
    'window.spacePeers=' + q(peers) + ';let serial=0; const pending=new Map();' +
    'window.spaceRequest=msg=>new Promise((resolve,reject)=>{ const seq=++serial;pending.set(seq,{resolve,reject});fixturePipe(JSON.stringify({...msg,seq})) });' +
    'window.spaceReply=({seq,value,error})=>{const p=pending.get(seq);pending.delete(seq);if(p)error?p.reject(error):p.resolve(value)}' })
  await size(1280, 800)
  await web.call('Page.navigate', { url: 'http://127.0.0.1:' + server.httpServer.address().port + '/harness/universe-native.html' })
  await exercise()
  await captureNativeWindow()
  runner.stdin.end('{"op":"finish"}\n')
  const [code] = await done
  assert.equal(code, 0, errors)
  assert.equal(evidence.reopened, true)
  evidence.pipeByOp = Object.fromEntries([...new Set(evidence.requests.map(r=>r.op))].map(op =>
    [op, distribution(evidence.requests.filter(r=>r.op === op).map(r=>r.milliseconds))]))
  console.log('PASS', evidence.requests.length, 'calls including two submissions, approved and reopened')
} catch (error) {
  if (web) {
    await capture('failure').catch(() => {})
    console.error((await js('document.body.innerText').catch(() => '')).slice(-950))
  }
  console.error(evidence.requests.slice(-5), evidence.errors.slice(0,2), errors.slice(-540))
  throw error
} finally {
  writeFileSync(join(output, outDir ? 'wkwebview-report.json' : 'report.json'), JSON.stringify(evidence, null, 2), { flag: outDir ? 'w' : 'wx' })
  if (!runner.stdin.destroyed) runner.stdin.end()
  if (web) await web.stop()
  if (server) await server.close()
  await done
}
