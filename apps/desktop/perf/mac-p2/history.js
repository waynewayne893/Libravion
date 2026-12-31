// Loaded only by the local benchmark copies. All input stays in this document.
async function historyActions() {
  const turns = []
  for (const i of [0, 1, 2, 3]) {
    const first = await open(i, 'enter')
    check(first.answers === 8, 'expected initial tail')
    const pane = one('.alpha2-session[aria-label="AB-' + i + '"] .alpha2-stream')
    const get = (who, n) => pane.querySelector('[data-message-id="dsh-' + who + '-r' + i + '-' + n + '"]')
    const top = el => el.getBoundingClientRect().top - pane.getBoundingClientRect().top
    const inView = el => {
      const r = el?.getBoundingClientRect()
      const box = pane.getBoundingClientRect()
      return r && r.top < box.bottom && r.bottom > box.top
    }
    const key = value => pane.dispatchEvent(new KeyboardEvent('keydown',
      { key:value, bubbles:true, cancelable:true }))
    async function measure(label, act, changed, visible) {
      step = label + '-' + i
      const start = now()
      act()
      await until(() => changed() || one('[aria-label="重试加载历史"]'))
      check(!one('[aria-label="重试加载历史"]'), 'rejected history page')
      await paint()
      while (!visible() && now() - start < 2500) await paint()
      check(visible(), 'anchor off screen: ' + step)
      check(pane.querySelectorAll('[data-message-id]').length === 16, 'unexpected window size')
      return now() - start
    }
    // Record the actual shared question's screen position at the scroll boundary.
    let origin
    const previousMs = await measure('previous', () => {
      pane.scrollTop = 0
      origin = top(get('user',120))
    }, () => get('assistant',119), () => inView(get('user',120)))
    const anchorDriftPx = Math.abs(top(get('user',120)) - origin)
    check(get('assistant',119)?.textContent.includes('END' + i + 'Z119'), 'missing earlier turn')
    const home = () => measure('home', () => key('Home'),
      () => get('user',0), () => inView(get('user',0)))
    const end = () => measure('end', () => key('End'),
      () => get('assistant',127), () => inView(get('assistant',127)))
    const homeMs = await home()
    check(get('assistant',0)?.textContent.includes('END' + i + 'Z0'), 'wrong first turn')
    const endMs = await end()
    const repeatMs = await home()
    await end()
    check(get('assistant',127)?.textContent.includes('END' + i + 'Z127'), 'wrong last turn')
    turns.push({ index:i, previousMs, homeMs, endMs, repeatMs, anchorDriftPx })
  }
  await mark('historyActions', { turns })
}
