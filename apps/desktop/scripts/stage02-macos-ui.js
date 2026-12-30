// Test-only initialization script for the hidden Tauri process. It uses
// controls in this app window exclusively. No IPC or network stubs.
;(() => {
  const all = selector => [...document.querySelectorAll(selector)]
  const one = selector => document.querySelector(selector)
  const label = text => all('button').find(node => node.getAttribute('aria-label') === text)
  const button = (text, root = document) => [...root.querySelectorAll('button')]
    .find(node => node.textContent.trim() === text)
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const products = ['Codex', 'Antigravity', 'DeepSeek Harness', 'MiniMax Code', 'Grok Build']
  const exactProducts = labels => labels.length === products.length && products.every(name => labels.includes(name))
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
    if (one('.alpha2.is-collapsed')) await click('rail', () => one('.alpha2-topbar-left button[aria-label="展开侧栏"]'))
  }

  // Give the workflow its own launches, separate from the longer context and
  // appearance checks. This template has only a human node and an approval.
  async function checkManualWorkflow() {
    const panel = () => one('.workflow-panel')
    const has = text => panel()?.textContent.includes(text)
    const action = text => button(text, panel())
    const field = name => one('.workflow-panel textarea[aria-label="' + name + '"]')
    const fits = () => checkWidth() && panel().scrollWidth <= panel().clientWidth + 1
    await click('project', () => one('.alpha2-project-row[title=Cedar]'))
    await click('flow', () => one('.wf-toggle'))
    if (stage02Round === 4) {
      expect('narrowFlow', innerWidth <= 805)
      await until('emptyFlow', () => has('还没有保存的工作流'))
      await click('templates', () => one('.wf-templates')?.parentElement.querySelector('summary'))
      await click('manual', () => all('.wf-templates button').find(el => el.textContent.includes('通用交付')))
      expect('editorFit', fits())
      await click('draft', () => action('保存草稿'))
      await click('start', () => action('启动工作流'))
      await until('blocked', () => field('交付结果') && has('等待上游'))
      expect('blank', action('提交交付结果').disabled && !action('批准'))
      edit(field('交付结果'), 'Cedar report')
      edit(field('交付证据（可选）'), 'worktree:synthetic')
      await click('deliver', () => action('提交交付结果'))
      await until('delivered', () => has('已完成 1 / 2') && has('待批准'))
      await click('review', () => all('.workflow-panel nav[aria-label="节点与依赖"] .lr-row')[1])
      const opinion = () => field('审批意见（拒绝时必填）')
      await until('handoff', () => opinion() && has('Cedar report'))
      expect('reason', action('拒绝并记录原因').disabled && fits())
      edit(opinion(), 'Check supporting material')
      await click('reject', () => action('拒绝并记录原因'))
      await until('failed', () => has('Check supporting material') && has('失败') && !action('批准'))
      await click('retry', () => action('重试失败节点'))
      await click('continue', () => action('继续运行'))
      await until('again', opinion)
      edit(opinion(), 'Verified offline')
      await click('approve', () => action('批准'))
    } else {
      await click('savedFlow', () => all('.workflow-panel .lr-row').find(el => el.textContent.includes('通用交付')))
    }
    await until('completed', () => has('已完成 2 / 2') && has('Agent 已用 0 /') && has('Verified offline'))
    expect('finalFlow', !action('批准') && fits())
  }

  // Only bind a synthetic repository locally. No tool permission or live reads.
  async function checkRepository() {
    const card = () => one('.project-repository .alpha2-github-card')
    const name = 'cedar-lab/field-notes'
    await click('repository', () => one('.project-repository > summary'))
    if (stage02Round === 4) {
      const repo = await until('repoInput', () => card()?.textContent.includes('尚未绑定 GitHub 仓库') &&
        card().querySelector('input[aria-label="GitHub 仓库 owner/repo"]'))
      edit(repo, name)
      await click('bindLocal', () => button('保存仓库', card()))
    }
    const status = await until('repoOff', () => card()?.textContent.includes('已绑定 ' + name) &&
      button('开启只读', card())?.getAttribute('aria-pressed') === 'false' &&
      card().querySelector('.alpha2-card-row > span.control-chip'))
    expect('repoWidth', checkWidth() && status.scrollWidth <= status.clientWidth + 1 &&
      card().scrollWidth <= card().clientWidth + 1)
    await click('foldRepo', () => one('.project-repository > summary'))
  }

  async function checkLocalReview() {
    const git = () => one('.project-git')
    const fits = () => checkWidth() && git().scrollWidth <= git().clientWidth + 1
    await click('git', () => button('查看改动与工作树'))
    await click('code', () => button('查找代码'))
    const field = await until('needle', () => one('.pg-source input'))
    edit(field, '本地检索')
    await click('lookup', () => button('查找源码'))
    await click('hit', () => one('.pg-source summary'))
    expect('scope', all('.pg-source summary').length === 1 &&
      one('.pg-source summary').textContent.trim() === 'other.rs · 第 2 行' &&
      one('.pg-source details[open] pre').textContent.includes('following line') &&
      !git().textContent.includes('private marker') && fits())
    if (stage02Round === 4) {
      await click('readExcerpt', () => button('预览项目摘录'))
      await until('sourceProof', () => one('.pg-excerpt')?.textContent.includes(field.value) &&
        one('.pg-excerpt')?.textContent.includes('快照 ') && fits())
      await click('saveExcerpt', () => button('确认保存摘录'))
      await until('localOnly', () => git().textContent.includes('已保存到项目记录，未发送'))
    } else {
      await click('reviewRecords', () => one('.pc-open'))
      await until('savedExcerpt', () => all('.pc-row').length === 4 && !one('.pc-row input:checked') &&
        all('.pc-body').some(row => row.textContent.includes('工作树摘录') && row.textContent.includes(field.value)))
      await click('finishRecords', () => label('关闭项目上下文'))
    }
    await click('changes', () => button('文件改动 1'))
    await click('patch', () => all('.pg-file').find(el => el.textContent.includes('sample.ts')))
    await until('content', () => one('.pg-diff')?.textContent.includes('selectedProject'))
    if (stage02Round === 4) {
      await click('review', () => button('审阅通过'))
    }
    await until('accepted', () => one('.pg-diff')?.textContent.includes('此版已通过'))
    expect('bound', button('审阅通过')?.disabled && fits())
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
      await click('find', () => label('在当前会话查找'))
      const term = await until('findInput', () => one('input[aria-label="查找已加载的消息"]'))
      edit(term, 'private marker')
      await until('findFiltered', () => one('.conversation-find')?.textContent.includes('没有匹配'))
      edit(term, 'ＬＯＣＡＬ answer')
      await until('findVisible', () => one('article[aria-current=true] .alpha2-message-body')?.textContent === 'local answer')
      expect('findNarrow', checkWidth() && one('.conversation-find').scrollWidth <= one('.conversation-find').clientWidth + 1)
      term.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await until('findClose', () => !one('.conversation-find') && composer().value === '')
      await click('edit', manage)
      await click('rename', () => button('重命名', dialog()))
      const field = await until('title', () => one('dialog[open] input'))
      edit(field, ' 兰花手记 ')
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
      await pause(80)
      expect('imeTitle', !!dialog() && answer())
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await until('renamed', () => !dialog() && answer() && one('.alpha2-session[aria-label="兰花手记"]'))
      const theme = await until('themeChoice', () => one('.appearance-quick select'))
      edit(theme, 'dark')
      await until('dark', () => document.documentElement.dataset.theme === 'dark' && checkWidth())
      expect('textarea', getComputedStyle(composer()).resize === 'none')
      const initial = composer().clientHeight
      edit(composer(), '分行输入\n'.repeat(5))
      await pause(100)
      expect('expand', composer().clientHeight > initial)
      edit(composer(), '')
      await until('shrink', () => composer().clientHeight === initial)
      await click('narrowActivity', () => one('button.alpha2-activity-pill'))
      const drawer = await until('pane', () => one('.alpha2-drawer'))
      expect('threePanes', checkWidth() && composer().getBoundingClientRect().right <=
        drawer.getBoundingClientRect().left + 1 && composer().clientWidth > 100)
      const close = label('收起活动抽屉')
      close.focus()
      close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await until('escape', () => !one('.alpha2-drawer') && document.activeElement === one('button.alpha2-activity-pill'))
      edit(theme, 'light')
      await until('light', () => document.documentElement.dataset.theme === 'light' && checkWidth())
      edit(theme, 'system')
      await until('follow', () => document.documentElement.dataset.appearance === 'system')
      await click('accounts', () => label('Agent 与账户'))
      const panel = await until('cards', () => one('.agent-account'))
      expect('fiveProducts', !panel.textContent.includes('主账户（Google）') &&
        exactProducts([...panel.querySelectorAll('article')].map(card => card.querySelector('strong')?.textContent)) &&
        !panel.querySelector('article[aria-label="Cursor 连接管理"]'))
      expect('noRun', ![...panel.querySelectorAll('button')].some(b =>
        !b.disabled && /^(连接|重新连接|登录|使用 Google 登录)/.test(b.textContent.trim())))
      expect('fit', checkWidth() && [...panel.querySelectorAll('article')].every(card =>
        card.scrollWidth <= card.clientWidth + 1))
      await click('dock', () => label('账户与设置'))
      await click('identity', () => button('Libravion 主账户', one('#agent-dock-profile-panel')))
      await until('isolatedLogin', () => one('.identity-page')?.textContent.includes('离线验收模式已禁用登录') &&
        !one('.identity-page input') && !button('使用 Google 登录'))
      await click('project', () => one('.alpha2-project-row[title=Cedar]'))
      await click('context', () => one('.pc-open'))
      const pc = () => one('.pc-dialog[open]')
      await click('add', () => button('添加记录', pc()))
      const text = () => one('.pc-field textarea[aria-label="记录内容"]')
      edit(text(), '记录迁移目标')
      await click('save', () => button('保存记录', pc()))
      await click('revise', () => button('编辑', pc()))
      edit(text(), '记录迁移进度')
      await click('save2', () => button('保存修改', pc()))
      await click('excerpt', () => button('从会话摘录', pc()))
      // A restricted reply and a partial identity remain in history, but
      // neither may be exported. Diagnose an empty list without waiting for
      // a selector that the empty state deliberately does not render.
      const source = await until('source', () => one('.pc-dialog select[aria-label="来源消息"]') ||
        pc()?.textContent.includes('此项目还没有可摘录的消息'))
      expect('boundSource', source.options?.length === 2 && source.options[1].value === '0' &&
        source.options[1].text.endsWith('消息 3'))
      edit(source, '0')
      edit(one('.pc-dialog select[aria-label="摘录角色"]'), 'human')
      await click('read', () => button('查看原文', pc()))
      const raw = await until('original', () => one('.pc-dialog textarea[aria-label="消息原文"]'))
      expect('safe', raw.value === 'research question' && !pc().textContent.includes('private marker') && !pc().textContent.includes('unbound input'))
      edit(one('.pc-dialog textarea[aria-label="摘录内容"]'), 'research question')
      await click('confirmExcerpt', () => button('确认摘录', pc()))
      await until('pair', () => all('.pc-row input').length === 2)
      expect('optIn', !one('.pc-row input:checked') && button('预览交接', pc()).disabled)
      for (const checkbox of all('.pc-row input')) checkbox.click()
      await click('summary', () => button('生成交接摘要', pc()))
      await until('preview', () => one('.pc-preview')?.textContent.includes('记录迁移进度') &&
        one('.pc-preview').textContent.includes('research question') &&
        !/unbound input|local question|private marker/.test(one('.pc-preview').textContent))
      await click('accept', () => button('确认保存摘要', pc()))
      await until('saved', () => all('.pc-row').length === 3 && pc().scrollWidth <= pc().clientWidth + 1)
      await click('finish', () => label('关闭项目上下文'))
      await click('resume', () => one('.alpha2-session-row[title="兰花手记"]'))
      await until('session', answer)
    } else if (stage02Round === 3) {
      await until('reopened', () => answer() && composer() && one('.alpha2-session[aria-label="兰花手记"]'))
      expect('selected', !!one('.session-branch[aria-label=Cedar] .alpha2-session-row.is-active'))
      expect('clean', !document.body.textContent.includes('private marker') && composer().value === '')
      expect('wide', innerWidth >= 1200 && checkWidth())
      await click('sessionContext', () => one('.alpha2-session .pc-open'))
      await until('persisted', () => all('.pc-row').length === 3 && !one('.pc-row input:checked'))
      const row = all('.pc-row').find(node => one('.pc-dialog') && node.querySelector('.pc-body')?.textContent === '记录迁移进度')
      await click('history', () => button('历史', row))
      await until('versions', () => all('.pc-body').length === 2 && one('.pc-dialog').textContent.includes('记录迁移目标'))
      await click('back', () => label('返回项目记录'))
      await click('selectOne', () => one('.pc-row input'))
      await click('newInProject', () => button('在项目中继续', one('.pc-dialog')))
      await click('reopenContext', () => !one('.alpha2-session') && one('.pc-open'))
      await until('freshChoice', () => all('.pc-row').length === 3 && !one('.pc-row input:checked') &&
        button('预览交接', one('.pc-dialog'))?.disabled)
      expect('noTransfer', !one('.pc-detach'))
      await click('finish', () => label('关闭项目上下文'))
      await click('resume', () => one('.alpha2-session-row[title="兰花手记"]'))
      await until('session', answer)
    } else {
      await until('reopened', answer)
      await checkManualWorkflow()
      await checkLocalReview()
      await checkRepository()
      const group = () => one('.project-archive-group')
      const filed = () => group()?.querySelector('.alpha2-project-row[title=Cedar]') &&
        group()?.querySelector('.alpha2-session-row[title="兰花手记"]') && button('恢复项目')
      if (stage02Round === 4) {
        await click('fileProject', () => button('归档项目'))
        await click('fileConfirm', () => button('确认归档项目'))
        await until('filed', filed)
      } else {
        await until('fileReopen', filed)
        await click('unfile', () => button('恢复项目'))
        await until('unfiled', () => !group() && button('归档项目'))
      }
      expect('sameReview', one('.pg-diff')?.textContent.includes('此版已通过') && checkWidth())
      await click('resume', () => one('.alpha2-session-row[title="兰花手记"]'))
      await until('session', answer)
    }
    return 'OK-' + results.join(',')
  }
  window.addEventListener('DOMContentLoaded', async () => {
    let report
    try { report = await run() } catch { report = 'ERROR-' + step }
    document.title = 'S02RESULT-' + report
  }, { once: true })
})()
