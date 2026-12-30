// Embedded in the hidden test copy of the *second* Tauri window. The
// fixture only reports fixed step names, never page contents or IPC values.
;(() => {
  let step = 'start'
  const check = (id, condition) => {
    step = id
    if (!condition) throw Error(id)
  }
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const one = selector => document.querySelector(selector)
  const all = selector => [...document.querySelectorAll(selector)]
  const report = () => { document.title = 'S02PREF-' + step }
  async function run() {
    for (let n = 0; n < 100 && !one('.mac-preferences'); n++) await sleep(50)
    const tabs = all('.mac-preferences nav button')
    const fit = node => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth + 1
    check('separate', !one('.alpha2') && tabs.length === 4 && !!window.__LIBRAVION_SETTINGS__)
    check('noHost', !one('.agent-account') && !one('.alpha2-content') && !one('[aria-label="Agent 快捷栏"]'))
    for (const command of ['workspace', 'desktop_environment', 'google_identity_status', 'sync_preferences_theme', 'project_context_request', 'reveal_local_resource']) {
      const blocked = await window.__TAURI_INTERNALS__.invoke(command).then(() => false,
        reason => String(reason).includes('此窗口没有该操作权限'))
      check('privileges', blocked)
    }
    const badRoute = await window.__TAURI_INTERNALS__.invoke('preferences_action', { destination: 'login' })
      .then(() => false, () => true)
    check('routes', badRoute)
    for (const destination of ['enableStartup', 'sendAutomatically']) {
      check('noSession', await window.__TAURI_INTERNALS__.invoke('preferences_action', { destination })
        .then(() => false, () => true))
    }
    // Synthetic Finder launches have a fresh personal profile but no saved
    // opt-in. Disabling twice must not toggle anything or open a dialog.
    for (const destination of ['startupStatus', 'disableStartup', 'disableStartup', 'startupStatus']) {
      check('staysOff', await window.__TAURI_INTERNALS__.invoke('preferences_action', { destination }) === false)
    }
    for (let n = 0; n < 60 && document.documentElement.dataset.appearance !== 'dark'; n++) await sleep(40)
    check('firstTheme', document.documentElement.dataset.appearance === 'dark')
    for (const index of [0, 1, 2, 3, 0]) {
      tabs[index].click()
      await sleep(70)
      if (index === 2) {
        one('details').open = true
        await sleep(35)
      }
      check('page' + index, one('main h1')?.textContent === tabs[index].textContent &&
        tabs[index].getAttribute('aria-current') === 'page' && fit(one('.mac-preferences')) &&
        fit(one('main')) && all('nav button, section, .preferences-link').every(fit) &&
        document.documentElement.scrollWidth <= innerWidth + 1)
      if (index === 3) {
        check('keys', one('main').textContent.includes('⌘N') && one('main').textContent.includes('⌘,'))
        const options = all('[aria-label="发送快捷键"] button')
        check('initialSendKey', options.length === 2 && options[0].getAttribute('aria-pressed') === 'true')
        options[1].click()
        for (let n = 0; n < 50 && options[1].getAttribute('aria-pressed') !== 'true'; n++) await sleep(40)
        check('sendKey', options[1].getAttribute('aria-pressed') === 'true' &&
          one('.preferences-shortcuts').textContent.includes('Enter 或 ⇧Enter') &&
          !one('[role=alert]') && fit(one('main')))
      }
    }
    const choices = all('.appearance-options button')
    check('options', choices.length === 3)
    for (const [index, mode] of [[2, 'dark'], [0, 'system'], [1, 'light']]) {
      choices[index].click()
      await sleep(90)
      check('theme', document.documentElement.dataset.appearance === mode &&
        choices[index].getAttribute('aria-pressed') === 'true' && !one('[role=alert]'))
    }
    // The next open must reuse this instance, preserving the selected page.
    tabs[1].click()
    await sleep(90)
    window.__verifyReuse = async () => {
      try {
        check('reuse', tabs[1].getAttribute('aria-current') === 'page')
        for (let n = 0; n < 60 && document.documentElement.dataset.appearance !== 'system'; n++) await sleep(40)
        check('mainTheme', document.documentElement.dataset.appearance === 'system')
        const target = all('.preferences-link').find(node => node.textContent.includes('主账户'))
        check('accountRoute', !!target)
        target.click()
        await sleep(120)
        check('reused', !one('[role=alert]'))
      } finally { report() }
    }
    step = 'ready'
  }
  window.addEventListener('DOMContentLoaded', async () => {
    try { await run() } catch { step = 'failed' + step }
    report()
  }, { once: true })
})()
