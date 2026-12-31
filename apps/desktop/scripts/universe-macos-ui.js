// Loaded only by the hidden test host. Exercise actual controls, no mocked IPC.
;(() => {
  const one = selector => document.querySelector(selector)
  const button = name => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === name)
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const passed = []
  let step
  async function wait(name, check) {
    step = name
    for (let i = 0; i < 65; ++i) {
      const ok = check()
      if (ok) { passed.push(name); return ok }
      await sleep(80)
    }
    throw Error(name)
  }
  async function click(name, get) {
    const el = await wait(name, () => {
      const b = get()
      return b && !b.disabled && b.getClientRects().length && b
    })
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    el.click()
    await sleep(130)
  }
  async function choose(name, field, id) {
    const el = await wait(name, () => {
      const s = one('select[aria-label="' + field + '"]')
      return s && !s.disabled && [...s.options].some(o => o.value === id && !o.disabled) && s
    })
    el.value = id
    el.dispatchEvent(new Event('change', { bubbles: true }))
    await sleep(180)
  }
  async function linkCodex() {
    await click('planets', () => button('+ 添加星球'))
    await click('add', () => [...document.querySelectorAll('.uni-dock-pop [role=menuitem]')]
      .find(b => b.textContent.trim() === 'Codex'))
    await click('config', () => one('.uni-cockpit-config-toggle'))
    await choose('link', '关联工作流节点', 'review')
  }
  async function collaboration(create) {
    await click('cedarCreate', create)
    await click('templates', () => button('星座'))
    await click('builtIn', () => one('.uni-collaboration summary'))
    const field = await wait('goal', () => one('textarea[aria-label="星座协作目标"]'))
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '核对合成说明')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await click('propose', () => button('审阅协作草稿'))
    const editor = await wait('zeroBudget', () => {
      const dialog = one('dialog[open]')
      return dialog?.innerText.includes('零轮次可保存草稿') && dialog.innerText.includes('2 项待指派') && dialog
    })
    await wait('focusOrder', () => editor.contains(document.activeElement) &&
      [...editor.querySelectorAll('button')].every(b => b.getAttribute('tabindex') === '0'))
    await click('saveDraft', () => button('保存草稿'))
    await wait('blocked', () => button('启动工作流')?.disabled && button('编辑草稿') && !button('确认发送一轮'))
    await click('returnSpace', () => button('返回空间'))
    await wait('closed', () => !one('dialog[open]'))
  }
  async function run() {
    const space = () => one('.workbench-links button[aria-label="协作空间"]')
    const back = () => button('返回工作台')
    const create = () => one('.universe-empty button')
    const second = () => one('.alpha2-session[aria-label="Second"]')
    await wait('mac', () => window.__LIBRAVION_MAC__ && !window.__LIBRAVION_IMAGE_PREVIEW__)
    await wait('shell', () => one('.alpha2'))
    if (one('.alpha2.is-collapsed')) await click('rail', () => one('button[aria-label="展开侧栏"]'))
    if (stage02Round === 2) {
      await wait('narrow', () => innerWidth <= 805)
      await click('birch', () => one('.alpha2-project-row[title=Birch]'))
      await click('space', space)
      await click('create', create)
      await click('details', () => button('详情'))
      await choose('bind', '绑定工作流', '1')
      await linkCodex()
      await wait('noJump', () => button('打开会话')?.disabled)
      await click('run', () => button('运行视图'))
      await wait('inert', () => one('.uni-cc') && button('打开会话')?.disabled &&
        one('.uni-cc-actions .is-primary')?.disabled)
      await wait('fit', () => one('.react-flow')?.clientHeight > 100 &&
        one('.alpha2-content').scrollWidth <= one('.alpha2-content').clientWidth + 1)
      await click('toggle', space)
      await wait('traditional', () => !one('.workbench-universe'))
      if (multiAgentSmoke) {
        await click('cedar', () => one('.alpha2-project-row[title=Cedar]'))
        await click('reopen', space)
        await click('freshSpace', create)
        await click('rebind', () => button('详情'))
        await choose('readDraft', '绑定工作流', '2')
        await click('inspect', () => button('任务与验收'))
        await wait('recovered', () => button('启动工作流')?.disabled &&
          one('dialog[open]')?.innerText.includes('星座协作') && !button('确认发送一轮'))
        await wait('compact', () => one('dialog[open]').getBoundingClientRect().width <= innerWidth &&
          one('dialog[open]').getBoundingClientRect().height <= innerHeight)
      }
      return 'OK-' + passed.join(',')
    }
    await click('enter', space)
    await click('independent', create)
    await click('details', () => button('详情'))
    await wait('offline', () => one('select[aria-label="绑定工作流"]')?.disabled)
    await click('back', back)
    await click('project', () => one('.alpha2-project-row[title=Birch]'))
    await click('workspace', space)
    await click('isolated', create)
    await click('details', () => button('详情'))
    await choose('host', '绑定工作流', '1')
    await linkCodex()
    await wait('canvas', () => one('.react-flow__node')?.getBoundingClientRect().width > 0)
    await click('session', () => button('打开会话'))
    await wait('resolved', second)
    await click('again', space)
    await wait('restored', () => one('.react-flow__node'))
    await click('return', back)
    await wait('preserved', second)
    await click('observe', space)
    await click('command', () => button('运行视图'))
    await wait('context', () => one('.uni-context-entry')?.textContent === 'Birch context')
    await click('jump', () => button('打开会话'))
    await wait('same', second)
    await click('different', () => one('.alpha2-project-row[title=Cedar]'))
    await click('newScope', space)
    await wait('empty', create)
    if (multiAgentSmoke) await collaboration(create)
    return 'OK-' + passed.join(',')
  }
  window.addEventListener('DOMContentLoaded', async () => {
    try { document.title = 'S02RESULT-' + await run() }
    catch {
      const info = document.body.innerText.slice(-250)
      document.title = 'S02RESULT-ERROR-' + step + '-' + [...new TextEncoder().encode(info)].slice(-430).map(c => c.toString(16).padStart(2, '0')).join('')
    }
  }, { once: true })
})()
