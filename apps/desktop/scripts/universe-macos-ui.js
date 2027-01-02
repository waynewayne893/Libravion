// Loaded only by the hidden test host. Exercise actual controls, no mocked IPC.
;(() => {
  const one = selector => document.querySelector(selector)
  const button = name => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === name)
  function afterAction(ms) {
    if (!multiAgentSmoke) return new Promise(resolve => setTimeout(resolve, ms))
    // One browser task for React to commit. Readiness is checked separately.
    return new Promise(resolve => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => { port1.close(); port2.close(); resolve() }
      port2.postMessage(null)
    })
  }
  const passed = []
  let step
  async function wait(name, check) {
    step = name
    if (multiAgentSmoke) document.title = 'S02STEP-' + name + '-' + Math.trunc(performance.now())
    const result = check() || await new Promise((resolve, reject) => {
      // Observe the actual control. Hidden WebKit may coalesce timer ticks.
      // Keep a fallback for focus, native state and layout-only changes.
      const observer = new MutationObserver(probe)
      const poll = setInterval(probe, 80)
      const limit = setTimeout(() => finish(reject, Error(name)), 65 * 80)
      function finish(done, value) {
        observer.disconnect()
        clearInterval(poll)
        clearTimeout(limit)
        done(value)
      }
      function probe() {
        try {
          const found = check()
          if (found) finish(resolve, found)
        } catch (error) { finish(reject, error) }
      }
      observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true })
    })
    passed.push(name)
    return result
  }
  async function click(name, get) {
    const el = await wait(name, () => {
      const b = get()
      return b && !b.disabled && b.getClientRects().length && b
    })
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    el.click()
    await afterAction(130)
    if (multiAgentSmoke && el.matches('.alpha2-project-row')) {
      await wait(name + 'Selected', () => [...document.querySelectorAll('.alpha2-project-row[aria-current=true]')]
        .some(row => row.title === el.title))
    }
  }
  async function choose(name, field, id) {
    const el = await wait(name, () => {
      const s = one('select[aria-label="' + field + '"]')
      return s && !s.disabled && [...s.options].some(o => o.value === id && !o.disabled) && s
    })
    el.value = id
    el.dispatchEvent(new Event('change', { bubbles: true }))
    await afterAction(180)
    if (multiAgentSmoke) await wait(name + 'Bound', () => one('select[aria-label="' + field + '"]')?.value === id)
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
  // Use Tauri controls throughout, including the browser File API. The
  // fixture is generated in memory. No path or user file is ever selected.
  async function productivity() {
    const panel = () => one('.workflow-panel')
    const find = selector => panel()?.querySelector(selector)
    const has = value => panel()?.innerText.includes(value)
    const action = label => [...panel().querySelectorAll('button')].find(b => b.textContent.trim() === label)
    const press = (name,label) => click(name, () => action(label))
    const field = label => find('[aria-label="' + label + '"]')
    const edit = (el,value) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value)
      el.dispatchEvent(new Event('input',{bubbles:true}))
    }
    async function pick(label,value) {
      const input = await wait('picker', () => field(label))
      const data = new DataTransfer()
      data.items.add(new File(['row,value\nWK_LOCAL_ONLY,' + value + '\n'],'local.csv'))
      input.files = data.files
      input.dispatchEvent(new Event('change',{bubbles:true}))
      await wait('cleared', () => !input.value && !input.files.length)
    }
    await click('cedar', () => one('.alpha2-project-row[title=Cedar]'))
    await click('flow', () => find('.wf-toggle'))
    if (stage02Round === 1) {
      await wait('emptyList', () => has('还没有保存的工作流'))
      await press('budget','项目工作流预算')
      edit(await wait('limit', () => field('项目累计轮次上限')),'0')
      await press('check','核对新上限')
      await press('apply','确认项目预算')
      await wait('zero', () => has('项目累计轮次已达上限'))
      await click('templates', () => find('.wf-templates')?.parentElement.querySelector('summary'))
      await click('manual', () => [...panel().querySelectorAll('.wf-templates button')].find(b => b.textContent.includes('通用交付')))
      await press('save','保存草稿')
      await press('start','启动工作流')
      edit(await wait('delivery', () => field('交付结果')),'WebKit offline report')
      await click('register', () => field('登记本地交付文件'))
      await pick('选择本地交付文件','41')
      await wait('record', () => has('移除 local.csv'))
      await press('complete','提交交付结果')
      await wait('stored', () => has('已完成 1 / 2'))
      await click('review', () => panel().querySelectorAll('nav[aria-label="节点与依赖"] .lr-row')[1])
    } else {
      await click('reopen', () => [...panel().querySelectorAll('button.lr-row')].find(b => b.textContent.includes('通用交付')))
      if (stage02Round === 2) {
        await wait('declined', () => innerWidth <= 805 && has('Check the local file') && has('项目累计轮次已达上限'))
        await press('retry','重试失败节点')
        await press('resume','继续运行')
      }
    }
    if (stage02Round < 3) {
      const opinion = await wait('approval', () => field('审批意见（拒绝时必填）'))
      await wait('unverified', () => field('审批文件核对')?.innerText.includes('未核对 1') && has('WebKit offline report'))
      await click('details', () => [...panel().querySelectorAll('summary')].find(s => s.textContent.includes('本地交付文件')))
      const reject = stage02Round === 1
      await pick('复核 local.csv',reject ? '40' : '41')
      await wait('compared', () => field('审批文件核对')?.innerText.includes(reject ? '异常 1' : '一致 1') &&
        has(reject ? '文件核对异常' : '本次文件名、大小和 SHA-256 一致'))
      await wait('contained', () => !panel().textContent.includes('WK_LOCAL_ONLY') &&
        panel().scrollWidth <= panel().clientWidth + 1)
      edit(opinion,reject ? 'Check the local file' : 'Verified offline')
      await press('decide',reject ? '拒绝并记录原因' : '批准')
    }
    await wait('durable', () => !action('批准') && !action('确认发送一轮') && has('Agent 已用 0 / 0 轮') &&
      has('项目累计轮次已达上限') && (stage02Round === 1
        ? has('Check the local file') && action('重试失败节点')
        : has('已完成 2 / 2') && has('Verified offline')))
    if (stage02Round === 3) {
      await click('other', () => one('.alpha2-project-row[title=Birch]'))
      await click('otherList', () => find('.wf-toggle'))
      await wait('isolated', () => has('还没有保存的工作流') && !panel().textContent.includes('WebKit offline report'))
      await press('otherBudget','项目工作流预算')
      await wait('noCeiling', () => has('当前仅按各工作流限制') && !has('项目累计轮次已达上限'))
    }
    return 'OK-' + passed.join(',')
  }
  async function run() {
    const space = () => one('.workbench-links button[aria-label="协作空间"]')
    const back = () => button('返回工作台')
    const create = () => one('.universe-empty button')
    const second = () => one('.alpha2-session[aria-label="Second"]')
    await wait('mac', () => window.__LIBRAVION_MAC__ && !window.__LIBRAVION_IMAGE_PREVIEW__)
    await wait('shell', () => one('.alpha2'))
    if (one('.alpha2.is-collapsed')) await click('rail', () => one('button[aria-label="展开侧栏"]'))
    if (productivitySmoke) return productivity()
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
