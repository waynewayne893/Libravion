// The workspace surface, run end to end in a real browser.
//
// The studio harness page mounts the real Studio on stubbed IPC, but no gate
// drove it. That left three things without browser proof: the preview of
// every file type the workspace claims to open, the guard that keeps an
// attachment nobody quoted from being dropped, and the tab list coming back
// after a restart.
//
//   node harness/studio-workspace-check.mjs --out ../../reports/studio-workspace
//
// Every check is a number or a string read from the rendered page.

import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { deflateSync } from 'node:zlib'

const require = createRequire(import.meta.url)
require('../scripts/viteWindowsGuard.cjs')
const { createServer } = await import('vite')

const desktopRoot = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
const outFlag = args.indexOf('--out')
const outDir = outFlag >= 0 && args[outFlag + 1]
  ? path.resolve(args[outFlag + 1])
  : mkdtempSync(path.join(tmpdir(), 'libravion-studio-workspace-'))

function findBrowser() {
  if (process.env.LIBRAVION_CHECK_BROWSER && existsSync(process.env.LIBRAVION_CHECK_BROWSER)) {
    return process.env.LIBRAVION_CHECK_BROWSER
  }
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
  const found = candidates.find(p => existsSync(p))
  if (!found) throw new Error('No Chromium/Chrome/Edge browser found; set LIBRAVION_CHECK_BROWSER')
  return found
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.next = 1
    this.pending = new Map()
    this.listeners = new Map()
    ws.onmessage = ev => {
      const msg = JSON.parse(String(ev.data))
      if (msg.method && this.listeners.has(msg.method)) {
        for (const listener of this.listeners.get(msg.method)) listener(msg.params)
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      }
    }
  }
  static async connect(url) {
    const ws = new WebSocket(url)
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
    return new Cdp(ws)
  }
  send(method, params = {}, sessionId) {
    const id = this.next++
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify(payload))
    })
  }
}

async function launchBrowser() {
  const browserPath = findBrowser()
  const profile = mkdtempSync(path.join(tmpdir(), 'libravion-studio-workspace-'))
  const child = spawn(browserPath, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--force-device-scale-factor=1',
    '--window-size=1440,900', 'about:blank',
  ], { stdio: 'ignore' })
  const portFile = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100)
  if (!existsSync(portFile)) throw new Error('Browser did not open DevTools port')
  let lines = []
  for (let i = 0; i < 50; i++) {
    lines = readFileSync(portFile, 'utf8').split(/\r?\n/)
    if (lines.length >= 2 && lines[1]) break
    await sleep(100)
  }
  const client = await Cdp.connect('ws://127.0.0.1:' + lines[0] + lines[1])
  const stop = () => {
    try { client.ws.close() } catch {}
    child.kill()
    for (let i = 0; i < 50 && existsSync(profile); i++) {
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch {}
    }
  }
  return { client, stop }
}

// ---- the files the workspace claims to open --------------------------------

function makePdf(text) {
  const stream = 'BT /F1 18 Tf 24 120 Td (' + text + ') Tj ET'
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    '<</Length ' + Buffer.byteLength(stream) + '>>\nstream\n' + stream + '\nendstream',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ]
  let body = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body))
    body += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
  })
  const xref = Buffer.byteLength(body)
  body += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n'
  for (const offset of offsets) body += String(offset).padStart(10, '0') + ' 00000 n \n'
  body += 'trailer\n<</Size ' + (objects.length + 1) + '/Root 1 0 R>>\nstartxref\n' + xref + '\n%%EOF\n'
  return Buffer.from(body, 'latin1')
}

const docx = zipSync({
  'word/document.xml': Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body><w:p><w:r><w:t>Libravion 文档正文</w:t></w:r></w:p></w:body></w:document>', 'utf8'),
}, { level: 0 })

const xlsx = zipSync({
  'xl/sharedStrings.xml': Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">' +
    '<si><t>季度</t></si><si><t>收入</t></si></sst>', 'utf8'),
  'xl/worksheets/sheet1.xml': Buffer.from(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>一季度</t></is></c>' +
    '<c r="B2" t="inlineStr"><is><t>1200</t></is></c></row>' +
    '</sheetData></worksheet>', 'utf8'),
}, { level: 0 })

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

