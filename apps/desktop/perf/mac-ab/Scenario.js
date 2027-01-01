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
    check(answers.length === 128 && answers[127].textContent.includes('END' + i + 'Z127'), 'history mismatch')
    check(answers[127].getBoundingClientRect().height > 0, 'layout missing')
    const layoutMs = now() - begin
    await paint()
    const frameMs = now() - begin
    check(row(i).classList.contains('is-active'), 'selection')
    return { index: i, domMs, layoutMs, frameMs, answers: answers.length }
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
