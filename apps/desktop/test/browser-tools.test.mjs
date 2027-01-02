import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeComponentServer, loadDesktopModule, buttonByText, textOf, React, TestRenderer, act } from './componentHarness.mjs'

globalThis.window = globalThis
const BrowserModule = await loadDesktopModule('/src/studio/Browser.tsx')
const { Browser } = BrowserModule
const types = await loadDesktopModule('/src/studio/Browser/types.ts')
after(closeComponentServer)

const fixtureRoot = new URL('../src-tauri/src/studio/browser/fixtures/', import.meta.url)

async function tick(ms = 8) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}

test('mainline tool types keep session, page, permission and result fields', () => {
  assert.equal(types.BROWSER_TOOL_PERMISSION.read, 'observe')
  assert.equal(types.BROWSER_TOOL_PERMISSION.click, 'side-effect')
  assert.equal(types.BROWSER_TOOL_PERMISSION.input, 'side-effect')
  assert.equal(types.BROWSER_TOOL_PERMISSION.navigate, 'outbound')
  assert.equal(types.BROWSER_TOOL_PERMISSION.pause, 'control')
  assert.equal(types.BROWSER_TOOL_PERMISSION.resume, 'control')
})

test('Browser keeps panel binding and exposes pause, takeover and explicit resume', async () => {
  const calls = []
  let binding = {
    sessionId: 'panel-3', panelId: 3, pageId: 'page-1', generation: 1, epoch: 1, control: 'agent',
  }
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(command, args) {
      calls.push([command, args])
      assert.equal(command, 'browser_control')
      if (args.action === 'status' || args.action === 'open' || args.action === 'focus') {
        if (args.action === 'focus') binding = { ...binding, control: 'human', epoch: binding.epoch + 1 }
        return args.action === 'status' ? JSON.stringify(binding) : ''
      }
      if (args.action === 'pause') {
        binding = { ...binding, control: 'paused', epoch: binding.epoch + 1 }
        return JSON.stringify(binding)
      }
      if (args.action === 'resume') {
        binding = { ...binding, control: 'agent', epoch: binding.epoch + 1 }
        return JSON.stringify(binding)
      }
      if (args.action === 'link') return 'https://example.com/'
      return ''
    },
  }
  let tree
  await act(async () => {
    tree = TestRenderer.create(React.createElement(Browser, {
      panel: { id: 3, title: '浏览器', kind: 'web', project: null, url: 'https://example.com/' },
      reference() {},
    }))
  })
  await tick()
  const root = tree.root
  assert.match(textOf(root), /会话 panel-3/)
  await act(async () => {
    root.findByType('form').props.onSubmit({ preventDefault() {} })
    await new Promise(resolve => setTimeout(resolve, 8))
  })
  await act(async () => { buttonByText(root, '立即暂停').props.onClick() })
  await tick()
  assert.match(textOf(root), /已暂停/)
  await act(async () => { buttonByText(root, '接管窗口').props.onClick() })
  await tick()
  assert.match(textOf(root), /Human/)
  await act(async () => { buttonByText(root, '显式恢复').props.onClick() })
  await tick()
  assert.equal(calls.some(([, args]) => args.action === 'pause' && args.session === 'panel-3'), true)
  assert.equal(calls.some(([, args]) => args.action === 'resume' && args.id === 3), true)
  await act(async () => tree.unmount())
})

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

async function serveFixtures() {
  const server = createServer(async (req, res) => {
    const path = req.url === '/synthetic/next.html' ? 'next.html' : 'index.html'
    const html = await readFile(new URL(path, fixtureRoot), 'utf8')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(html)
  })
  const port = await listen(server)
  return { server, origin: `http://127.0.0.1:${port}` }
}

async function withChrome(origin, run) {
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  const dir = await mkdtemp(join(tmpdir(), 'libravion-browser-'))
  const startUrl = `${origin}/synthetic/index.html`
  const child = spawn(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--remote-debugging-port=0',
    `--user-data-dir=${dir}`,
    startUrl,
  ], { stdio: 'ignore' })
  let launchError
  child.once('error', error => { launchError = error })
  try {
    // Cold launches can outlast four seconds on a busy Mac runner. Wait for
    // this profile's assigned port and this fixture's tab on the same launch.
    const deadline = performance.now() + 30_000
    let page
    let phase = 'profile'
    while (performance.now() < deadline) {
      if (launchError) throw launchError
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Fixture Chrome exited during ${phase}: ${child.exitCode ?? child.signalCode}`)
      }
      try {
        const [port, browserPath] = (await readFile(join(dir, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/)
        if (/^\d+$/.test(port) && browserPath?.startsWith('/devtools/browser/')) {
          phase = 'browser'
          const read = endpoint => fetch(`http://127.0.0.1:${port}/json/${endpoint}`, {
            signal: AbortSignal.timeout(1500), redirect: 'error',
          }).then(r => r.json())
          const version = await read('version')
          if (version.webSocketDebuggerUrl === `ws://127.0.0.1:${port}${browserPath}`) {
            phase = 'fixture page'
            page = (await read('list')).find(p => p.type === 'page' && p.url === startUrl &&
              p.webSocketDebuggerUrl?.startsWith(`ws://127.0.0.1:${port}/devtools/page/`))
            if (page) break
          }
        }
      } catch (error) {
        if (error.code !== 'ENOENT' && error.name !== 'TimeoutError' && !error.cause?.code) throw error
      }
      await new Promise(r => setTimeout(r, 100))
    }
    if (!page) throw new Error(`Chrome DevTools 未就绪 (${phase})`)
    const ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve)
      ws.addEventListener('error', reject)
    })
    let nextId = 0
    const pending = new Map()
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message)
        pending.delete(message.id)
      }
    })
    const send = (method, params = {}) => new Promise((resolve) => {
      const id = ++nextId
      pending.set(id, resolve)
      ws.send(JSON.stringify({ id, method, params }))
    })
    await send('Runtime.enable')
    await send('Page.enable')
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      return result.result?.result?.value
    }
    for (let i = 0; i < 40; i++) {
      const title = await evaluate('document.title')
      if (title) break
      await new Promise(r => setTimeout(r, 100))
    }
    await run({ evaluate, send })
    ws.close()
  } finally {
    child.kill('SIGKILL')
    // Chrome keeps writing to its profile for a moment after the kill
    // signal. Removing the directory while it does is what made this test
    // fail on its teardown rather than on what it actually checks.
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve()
      const timer = setTimeout(resolve, 3000)
      child.once('exit', () => { clearTimeout(timer); resolve() })
    })
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
    // A directory left in the system temp folder is not a test failure.
  }
}