// A real 4x4 picture, so the image path is exercised with bytes a browser
// really accepts.
function makePng(width = 4, height = 4) {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head[8] = 8
  head[9] = 2
  const rows = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3)
    rows[row] = 0
    for (let x = 0; x < width; x++) {
      rows[row + 1 + x * 3] = 40 + x * 20
      rows[row + 2 + x * 3] = 90
      rows[row + 3 + x * 3] = 200 - y * 20
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const png = makePng()

const fixtures = [
  { name: 'notes.ts', type: 'text/plain', bytes: Buffer.from('export const answer = 42\n', 'utf8'), expect: 'notes.ts' },
  { name: 'table.csv', type: 'text/csv', bytes: Buffer.from('季度,收入\n一季度,1200\n', 'utf8'), expect: 'table.csv' },
  { name: 'report.pdf', type: 'application/pdf', bytes: makePdf('Libravion PDF preview'), expect: 'PDF' },
  { name: 'letter.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: docx, expect: 'Libravion 文档正文' },
  { name: 'sheet.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: xlsx, expect: '季度' },
  { name: 'shot.png', type: 'image/png', bytes: png, expect: null, image: true },
]

mkdirSync(outDir, { recursive: true })
const server = await createServer({
  root: desktopRoot,
  configLoader: 'native',
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
})
await server.listen()
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const { client, stop } = await launchBrowser()
const report = {
  generatedAt: new Date().toISOString(),
  engine: 'Chromium headless (CDP); NOT WKWebView, NOT WebView2',
  browser: (await client.send('Browser.getVersion')).product,
  node: process.version,
  platform: process.platform,
  checks: {},
  screenshots: [],
}

try {
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (m, p) => client.send(m, p, sessionId)
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  const evalJson = async expr => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (res.exceptionDetails) {
      console.error('EXPR>>>' + expr.slice(0, 400) + '<<<')
      throw new Error('Eval failed: ' + JSON.stringify(res.exceptionDetails))
    }
    return res.result.value
  }
  const snap = async name => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(path.join(outDir, name + '.png'), Buffer.from(data, 'base64'))
    report.screenshots.push(name + '.png')
  }

  const openStudio = async () => {
    await send('Page.navigate', { url: origin + '/harness/studio.html' })
    for (let i = 0; i < 80; i++) {
      try {
        if (await evalJson('Boolean(document.querySelector(".studio-agents"))')) return
      } catch (error) {
        if (!String(error).includes('navigated or closed')) throw error
      }
      await sleep(150)
    }
    throw new Error('the studio never appeared')
  }

  const attach = async (name, type, base64) => {
    await evalJson([
      '(() => {',
      '  const input = document.querySelector(\'input[type=file]\');',
      '  if (!input) return { ok: false, reason: \'no file input\' };',
      '  const bin = atob(' + JSON.stringify(base64) + ');',
      '  const bytes = new Uint8Array(bin.length);',
      '  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);',
      '  const transfer = new DataTransfer();',
      '  transfer.items.add(new File([bytes], ' + JSON.stringify(name) + ', { type: ' + JSON.stringify(type) + ' }));',
      '  input.files = transfer.files;',
      '  input.dispatchEvent(new Event(\'change\', { bubbles: true }));',
      '  return { ok: true };',
      '})()',
    ].join('\n'))
    await sleep(900)
  }

  const readPane = () => evalJson([
    '(() => {',
    '  const pane = document.querySelector(\'.studio-pane:not([hidden])\');',
    '  if (!pane) return { found: false };',
    '  const text = pane.innerText || \'\';',
    '  const image = pane.querySelector(\'img.studio-picture\');',
    '  const alert = pane.querySelector(\'[role=alert]\');',
    '  const tabs = [...document.querySelectorAll(\'.studio-tabs button\')].map(b => (b.innerText || \'\').trim());',
    '  return {',
    '    found: true,',
    '    text: text.slice(0, 600),',
    '    image: Boolean(image),',
    '    imageIsData: image ? image.src.startsWith(\'data:image/png\') : false,',
    '    table: Boolean(pane.querySelector(\'table\')),',
    '    alert: alert ? (alert.innerText || \'\') : null,',
    '    tabs,',
    '  };',
    '})()',
  ].join('\n'))

  await openStudio()

  // ---- the five agents share one state with the rest of the workbench ----
  await evalJson([
    '(() => {',
    '  const split = [...document.querySelectorAll("button")].find(b => (b.innerText || "").trim() === "分屏");',
    '  if (split) split.click();',
    '  return { switched: Boolean(split) };',
    '})()',
  ].join('\n'))
  await sleep(500)
  const launcher = await evalJson([
    '(() => {',
    '  const buttons = [...document.querySelectorAll(".studio-agents button")];',
    '  return buttons.map(b => ({',
    '    text: (b.innerText || "").trim(),',
    '    disabled: b.disabled,',
    '    title: b.getAttribute("title"),',
    '  }));',
    '})()',
  ].join('\n'))
  report.checks['launcher.agents'] = launcher
  assert.equal(launcher.length, 6, 'the launcher offers the five agents and the system terminal')
  const codexButton = launcher.find(button => button.text.includes('Codex'))
  const grokButton = launcher.find(button => button.text.includes('Grok'))
  assert.ok(codexButton && !codexButton.disabled, 'an agent the host allows can be started')
  assert.ok(grokButton && grokButton.disabled, 'an agent the host gated cannot be started')
  assert.ok(grokButton && grokButton.title && grokButton.title.includes('暂不可用'),
    'the closed one says why it is closed')
  await snap('launcher-shared-agent-state')

  // ---- the cloud receipts each say their own state ----------------------
  const opened = await evalJson([
    '(() => {',
    '  const cloud = [...document.querySelectorAll("button")].find(b => (b.innerText || "").trim() === "云端");',
    '  if (!cloud) return { opened: false };',
    '  cloud.click();',
    '  return { opened: true };',
    '})()',
  ].join('\n'))
  await sleep(1500)
  const receipts = await evalJson([
    '(() => {',
    '  const items = [...document.querySelectorAll(".studio-cloud-item")];',
    '  return items.map(item => {',
    '    const badge = item.querySelector(".studio-cloud-badge[data-status]");',
    '    const source = item.querySelector(".studio-cloud-source");',
    '    return {',
    '      status: badge ? badge.getAttribute("data-status") : null,',
    '      label: badge ? (badge.textContent || "").trim() : null,',
    '      source: source ? source.getAttribute("data-source") : null,',
    '      locked: item.classList.contains("locked"),',
    '      text: (item.innerText || "").slice(0, 120),',
    '    };',
    '  });',
    '})()',
  ].join('\n'))
  report.checks['cloud.receipts'] = { opened: opened.opened, receipts }
  assert.equal(opened.opened, true, 'the cloud view opens')
  assert.equal(receipts.length, 6, 'every receipt is on screen')
  const byStatus = Object.fromEntries(receipts.map(receipt => [receipt.status, receipt]))
  assert.equal(byStatus.accepted.label, '已受理', 'an accepted receipt says so')
  assert.equal(byStatus.running.label, '运行中', 'a running receipt says so')
  assert.equal(byStatus.succeeded.label, '已完成', 'a finished receipt says so')
  assert.equal(byStatus.submission_outcome_unknown.label, '提交结果未知（防重发已锁定）',
    'an unknown outcome is not a finished run')
  assert.equal(byStatus.failed.label, '失败', 'a failed receipt says so')
  assert.equal(byStatus.permission_denied.label, '权限不足', 'a denied receipt says so')
  assert.equal(byStatus.submission_outcome_unknown.locked, true, 'the unknown one cannot be sent again')
  assert.ok(receipts.every(receipt => receipt.source === 'local_receipt_store'),
    'every receipt says where it came from')
  await snap('cloud-receipt-states')

  // ---- 1. every file type the workspace claims to open --------------------
  const previews = {}
  for (const fixture of fixtures) {
    await attach(fixture.name, fixture.type, Buffer.from(fixture.bytes).toString('base64'))
    const pane = await readPane()
    previews[fixture.name] = pane
    report.checks['preview.' + fixture.name] = {
      found: pane.found, image: pane.image, table: pane.table, alert: pane.alert,
      text: pane.text,
    }
    assert.equal(pane.found, true, fixture.name + ': the preview panel appeared')
    assert.equal(pane.alert, null, fixture.name + ': the preview did not fail')
    if (fixture.image) {
      assert.equal(pane.image, true, fixture.name + ': the picture is shown')
      assert.equal(pane.imageIsData, true, fixture.name + ': the picture is the local file')
    } else {
      assert.ok(pane.text.includes(fixture.expect), fixture.name + ': the preview says what is inside')
    }
    await snap('preview-' + fixture.name.replace(/\W+/g, '-'))
  }

  // A file the workspace cannot read is refused with a reason, not a blank.
  await attach('broken.bin', 'application/octet-stream', Buffer.from([0x50, 0x00, 0x51]).toString('base64'))
  const refused = await readPane()
  report.checks['preview.broken.bin'] = { alert: refused.alert, text: refused.text }
  assert.ok(refused.alert && refused.alert.length > 0, 'an unreadable file is refused with a reason')
  assert.match(refused.alert, /暂不支持/, 'the reason says the format is not supported')

  // ---- 2. an attachment nobody quoted is not dropped without an answer ----
  await attach('kept.csv', 'text/csv', Buffer.from('a,b\n1,2\n', 'utf8').toString('base64'))
  const marked = await readPane()
  report.checks['guard.marked'] = { tabs: marked.tabs }
  assert.ok(marked.tabs.some(tab => tab.includes('kept.csv')), 'the tab is on screen')
  assert.ok(marked.tabs.some(tab => tab.includes('⇡')), 'a tab holding an unquoted file is marked')

  const closed = await evalJson([
    '(() => {',
    '  const buttons = [...document.querySelectorAll(\'.studio-tabs button[aria-label^="关闭 "]\')];',
    '  const target = buttons.find(b => (b.getAttribute(\'aria-label\') || \'\').includes(\'kept.csv\'));',
    '  if (!target) return { asked: false, reason: \'no close button\' };',
    '  target.click();',
    '  return { asked: true };',
    '})()',
  ].join('\n'))
  await sleep(400)
  const confirm = await evalJson([
    '(() => {',
    '  const dialog = document.querySelector(\'.studio-confirm\');',
    '  return { present: Boolean(dialog), text: dialog ? (dialog.innerText || \'\') : null };',
    '})()',
  ].join('\n'))
  report.checks['guard.confirm'] = { clicked: closed.asked, present: confirm.present, text: confirm.text }
  assert.equal(closed.asked, true, 'the close button was pressed')
  assert.equal(confirm.present, true, 'the tab asks before it goes')
  assert.ok(confirm.text && confirm.text.includes('kept.csv'), 'the question names the file')
  await snap('guard-unquoted-attachment')

  // ---- 3. the tab list comes back after a restart -------------------------
  await send('Page.reload', { ignoreCache: false })
  for (let i = 0; i < 80; i++) {
    try {
      if (await evalJson('Boolean(document.querySelector(\'.studio-tabs\'))')) break
    } catch (error) {
      if (!String(error).includes('navigated or closed')) throw error
    }
    await sleep(150)
  }
  await sleep(700)
  const restored = await evalJson([
    '(() => {',
    '  const tabs = [...document.querySelectorAll(\'.studio-tabs button\')].map(b => (b.innerText || \'\').trim());',
    '  const panes = [...document.querySelectorAll(\'.studio-pane\')].map(p => (p.innerText || \'\').trim());',
    '  return { tabs, panes, stored: Boolean(localStorage.getItem(\'libravion.studio.panels\')) };',
    '})()',
  ].join('\n'))
  report.checks['restart.tabs'] = restored
  assert.equal(restored.stored, true, 'the tab list was written down')
  assert.ok(restored.tabs.some(tab => tab.includes('kept.csv')), 'the tab came back')
  assert.ok(
    restored.panes.some(pane => pane.includes('待重开') || pane.includes('附件不会跨启动保留')),
    'the restored tab says what it still needs',
  )
  await snap('restart-restored-tabs')

  console.log('studio workspace: ' + report.screenshots.length + ' screenshots, every check passed')
  writeFileSync(path.join(outDir, 'studio-workspace-report.json'), JSON.stringify(report, null, 2))
} finally {
  await server.close()
  stop()
}
