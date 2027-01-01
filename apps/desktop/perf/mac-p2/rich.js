// Supplementary local fixture. Injected into the isolated early-open copies only.
async function rich() {
  step = 'rich'
  const { createElement: h, createRoot, UnifiedSessionView, buildCodexManifest } = window.__AB
  const manifest = buildCodexManifest({ models: [], connected: false, adapterBlocked: true,
    adapterWarning: null, capabilityState: { status:'loading' } })
  const noop = () => {}
  const props = { agentId:'codex', manifest, messages:[], modelId:'', thinking:'', draft:'',
    canSend:false, sendHint:'', onModelChange:noop, onThinkingChange:noop, onDraftChange:noop, onSend:noop }
  const panel = document.createElement('div')
  panel.style.cssText = 'position:fixed;inset:0;display:grid;grid-template-columns:50% 50%;grid-template-rows:50% 50%;z-index:9999;background:white'
  document.body.appendChild(panel)
  const lanes = Array.from({ length:4 }, (_, i) => {
    const box = document.createElement('div')
    box.style.cssText = 'overflow:hidden;min-width:0;min-height:0'
    panel.appendChild(box)
    const root = createRoot(box)
    const id = 'rich' + i
    const code = k => 'const local' + i + ' = ' + k + ' // ' + 'plain'.repeat(42)
    const formula = k => 'x_' + i + '^{' + k + '}'
    const render = k => {
      const text = '## 回放 ' + i + '\n\n$' + formula(k) + '$ 与 $\\href{#blocked}{X}$\n\n' +
        '~~~ts\n' + code(k) + '\n~~~\n\n|a|b|\n|---|---|\n|1|2|\n\n结束 ' + k
      root.render(h(UnifiedSessionView, { ...props, title:id, sessionKey:id, streaming:k !== 3, streamingText:text }))
    }
    const md = () => box.querySelector('.is-streaming .lr-md')
    const present = k => md()?.textContent.endsWith('结束 ' + k) &&
      md().querySelector('pre code')?.textContent === code(k) && md().querySelector('button.lr-md-copy')
    const ready = k => present(k) && md().querySelector('.lr-tok-keyword')?.textContent === 'const' &&
      md().querySelector('annotation[encoding="application/x-tex"]')?.textContent === formula(k)
    const grow = (text, live) => root.render(h(UnifiedSessionView, {
      ...props, title:id, sessionKey:id, streaming:live,
      streamingText:'~~~ts\n' + text + (live ? '' : '\n~~~')
    }))
    return { box, root, render, md, present, ready, grow }
  })
  const started = now()
  lanes.forEach(lane => lane.render(1))
  await until(() => lanes.every(lane => lane.present(1)))
  const plainMs = now() - started
  // Update two views while the local engines might still be loading.
  lanes.slice(2).forEach(lane => lane.render(2))
  await until(() => lanes.every((lane, i) => lane.ready(i < 2 ? 1 : 2)))
  await document.fonts.ready
  await paint()
  const styledMs = now() - started
  function verifyLane(lane) {
    const md = lane.md(), pre = md.querySelector('pre')
    check(md.querySelectorAll('.katex').length === 2, 'missing formula')
    check(!md.querySelector('a, img, iframe, script'), 'unexpected external element')
    check(md.querySelectorAll('table td').length === 2, 'missing table')
    check(pre.scrollWidth > pre.clientWidth && pre.tabIndex === 0 && pre.getAttribute('role') === 'group' &&
      pre.getAttribute('aria-label') === '代码块（ts）', 'code lost keyboard scrolling')
    check(md.scrollWidth <= md.clientWidth + 1 && md.offsetWidth <= lane.box.clientWidth, 'overflow')
    pre.scrollLeft = 40
    check(pre.scrollLeft > 0, 'long line cannot scroll')
    pre.scrollLeft = 0
    return [md.offsetWidth,md.offsetHeight]
  }
  const sizes = lanes.map(verifyLane)
  lanes.forEach(lane => lane.render(3))
  await until(() => lanes.every(lane => lane.ready(3)))
  await paint()
  const terminalSizes = lanes.map(verifyLane)
  const render = () => lanes.map(lane => lane.md().innerHTML).join('\n')
  const html = render()
  await pause(100)
  check(lanes.every(lane => lane.ready(3)) && render() === html, 'stale rich output')
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(html))),
    b => b.toString(16).padStart(2,'0')).join('')
  await mark('richEnd', { plainMs, styledMs, digest, sizes, terminalSizes })
  // Exercise the highlighter beyond the inline code in the frozen workload.
  // Wait for each actual revision, so batching cannot drop an intermediate tree.
  step = 'code'
  const sources = lanes.map((_, i) => Array.from({length:300}, (_, j) =>
    'const p' + i + '_' + j + ' = ' + (i*512+j) + ' // 中英文样本'))
  await mark('codeBegin')
  for (let n=0; n<16; n++) {
    const count = 150 + 10*n
    const text = sources.map(lines => lines.slice(0,count).join('\n'))
    lanes.forEach((lane,i) => lane.grow(text[i], n < 15))
    await until(() => lanes.every((lane,i) => lane.md()?.querySelector('pre code')?.textContent === text[i]))
    check(lanes.every(lane => lane.md().querySelectorAll('.lr-tok-keyword').length === count), 'missing tokens')
  }
  await paint()
  const code = lanes.map(l => l.md().querySelector('pre code').innerHTML).join('\n')
  const codeDigest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code))),
    b => b.toString(16).padStart(2,'0')).join('')
  await mark('codeEnd', { codeDigest, lanes:lanes.length, revisions:16 })
  lanes.forEach(lane => lane.root.unmount())
  panel.remove()
  await paint()
}
