// Test-only initialization script for the hidden Tauri process. It uses
// controls in this app window exclusively. No IPC or network stubs.
;(() => {
  const all = selector => [...document.querySelectorAll(selector)]
  const one = selector => document.querySelector(selector)
  const label = text => all('button').find(node => node.getAttribute('aria-label') === text)
  const button = (text, root = document) => [...root.querySelectorAll('button')]
    .find(node => node.textContent.trim() === text)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const results = []
  let step = 'start'
  const expect = (name, value) => {
    step = name
    if (!value) throw new Error(name)
    results.push(name)
  }
  async function until(name, check) {
    step = name
    for (let n = 0; n < 80; n++) {
      const value = check()
      if (value) {
        results.push(name)
        return value
      }
      await pause(60)
    }
    throw new Error(name)
  }
  const click = async (name, get) => {
    const control = await until(name, () => {
      const item = get()
      return item && !item.disabled && item.getClientRects().length ? item : null
    })
    control.click()
    await pause(80)
  }
  const edit = (node, text) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value').set.call(node, text)
    node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  }
  const answer = () => one('.alpha2-message.is-assistant .alpha2-message-body')?.textContent === 'local answer'
  const dialog = () => one('dialog[open]')
  const manage = () => one('button[aria-label^="管理会话 Orchid"]')
  const composer = () => one('.alpha2-session textarea[aria-label="消息"]')
  const checkWidth = () => document.documentElement.scrollWidth <= innerWidth + 1 && all('.alpha2-controlbar')
    .every(el => el.scrollWidth <= el.clientWidth + 1)
  const showRail = async () => {
    if (one('.alpha2.is-collapsed')) await click('rail', () => label('展开侧栏'))
  }

  async function run() {
    await until('desktop', () => one('.alpha2'))
    await showRail()
    if (stage02Round === 1) {
      await until('selection', answer)
      expect('private', !document.body.textContent.includes('private marker'))
      expect('history', one('details.execution-visibility')?.textContent.includes('已完成'))
      expect('offline', button('发送')?.disabled)
      edit(composer(), 'local draft')
      await pause(80)
      composer().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }))
      await pause(80)
      expect('offlineDraft', button('发送')?.disabled && composer().value === 'local draft')
      const trigger = await until('trigger', () => button('搜索'))
      trigger.focus()
      await click('openSearch', () => trigger)
      await until('searchFocus', () => dialog() && document.activeElement === one('dialog[open] input[role=combobox]'))
      dialog().dispatchEvent(new Event('cancel', { cancelable: true }))
      await until('cancelSearch', () => !dialog() && document.activeElement === trigger && composer()?.value === 'local draft')
      await click('search', () => button('搜索'))
      const query = await until('dialog', () => one('dialog[open] input[role=combobox]'))
      edit(query, 'Second')
      await until('filter', () => all('dialog [role=option]').length === 1 &&
        one('dialog [role=option]').textContent.includes('Second'))
      query.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }))
      await pause(60)
      expect('ime', !!dialog())
      query.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await until('jump', () => !dialog() && one('.alpha2-session[aria-label="Second"]'))
      expect('isolated', composer().value === '' && !answer())
      await click('activity', () => one('button.alpha2-activity-pill'))
      await click('locate', () => all('.alpha2-recent-row').find(row => row.textContent.includes('Orchid')))
      await until('draft', () => answer() && composer()?.value === 'local draft')
      await click('close', () => label('收起活动抽屉'))
      await click('manage', manage)
      const select = await until('owner', () => one('dialog[open] select'))
      const cedar = [...select.options].find(option => option.text === 'Cedar')
      edit(select, cedar.value)
      await click('move', () => button('移动', dialog()))
      await until('moved', () => !dialog() && answer() &&
        one('.session-branch[aria-label=Cedar] .alpha2-session-row.is-active') && composer()?.value === 'local draft')
      await click('again', manage)
      await click('archive', () => button('归档', dialog()))
      await click('confirm', () => button('确认归档', dialog()))
      await until('archived', () => !dialog() && !manage() && !answer())
    } else if (stage02Round === 2) {
      expect('narrow', innerWidth <= 805)
      await click('archives', () => button('已归档'))
      await click('restore', () => label('恢复并打开 Orchid'))
      await until('restored', () => !dialog() && answer() && composer())
      expect('noSavedDraft', composer().value === '')
      expect('dark', document.documentElement.dataset.theme === 'dark' && checkWidth())
      await click('narrowActivity', () => one('button.alpha2-activity-pill'))
      const drawer = await until('pane', () => one('.alpha2-drawer'))
      expect('threePanes', checkWidth() && composer().getBoundingClientRect().right <=
        drawer.getBoundingClientRect().left + 1 && composer().clientWidth > 100)
      const close = label('收起活动抽屉')
      close.focus()
      close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await until('escape', () => !one('.alpha2-drawer') && document.activeElement === one('button.alpha2-activity-pill'))
      await click('theme', () => label('切换至浅色主题'))
      expect('light', document.documentElement.dataset.theme === 'light' && checkWidth())
      await click('dock', () => label('账户与设置'))
      await click('settings', () => label('设置'))
      await click('accounts', () => button('Agent 与账户'))
      const panel = await until('cards', () => one('.agent-account'))
      expect('separate', panel.textContent.includes('主账户（Google）') &&
        panel.textContent.includes('授权相互独立') && panel.querySelectorAll('article').length === 5)
      expect('noRun', ![...panel.querySelectorAll('button')].some(b =>
        !b.disabled && /^(连接|重新连接|登录|使用 Google 登录)/.test(b.textContent.trim())))
      expect('fit', checkWidth() && [...panel.querySelectorAll('article')].every(card =>
        card.scrollWidth <= card.clientWidth + 1))
    } else {
      await until('reopened', () => answer() && composer())
      expect('selected', !!one('.session-branch[aria-label=Cedar] .alpha2-session-row.is-active'))
      expect('clean', !document.body.textContent.includes('private marker') && composer().value === '')
      expect('wide', innerWidth >= 1200 && checkWidth())
    }
    return 'OK-' + results.join(',')
  }
  window.addEventListener('DOMContentLoaded', async () => {
    let report
    try { report = await run() } catch { report = 'ERROR-' + step }
    document.title = 'S02RESULT-' + report
  }, { once: true })
})()
