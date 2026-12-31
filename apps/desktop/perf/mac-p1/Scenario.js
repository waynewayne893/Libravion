// Non-interactive offline measurement. Only loaded by the signed test copies.
;(() => {
  const now = () => performance.now()
  const mark = (stage, data = {}) => window.__AB.invoke('ab_mark',
    { sample: { stage, at: now(), hidden: document.hidden, ...data } })
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const paint = () => new Promise((resolve,reject) => {
    const timeout = setTimeout(() => reject(Error('render callbacks interrupted')), 3500)
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timeout)
      if (document.hidden) reject(Error('hidden after frames'))
      else resolve()
    }))
  })
  const one = s => document.querySelector(s)
  const all = s => [...document.querySelectorAll(s)]
  let step = 'startup'
  function check(ok, info = step) { if (!ok) throw Error(info) }
  function until(fn) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { observer.disconnect(); reject(Error(step + ' timeout')) }, 14000)
      const observer = new MutationObserver(test)
      function test() {
        if (fn()) { clearTimeout(timer); observer.disconnect(); resolve() }
      }
      observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true })
      test()
    })
  }
  const row = i => one('.alpha2-session-row[title="AB-' + i + '"]')
  async function open(i, phase) {
    step = phase + '-' + i
    const button = row(i)
    check(button && !button.disabled && button.getClientRects().length)
    const begin = now()
    button.click()
    const selector = '.alpha2-session[aria-label="AB-' + i + '"]'
    await until(() => one(selector + ' [data-message-id="dsh-assistant-r' + i + '-127"] .lr-md'))
    const domMs = now() - begin
    const answers = all(selector + ' .alpha2-message.is-assistant .lr-md')
    const last = answers.at(-1)
    check(last?.textContent.endsWith('END' + i + 'Z127'), 'history mismatch')
    check(last.getBoundingClientRect().height > 0, 'layout missing')
    const layoutMs = now() - begin
    await paint()
    const inView = () => {
      const bounds = one(selector + ' .alpha2-stream').getBoundingClientRect()
      const box = last.getBoundingClientRect()
      return box.bottom > Math.max(0, bounds.top) && box.top < Math.min(innerHeight, bounds.bottom)
    }
    // P0 follows the tail from a passive effect, which can land after
    // the first two frames. Charge the full wait to that selection.
    while (!inView() && now() - begin < 3500) await paint()
    const frameMs = now() - begin
    check(row(i).classList.contains('is-active'), 'selection')
    check(inView(), 'reply off screen')
    return { index: i, domMs, layoutMs, frameMs, answers: answers.length, visible: true }
  }
  async function verifyHistory() {
    const transcripts = []
    const stats = []
    for (const i of [1, 0, 2, 3]) {
      if (i !== 1) await open(i, 'integrity')
      const pane = one('.alpha2-session[aria-label="AB-' + i + '"] .alpha2-stream')
      const nodes = () => [...pane.querySelectorAll('[data-message-id]')]
      const saved = new Map()
      let maxRows = 0, moves = 0
      for (const back of [true,false]) {
        step = 'history-' + i + (back ? '-older' : '-newer')
        const seen = new Set()
        for (let n = 0; n < 64; n++) {
          const rows = nodes()
          maxRows = Math.max(rows.length, maxRows)
          check(rows.length > 0 && rows.length % 2 === 0, 'missing paired row')
          const start = Number(rows[0].dataset.messageId.split('-').at(-1))
          for (let k = 0; k < rows.length; k += 2) {
            const j = start + k/2
            const question = rows[k], reply = rows[k+1]
            const rid = 'r' + i + '-' + j
            check(j < 128 && question.dataset.messageId === 'dsh-user-' + rid &&
              reply.dataset.messageId === 'dsh-assistant-' + rid, 'non-contiguous history')
            const body = reply.querySelector('.lr-md')
            check(question.textContent === '合成请求 ' + i + ' / ' + j &&
              body.textContent.endsWith('END' + i + 'Z' + j), 'mismatched turn')
            const pair = question.textContent + '\n' + body.innerHTML
            check(!saved.has(j) || saved.get(j) === pair, 'changed on revisit')
            seen.add(j)
            saved.set(j,pair)
          }
          if (seen.size === 128) break
          check(!!pane.querySelector(back ? '[aria-label="查看更早消息"]' : '[aria-label="查看更新消息"]'), 'history truncated')
          const id = rows[0].dataset.messageId
          pane.scrollTop = back ? 0 : pane.scrollHeight
          await until(() => nodes()[0]?.dataset.messageId !== id || one('[aria-label="重试加载历史"]'))
          check(!one('[aria-label="重试加载历史"]'), 'page rejected')
          // The scroll event already waits for the next layout. Observe
          // every window and check the frame boundary once per page.
          check(!document.hidden && nodes()[0].getBoundingClientRect().height > 0, 'history layout')
          if (n % 8 === 7) await paint()
          moves++
        }
        check(seen.size === 128, 'history gap')
      }
      stats.push({ index: i, turns: saved.size, maxRows, moves })
      transcripts.push(Array.from({ length:128 }, (_,j) => saved.get(j)))
    }
    const bytes = new TextEncoder().encode(JSON.stringify(transcripts))
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
      b => b.toString(16).padStart(2,'0')).join('')
    await mark('historyCheck', { digest, stats })
  }
  // Both apps end the timed section on AB-1. Measure the cost of reaching
  // the oldest answer via the normal find UI, including outstanding IPC.
  async function oldest() {
    step = 'find-oldest'
    const pane = one('.alpha2-session[aria-label="AB-1"]')
    const begin = now()
    pane.querySelector('[aria-label="在当前会话查找"]').click()
    await until(() => pane.querySelector('input[type="search"]'))
    const input = pane.querySelector('input[type="search"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'END1Z0')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const found = () => pane.querySelector('[aria-current="true"][data-message-id="dsh-assistant-r1-0"] .lr-md')
    await until(() => found() || one('[aria-label="重试加载历史"]'))
    await paint()
    const elapsed = now() - begin
    const target = found()
    check(target?.textContent.endsWith('END1Z0'), 'oldest search miss')
    const clip = pane.querySelector('.alpha2-stream').getBoundingClientRect()
    const rect = target.getBoundingClientRect()
    check(rect.bottom > clip.top && rect.top < clip.bottom, 'oldest answer off screen')
    await mark('oldest', { elapsed })
    ;[...pane.querySelectorAll('[role="search"] button')].find(b => b.textContent === '回到最新').click()
    await until(() => !pane.querySelector('[role="search"]') && pane.querySelector('[data-message-id="dsh-assistant-r1-127"]'))
    await paint()
  }
  async function streams(paced) {
    const kind = paced ? 'paced' : 'burst'
    step = kind
    const { createElement: h, createRoot, UnifiedSessionView, Channel, invoke, buildCodexManifest,
      acceptPreviewStreamFrame, previewStreamProgress } = window.__AB
    const manifest = buildCodexManifest({ models: [], connected: false, adapterBlocked: true,
      adapterWarning: null, capabilityState: { status: 'loading' } })
    const noop = () => {}
    const props = { agentId: 'codex', manifest, messages: [], modelId: '', thinking: '', draft: '',
      canSend: false, sendHint: '', onModelChange: noop, onThinkingChange: noop, onDraftChange: noop, onSend: noop }
    const panel = document.createElement('div')
    panel.style.cssText = 'position:fixed;inset:0;display:grid;grid-template-columns:50% 50%;grid-template-rows:50% 50%;z-index:9999;background:white'
    document.body.appendChild(panel)
    const lanes = Array.from({ length: 4 }, (_, i) => {
      const box = document.createElement('div')
      box.style.cssText = 'overflow:hidden;min-width:0;min-height:0'
      panel.appendChild(box)
      const root = createRoot(box)
      const id = kind + i
      const render = (value, live) => root.render(h(UnifiedSessionView,
        { ...props, title: id, sessionKey: id, streaming: live, streamingText: value }))
      render('', false)
      return { box, root, render, progress: previewStreamProgress(), channel: new Channel(),
        text: '', chunks: 0, batches: 0, firstMs: null, lastSenderUs: null }
    })
    await paint()
    const count = paced ? 100 : 240
    const observers = []
    await mark(kind + 'Begin')
    const start = now()
    let previous = start, largestGap = 0, longFrames = 0, raf
    const frame = () => {
      const gap = now() - previous
      if (gap > 50) longFrames++
      largestGap = Math.max(largestGap, gap)
      previous = now()
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    await Promise.all(lanes.map((lane, i) => new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        const text = lane.box.querySelector('.is-streaming .lr-md')
        if (text) {
          lane.batches++
          lane.firstMs ??= now() - start
        }
      })
      observer.observe(lane.box, { subtree: true, childList: true, characterData: true })
      observers.push(observer)
      lane.channel.onmessage = event => {
        try {
          const verdict = acceptPreviewStreamFrame(lane.progress, event)
          check(verdict.accepted && event.lane === i, 'sequence or lane')
          lane.progress = verdict.progress
          if (event.kind === 'delta') {
            check(event.payload.startsWith('**AB' + i + '**'), 'crossed lane')
            lane.text += event.payload
            lane.chunks++
            lane.render(lane.text, true)
          }
          if (event.kind === 'committed') {
            check(lane.progress.settled && lane.progress.nativeTerminalSeen && lane.chunks === count, 'short output')
            lane.lastSenderUs = event.senderUs
            lane.render(lane.text, false)
            resolve()
          }
        } catch (error) { reject(error) }
      }
      invoke('ab_stream', { events: lane.channel, lane: i, paced }).catch(reject)
    })))
    const receiveMs = now() - start
    const done = () => lanes.every(({box}, i) => {
      const text = box.querySelector('.is-streaming .lr-md')?.textContent
      return text && text.split('AB' + i).length - 1 === count
    })
    await until(done)
    const domMs = now() - start
    await paint()
    const frameMs = now() - start
    cancelAnimationFrame(raf)
    observers.forEach(o => o.disconnect())
    const stats = lanes.map(({ chunks, firstMs, batches, lastSenderUs, text }) =>
      ({ chunks, firstMs, batches, lastSenderUs, chars: text.length }))
    await mark(kind + 'End', { receiveMs, domMs, frameMs, largestGap, longFrames, lanes: stats })
    const html = () => lanes.map(l => l.box.querySelector('.is-streaming .lr-md').innerHTML).join('\n')
    const final = html()
    await pause(75)
    check(done() && final === html(), 'stale output')
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(final))),
      b => b.toString(16).padStart(2,'0')).join('')
    await mark(kind + 'Check', { digest })
    lanes.forEach(l => l.root.unmount())
    panel.remove()
    await paint()
  }
  async function run() {
    await until(() => window.__AB && one('.alpha2-main'))
    const empty = await mark('shell', { width: innerWidth, height: innerHeight })
    if (!empty) {
      step = 'sidebar'
      await until(() => row(0) && row(99) && !row(0).disabled && row(0).getClientRects().length)
      check(all('.alpha2-session-row').length === 100, 'session count')
    }
    await paint()
    let background = false
    document.addEventListener('visibilitychange', () => { if (document.hidden) background = true })
    await mark('ready', { rows: all('.alpha2-session-row').length })
    if (!empty) {
      await pause(300)
      await mark('idleBegin')
      await pause(6200)
      await mark('idleEnd')
      await mark('openBegin')
      const opened = await open(0, 'open')
      await mark('openEnd', opened)
      await pause(120)
      await mark('switchBegin')
      const turns = []
      for (const i of [1, 2, 3, 0, 1]) turns.push(await open(i, 'switch'))
      await mark('switchEnd', { turns })
      await pause(150)
      await streams(true)
      await pause(150)
      await streams(false)
      await pause(300)
      await mark('measured', { statusReads: performance.getEntriesByName('libravion.status').length })
      await oldest()
      await verifyHistory()
    }
    check(!background, 'visibility changed during run')
    await mark('done', { statusReads: performance.getEntriesByName('libravion.status').length })
  }
  window.addEventListener('DOMContentLoaded', () => {
    run().catch(e => mark('fail', { step, error: String(e).slice(0,150),
      rows: all('.alpha2-session-row').length, answers: all('.alpha2-message.is-assistant').length,
      shell: !!one('.alpha2-main'), titles: all('.alpha2-session-row').slice(0,3).map(x=>x.title) }))
  }, { once: true })
})()