test('local synthetic pages support read, click, input and navigate', async (t) => {
  const { server, origin } = await serveFixtures()
  t.after(() => server.close())
  const index = await fetch(`${origin}/synthetic/index.html`).then(r => r.text())
  assert.match(index, /合成首页/)
  assert.match(index, /id="go"/)
  if (process.platform !== 'darwin') return
  try {
    await withChrome(origin, async ({ evaluate, send }) => {
      const title = await evaluate('document.title')
      const status = await evaluate('document.getElementById("status").textContent')
      assert.equal(title, '合成首页')
      assert.equal(status, 'idle')
      await evaluate('document.getElementById("go").click()')
      assert.equal(await evaluate('document.getElementById("status").textContent'), 'clicked')
      await evaluate('document.getElementById("name").value = "合成输入"; document.getElementById("name").dispatchEvent(new Event("input", { bubbles: true }))')
      assert.equal(await evaluate('document.getElementById("name").value'), '合成输入')
      assert.equal(await evaluate('document.getElementById("status").textContent'), 'typed:合成输入')
      await send('Page.navigate', { url: `${origin}/synthetic/next.html` })
      await new Promise(r => setTimeout(r, 250))
      assert.equal(await evaluate('document.title'), '合成第二页')
    })
  } catch (error) {
    t.diagnostic(String(error))
    throw error
  }
})

test('read and draft require user actions, and a reply cannot bypass takeover or choose a different binding', async () => {
  const calls = []
  const drafts = []
  const binding = { sessionId: 'panel-4', panelId: 4, pageId: 'page-9', generation: 2, epoch: 5, control: 'agent' }
  const snapshot = { url: 'https://example.org/', title: 'Example', text: 'Synthetic content',
    elements: [{ id: 'go', tag: 'button', text: 'Next', value: null, href: null }] }
  globalThis.__TAURI_INTERNALS__ = {
    async invoke(_, args) {
      calls.push(args)
      if (args.action === 'status') { binding.sessionId = args.session; return JSON.stringify(binding) }
      if (args.action === 'tool') return JSON.stringify({ ok: true, binding, snapshot })
      if (args.action === 'focus') Object.assign(binding, { control: 'human', epoch: 6 })
      return ''
    },
  }
  let tree
  const show = reply => React.createElement(Browser, {
    panel: { id: 4, title: '浏览器', kind: 'web', project: null },
    reference: (...args) => drafts.push(args), scope: 'session:sample', reply,
  })
  await act(async () => { tree = TestRenderer.create(show()) })
  const root = tree.root
  const click = async label => {
    await act(async () => { buttonByText(root, label).props.onClick() })
    await tick()
  }
  await act(async () => { root.findByType('form').props.onSubmit({ preventDefault() {} }) })
  await tick()
  await click('读取网页')
  assert.equal(drafts.length, 0)
  await click('引用正文并请求下一步')
  assert.match(drafts[0][1], /Synthetic content/)
  assert.match(drafts[0][1], /#go/)
  const step = { page: 'page-9:2:5', tool: 'click', selector: '#go' }
  for (const patch of [{ page: 'page-9:2:4' }, { selector: 'button' }, { sessionId: 'other' }, { tool: 'resume' }]) {
    await act(async () => tree.update(show(JSON.stringify({ ...step, ...patch }))))
    assert.doesNotMatch(textOf(root), /核对这一步/)
  }
  await act(async () => tree.update(show(JSON.stringify(step))))
  assert.match(textOf(root), /核对这一步/)
  assert.deepEqual(calls.filter(c => c.action === 'tool').map(c => c.tool), ['read'])
  await click('核对这一步')
  const clickRequest = calls.at(-1)
  assert.equal(clickRequest.tool, 'click')
  assert.equal(clickRequest.page, binding.pageId)
  assert.equal(clickRequest.epoch, 5)
  assert.match(clickRequest.session, /^web-/)
  await click('接管窗口')
  await click('读取网页')
  assert.doesNotMatch(textOf(root), /核对这一步/)
  await act(async () => tree.update(React.cloneElement(show(), { scope: 'different' })))
  assert.doesNotMatch(textOf(root), /Synthetic content/)
  await act(async () => tree.unmount())
})
