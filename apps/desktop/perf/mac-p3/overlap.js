// Diagnostic only. Order one existing 3 s tick immediately after a scroll
// starts a page read. Do not change the IPC request, response or authority.
let nextStatus
const originalInterval = window.setInterval
window.setInterval = function(fn, delay, ...args) {
  if (delay !== 3000 || typeof fn !== 'function') return originalInterval.call(window, fn, delay, ...args)
  return originalInterval.call(window, (...values) => {
    if (!nextStatus) return fn(...values)
    const once = nextStatus
    nextStatus = null
    once(() => fn(...values))
  }, delay, ...args)
}

async function overlap() {
  await open(0, 'open')
  const surface = one('.alpha2-session[aria-label="AB-0"]')
  const pane = surface.querySelector('.alpha2-stream')
  const earlier = () => pane.querySelector('[data-message-id="dsh-assistant-r0-119"]')
  const retry = () => surface.querySelector('[aria-label="重试加载历史"]')
  const reading = () => [...surface.querySelectorAll('[role="status"]')]
    .some(x => x.textContent.includes('正在加载更早的消息'))
  step = 'arm-overlap'
  const count = () => performance.getEntriesByName('libravion.status').length
  const start = count()
  const tick = await new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(Error('no regular status tick')), 9000)
    nextStatus = fire => {
      clearTimeout(limit)
      step = 'wait-for-read'
      const at = now()
      until(reading).then(() => {
        const overlap = !earlier() && !retry()
        fire()
        resolve({ overlap, delayMs: now() - at })
      }, reject)
      pane.scrollTop = 0
    }
  })
  step = 'settle-overlap'
  check(tick.overlap, 'missed page')
  await until(() => earlier() || retry())
  const manual = !!retry()
  const a = now()
  while (count() === start && now() - a < 2000) await pause(10)
  check(count() > start, 'no status result')
  if (manual) {
    retry().click()
    await until(earlier)
  }
  await paint()
  check(!retry() && earlier()?.textContent.includes('END0Z119'), 'wrong page after collision')
  check(pane.querySelectorAll('[data-message-id]').length === 16, 'wrong window')
  await mark('overlap', { ...tick, manual, statusReads: count() - start, page:119 })
}
