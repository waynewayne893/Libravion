  // Test-only driver inserted in the existing hidden Tauri smoke harness.
  // Only real DOM dimensions are observed. No provider or auth button is pressed.
  async function run() {
    const veto = innerWidth === 1024
    const inside = (element, parent = null) => {
      const box = element.getBoundingClientRect()
      const outer = parent?.getBoundingClientRect() ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
      return box.width > 0 && box.height > 0 && box.left >= outer.left - 1 && box.right <= outer.right + 1 &&
        box.top >= outer.top - 1 && box.bottom <= outer.bottom + 1
    }
    const fits = element => element.scrollWidth <= element.clientWidth + 1
    const popup = element => element && inside(element) && fits(element)
    const key = (target, key, flags = {}) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...flags }))
    const fitPage = () => checkWidth() && fits(one('.alpha2-content')) &&
      all('.workbench-page, .alpha2-card, .mac-agent-card, .agent-account-actions, .local-resources').every(fits)
    await until('desktop', () => one('.mac-shell'))
    await showRail()
    await until('discovery', () => one('.mac-connection-prompt')?.textContent.includes(
      veto ? '本次运行限制了 Codex' : '已核验 Codex'))
    expect('entry-connect', !!button('连接 Codex') === !veto)
    // Build 686 preserves an unassigned local draft until a provider is ready.
    const draftOnly = () => all('textarea').length === 1 &&
      !!one('textarea[aria-label="未选择 Agent 的草稿"]') && !one('#home-agent') &&
      !one('textarea[aria-label="消息"]') && !button('发送')
    expect('entry-compose', draftOnly())
    expect('entry-actions', !!button('暂时跳过') && all('.entry-actions button').length === 3)
    expect('entry-width', fitPage())
    const railButton = one('.alpha2-brand-button')
    expect('safeInset', railButton.getBoundingClientRect().left >= 78)
    await click('collapse', () => label('收起侧栏'))
    await until('oneRailToggle', () => !one('.alpha2-sidebar').getClientRects().length &&
      one('.alpha2-topbar-left button[aria-label="展开侧栏"]')?.getBoundingClientRect().left >= 78)
    await showRail()
    expect('navigation', railButton.getClientRects().length > 0 && fitPage())
    expect('noNoise', !one('.mac-shell').textContent.includes('Google 登录尚未配置') &&
      !one('.alpha2-agent-chip .status-dot'))
    await click('skip', () => button('暂时跳过'))
    expect('skipped', !one('.mac-connection-prompt') && !!one('.entry-local'))
    edit(one('.appearance-quick select'), 'dark')
    await until('dark', () => document.documentElement.dataset.appearance === 'dark')
    const chips = all('button.alpha2-agent-chip')
    expect('five', exactProducts(chips.map(chip => chip.querySelector('.dock-agent-label')?.textContent)))
    expect('dockLabels', chips.every((chip, index) => {
      const name = chip.querySelector('.dock-agent-label')
      return name && inside(name, chip) && fits(chip) && inside(chip) &&
        name.getClientRects().length === 1 && (index === 0 ||
          chips[index - 1].getBoundingClientRect().right <= chip.getBoundingClientRect().left)
    }))
    for (const trigger of chips) {
      trigger.click()
      const layer = await until('status', () => one('#agent-dock-details'))
      await pause(100)
      expect('anchor', popup(layer) && layer.getBoundingClientRect().bottom <= trigger.getBoundingClientRect().top + 1 &&
        layer.getBoundingClientRect().right >= trigger.getBoundingClientRect().left)
      // The status card uses a portal. Focus must enter the first action
      // without traversing the page, then return to the originating chip.
      expect('panelFocus', document.activeElement === button('管理 Agent 与账户', layer))
      key(document.activeElement, 'Escape')
      await until('dismiss', () => !one('#agent-dock-details') && document.activeElement === trigger)
    }
    key(window, 'k', { metaKey: true, isComposing: true })
    await pause(80)
    expect('imeSearch', !dialog())
    key(window, 'k', { metaKey: true })
    await until('searchFit', () => popup(dialog()))
    dialog().dispatchEvent(new Event('cancel', { cancelable: true }))
    await until('return', () => !dialog())
    await click('inbox', () => button('收件箱'))
    expect('inboxFit', popup(one('.alpha2-palette')) && !!one('.entry-inbox-empty'))
    await click('cancel', () => label('关闭收件箱'))
    await click('dock', () => label('账户与设置'))
    const account = one('#agent-dock-profile-panel')
    expect('dockFit', popup(account) && inside(account.querySelector('kbd'), account) &&
      label('设置').getAttribute('aria-keyshortcuts') === 'Meta+,' &&
      all('#agent-dock-profile-panel button').every(el => inside(el, account) && fits(el)))
    expect('profileFocus', document.activeElement === label('账户与设置'))
    key(document.activeElement, 'Escape')
    await until('closeProfile', () => !one('#agent-dock-profile-panel'))
    edit(one('.appearance-quick select'), 'dark')
    await until('darkBeforeOpen', () => document.documentElement.dataset.appearance === 'dark')
    await click('reopen', () => label('账户与设置'))
    await click('settings', () => label('设置'))
    await until('settingsRoundTrip', () => window.__prefCheck || one('.alpha2-settings'))
    expect('nativeOnly', window.__prefCheck === 'ready' && !one('.alpha2-settings') && !!one('.workbench-entry'))
    await until('sendKeySynced', () => localStorage.getItem('libravion.composer.send') === 'modifier')
    await until('themeSynced', () => document.documentElement.dataset.appearance === 'light' &&
      localStorage.getItem('libravion.theme') === 'light')
    edit(one('.appearance-quick select'), 'system')
    await until('mainTheme', () => document.documentElement.dataset.appearance === 'system')
    key(window, ',', { metaKey: true })
    await until('reuse', () => window.__prefCheck === 'reused' && one('.identity-page'))
    await until('google', () => one('#google-public-id'))
    edit(one('#google-public-id'), 'not-a-client')
    expect('invalid', button('核对并保存').disabled && fitPage())
    edit(one('#google-public-id'), '123-invalid.apps.googleusercontent.com')
    await until('format', () => !button('核对并保存').disabled)
    edit(one('#google-public-id'), '')
    await click('quota', () => label('额度中心'))
    const quota = await until('quotaFit', () => one('.quota-dialog[open]'))
    const sources = all('.quota-agents button')
    expect('sources', exactProducts(sources.map(source => source.getAttribute('aria-label'))) &&
      popup(quota) && fits(one('.quota-body')))
    for (const source of sources) {
      source.click()
      await pause(60)
      expect('quotaSource', source.getAttribute('aria-pressed') === 'true' && fits(one('.quota-detail')) &&
        !all('.quota-refresh').some(control => !control.disabled) && !one('.quota-detail progress') &&
        !/\d+%/.test(one('.quota-detail').textContent))
    }
    key(sources.at(-1), 'Home')
    await until('quotaKeys', () => sources[0].getAttribute('aria-pressed') === 'true')
    await click('manageAgents', () => label('管理 Agent'))
    const panel = await until('accounts', () => !dialog() && one('.mac-agent-account'))
    expect('active', label('Agent 与账户').getAttribute('aria-current') === 'page' &&
      !one('.alpha2-new-session[aria-current]') && !one('.alpha2-project-row.is-active'))
    await until('verified', () => panel.textContent.includes(veto ? '本次运行不允许连接' : '独立版 0.179.0'))
    expect('choice', !!button('连接 Codex', panel) === !veto)
    const cards = [...panel.querySelectorAll('article')]
    expect('cards', exactProducts(cards.map(card => card.querySelector('strong')?.textContent)) &&
      cards.every(row => row.querySelectorAll('.agent-account-state').length === 1) &&
      !one('article[aria-label="Cursor 连接管理"]') && !!one('article[aria-label="Grok Build 连接管理"]'))
    if (innerWidth === 800) {
      const agy = one('article[aria-label="Antigravity 连接管理"]')
      const noLaunch = () => !/对话未启用|授权启用|连接运行时|读取模型与额度|断开连接/.test(agy.textContent)
      await until('legacyAcp', () => button('记录当前现场', agy))
      expect('acpExitOnly', noLaunch() && fits(agy) && fitPage())
      await click('acpRefresh', () => button('刷新连接状态', agy))
      await click('acpWitness', () => button('记录当前现场', agy))
      await until('acpBootHeld', () => agy.textContent.includes('等待重启 Mac'))
      expect('acpNoRelease', noLaunch() && !button('记录当前现场', agy) &&
        !button('归档已核对记录', agy) && fits(agy) && fitPage())
    }
    for (const more of panel.querySelectorAll('button[aria-expanded="false"], details > summary')) more.click()
    await pause(150)
    expect('expanded', fitPage() && cards.every(fits))
    await click('inspect', () => button('重新检查', panel))
    await until('repeat', () => panel.textContent.includes(veto ? '本次运行不允许连接' : '独立版 0.179.0'))
    await click('resources', () => label('本机资源'))
    await until('discovered', () => all('.local-resource-list li').length === 2)
    expect('metadata', fitPage() && one('.local-resources').textContent.includes('libravion-fixture') &&
      !document.body.textContent.includes('private marker'))
    edit(one('.local-resources input[type=search]'), 'libravion-fixture')
    await until('resourceFilter', () => all('.local-resource-list li').length === 1)
    await click('favorite', () => one('.local-mark[aria-pressed="false"]'))
    await until('selected', () => one('.local-mark[aria-pressed="true"]'))
    await click('hide', () => one('.local-mark[title="隐藏"]'))
    await click('hidden', () => button('已隐藏'))
    await click('restore', () => one('.local-mark[title="恢复显示"]'))
    window.dispatchEvent(new Event('libravion:open-updates'))
    await until('updates', () => one('.software-update-settings-card'))
    expect('updatesFit', fitPage())
    window.dispatchEvent(new Event('libravion:open-diagnostics'))
    await until('diagnostics', () => one('.alpha2-diagnostics'))
    await click('drawer', () => one('button.alpha2-activity-pill'))
    const drawer = await until('drawerOpen', () => one('.alpha2-drawer'))
    await until('drawerInside', () => inside(drawer))
    expect('drawerWidth', fits(drawer))
    const content = one('.alpha2-content')
    expect('drawerPage' + content.clientWidth + 'x' + content.scrollWidth, fitPage())
    expect('updateLabels', all('.software-update-card .control-chip.is-static').length > 0 &&
      all('.software-update-card .control-chip.is-static').every(fits))
    expect('drawerClip', getComputedStyle(drawer).overflowY === 'hidden')
    const scrollers = all('.alpha2-drawer *').filter(node => ['scroll', 'auto'].includes(getComputedStyle(node).overflowY)
      && node.scrollHeight > node.clientHeight + 2)
    expect('drawerScroll', scrollers.length <= 1 && scrollers.every(el => el.classList.contains('alpha2-drawer-body')))
    await click('close', () => label('收起活动抽屉'))
    key(window, 'n', { metaKey: true })
    await until('new', () => one('.workbench-entry') && draftOnly())
    await click('createProject', () => one('.entry-actions button'))
    const field = await until('projectName', () => one('dialog[open] input'))
    edit(field, '中文工作台 ' + innerWidth)
    await click('saveProject', () => button('保存', dialog()))
    await until('project', () => one('.alpha2-project-panel .project-overview strong')?.textContent === field.value &&
      !!one('.pc-open') && !dialog())
    expect('projectFit', fitPage() && !one('.alpha2-project-panel').textContent.includes('Tier 1A') &&
      !one('.alpha2-project-panel').textContent.includes('cwd'))
    await click('projectContext', () => one('.pc-open'))
    await until('emptyProject', () => !!one('.pc-empty') && popup(dialog()))
    await click('closeProject', () => label('关闭项目上下文'))
    await until('projectClosed', () => !dialog() && !!one('.pc-open'))
    return 'OK-' + innerWidth + '-settings4-window2-deniedIPC-theme-accounts5-quota5-identity-resources-shortcuts-popups-project'
  }
