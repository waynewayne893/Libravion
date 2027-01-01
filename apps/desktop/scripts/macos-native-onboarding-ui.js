// Hidden WKWebView in a temporary test build. Never click connect, authorize,
// launch an installer, or visit a vendor page.
  async function run() {
    await until('desktop', () => one('.mac-shell'))
    await showRail()
    await until('discovery', () => one('.mac-connection-prompt')?.textContent.includes(
      innerWidth === 1024 ? '本次运行限制了 Codex' : '已核验 Codex'))
    expect('activation', !!button('连接 Codex') === (innerWidth !== 1024))
    expect('first-run', !!button('暂时跳过') && all('.entry-actions button').length === 3)
    await click('accounts', () => button('管理所有 Agent'))
    const panel = await until('account-center', () => one('.mac-agent-account'))
    const cards = [...panel.querySelectorAll('article')]
    expect('five-products', exactProducts(cards.map(card => card.querySelector('strong')?.textContent)))
    expect('one-grok', !one('article[aria-label="Cursor 连接管理"]') && !!one('article[aria-label="Grok Build 连接管理"]'))
    await until('inventory', () => panel.textContent.includes('独立版 0.179.0') || panel.textContent.includes('本次运行不允许连接'))
    await click('install', () => button('安装与修复本机 Agent', panel))
    const select = await until('product-picker', () => one('select[aria-label="安装哪个 Agent"]'))
    expect('choices', exactProducts([...select.options].map(item => item.textContent)))
    for (const opt of select.options) {
      edit(select, opt.value)
      await pause(60)
      expect('source', !!button('打开官方安装说明', panel))
    }
    edit(select, 'codex')
    await pause(80)
    await click('detect', () => button('重新检测安装', panel))
    await until('candidate', () => panel.textContent.includes('已发现候选程序'))
    expect('width', checkWidth() && select.scrollWidth <= panel.clientWidth + 1 &&
      cards.every(c => c.scrollWidth <= c.clientWidth + 1))
    if (innerWidth === 800) {
      const agy = one('article[aria-label="Antigravity 连接管理"]')
      await click('record', () => button('记录当前现场', agy))
      await until('held', () => agy.textContent.includes('等待重启 Mac'))
      expect('not-released', !/授权启用|连接运行时|读取模型与额度|归档已核对记录/.test(agy.textContent))
    }
    return 'OK-' + innerWidth + '-onboarding-and-rediscovery'
  }
