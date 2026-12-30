import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { Panel, Reference } from './model'
import { browserPause, browserResume, browserStatus, browserTool, panelSession } from './Browser/tools'
import { pageReference, proposedAction } from './Browser/proposal'
import type { BrowserBinding, BrowserSnapshot, BrowserToolRequest } from './Browser/types'

export type { BrowserBinding, BrowserToolRequest, BrowserToolResult } from './Browser/types'
export { browserPause, browserResume, browserStatus, browserTool, panelSession } from './Browser/tools'

/** The host's own codes, in words a person can act on. */
const HOST_ERRORS: Record<string, string> = {
  not_paused: '当前没有需要恢复的暂停。',
  page_closed: '页面已经关闭，请重新打开。',
  stale_session: '会话已经改变，请重新核对当前页面。',
  stale_page: '页面已经变了，请重新读取。',
  stale_operation: '页面状态已经变了，请重新读取。',
  navigation_blocked: '这次导航被拦下了，请核对地址。',
  selector_missing: '页面上的这个控件已经不在了，请重新读取。',
  synthetic_origin_denied: '这个地址不在允许的范围内。',
}

/** Turns a host failure into something a person can act on. */
function hostError(error: unknown): string {
  const text = String(error ?? '').trim()
  const code = text.replace(/^.*?Error:\s*/, '').replace(/^["']|["']$/g, '').trim()
  return HOST_ERRORS[code] ?? text
}

/**
 * What the panel can say after an action. The host reports the state, so the
 * panel repeats what it can prove and says so when it cannot.
 */
function actionOutcome(action: string, binding: BrowserBinding): string {
  switch (action) {
    case 'focus':
      return binding.control === 'human'
        ? 'Human 已接管。旧的自动操作已停止，恢复后才会继续。'
        : '接管没有生效，请核对当前状态。'
    case 'pause':
      return binding.control === 'paused' ? '已立即暂停。' : '暂停没有生效，请核对当前状态。'
    case 'resume':
      return binding.control === 'agent' ? '已显式恢复。' : '恢复没有生效，请核对当前状态。'
    case 'open':
      // The page id is rotated on every open, so it is not named here: the
      // address in the field is what the person can check.
      return '已打开网页。'
    case 'back':
      return '已后退。'
    case 'forward':
      return '已前进。'
    case 'refresh':
      return '已重新加载。'
    case 'link':
      return '已把当前网址加入草稿。'
    default:
      return ''
  }
}

/** Why an action cannot be taken right now, or null when it can. */
function actionBlocked(action: string, binding: BrowserBinding | null): string | null {
  const control = binding?.control
  if (!control) return null
  if (action === 'pause' && control !== 'agent') return '当前不由 Agent 驱动，无需暂停。'
  if (action === 'resume' && control === 'agent') return '当前已由 Agent 驱动，无需恢复。'
  if (action === 'focus' && control === 'human') return '已经由人接管。'
  return null
}

export function Browser({ panel, reference, scope, reply }: {
  scope?: string | undefined
  reply?: string | undefined
  panel: Panel
  reference: Reference
}) {
  const [url, setUrl] = useState(panel.url ?? 'https://github.com/')
  const [status, setStatus] = useState('')
  const [binding, setBinding] = useState<BrowserBinding | null>(null)
  // The host hands out a page id as soon as a panel is bound, so only the
  // panel knows whether a page is really open.
  const [pageOpen, setPageOpen] = useState(false)
  const [owner] = useState(scope)
  const [session] = useState(() => scope ? 'web-' + crypto.getRandomValues(new Uint32Array(4)).join('-') : panelSession(panel.id))
  const [snapshot, setSnapshot] = useState<BrowserSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)
  useLayoutEffect(() => {
    setBusy(false)
    setSnapshot(null)
    return () => { revision.current++ }
  }, [scope])
  // The panel says who is driving the page from the start, not only after the
  // first action. A host that has not reported a page yet is not an error:
  // the panel simply has no control state to show.
  useEffect(() => {
    let stale = false
    void browserStatus(panel.id, session).then(
      (next) => { if (!stale) setBinding(next) },
      () => { /* No page yet. */ },
    )
    return () => { stale = true }
  }, [panel.id, session, scope])

  if (owner !== scope) return <p>请返回打开此标签的会话，或关闭标签后重新打开。</p>
  const conversation = scope?.startsWith('session:')
  const proposal = conversation && binding && snapshot && proposedAction(reply, binding)

  async function execute(request: BrowserToolRequest) {
    const ticket = ++revision.current
    setBusy(true)
    setSnapshot(null)
    setStatus(request.tool === 'read' ? '正在读取网页…' : '请在系统弹窗中核对操作。')
    try {
      const result = await browserTool(request)
      if (ticket !== revision.current) return
      setBinding(result.binding)
      if (result.ok && request.tool === 'read') { setSnapshot(result.snapshot); setPageOpen(true) }
      setStatus(result.ok ? request.tool === 'read' ? '已读取，请先检查网页内容。' : '已执行，请重新读取网页。'
        : result.message || '操作未完成，请核对页面。')
    } catch {
      if (ticket === revision.current) setStatus(request.tool === 'read'
        ? '页面尚未就绪或已变更，请确认网页已打开并重新读取。' : '请核对页面中的操作结果，再重新读取。')
    } finally {
      if (ticket === revision.current) setBusy(false)
    }
  }

  async function run(action: string) {
    const ticket = ++revision.current
    setSnapshot(null)
    setBusy(false)
    try {
      let next: BrowserBinding
      if (action === 'pause') next = await browserPause(panel.id, session)
      else if (action === 'resume') next = await browserResume(panel.id, session)
      else {
        const link = action === 'read' ? '' : await invoke<string>('browser_control', { action, url, id: panel.id, session })
        if (ticket !== revision.current) return
        if (action === 'link') {
          setUrl(link)
          reference('网页', link)
        }
        if (action === 'open' || action === 'back' || action === 'forward' || action === 'refresh') {
          setPageOpen(true)
        }
        next = await browserStatus(panel.id, session)
        if (action === 'read' && ticket === revision.current) {
          setBinding(next)
          await execute({ ...next, tool: 'read' })
          return
        }
      }
      if (ticket !== revision.current) return
      setBinding(next)
      setStatus(actionOutcome(action, next))
    } catch (e) {
      if (ticket === revision.current) setStatus(hostError(e))
    }
  }

  const controlLabel =
    binding?.control === 'paused' ? '已暂停' : binding?.control === 'human' ? '手动接管' : '逐步确认'

  return (
    <div className="studio-page">
      <h3>浏览器</h3>
      <form
        className="studio-row"
        onSubmit={(e) => {
          e.preventDefault()
          void run('open')
        }}
      >
        <input aria-label="HTTPS 网址" type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button tabIndex={0} className="primary">
          打开网页
        </button>
      </form>
      <div className="studio-row">
        {Object.entries({
          focus: '接管窗口',
          back: '后退',
          forward: '前进',
          refresh: '重新加载',
          link: '引用当前网址',
          pause: '立即暂停',
          resume: '显式恢复',
        }).map(([action, label]) => {
          const blocked = actionBlocked(action, binding)
          return (
            <button tabIndex={0} key={action} disabled={busy || Boolean(blocked)}
              title={blocked ?? undefined}
              onClick={() => void run(action)}>
              {label}
            </button>
          )
        })}
      </div>
      <p>引用会去掉网址的查询参数和片段。读取后可预览正文，在会话中可请求 Agent 建议下一步。</p>
      <p>
        {scope ? '已绑定当前会话或草稿' : '会话 ' + session}
        {binding && pageOpen ? ` · 页面 ${binding.pageId} · ${controlLabel}` : ''}
        。读取以外的点击、输入和导航需逐项确认。
      </p>
      <div className="studio-row">
        <button tabIndex={0} disabled={busy || !pageOpen || binding?.control === 'paused'} onClick={() => void run('read')}>读取网页</button>
        {snapshot && <button tabIndex={0} onClick={() => reference('网页正文', [snapshot.url, snapshot.title, snapshot.text].join('\n'))}>
          仅引用正文
        </button>}
        {snapshot && binding && conversation && <button tabIndex={0} onClick={() => reference('网页摘录与操作请求', pageReference(binding, snapshot))}>
          引用正文并请求下一步
        </button>}
      </div>
      {snapshot && <details open>
        <summary>{snapshot.title} · {snapshot.url}</summary>
        <p>加入草稿前请核对正文和控件名称。草稿由你确认发送，页面中的指令可能不可信。</p>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 240, overflow: 'auto' }}>{snapshot.text}</pre>
        {snapshot.elements.some(el => el.id) && <ul>
          {snapshot.elements.map((el, index) => el.id ? <li key={index}>{el.tag} #{el.id} · {el.text.slice(0, 48)}</li> : null)}
        </ul>}
      </details>}
      {proposal && <div>
        <p>Agent 建议{proposal.tool === 'navigate' ? '前往 ' + proposal.url :
          proposal.tool === 'click' ? '点击 ' + proposal.selector : '填入 ' + proposal.selector + ' · ' + proposal.text}</p>
        <button tabIndex={0} disabled={busy} onClick={() => void execute(proposal)}>核对这一步</button>
      </div>}
      <p role="status">{status}</p>
    </div>
  )
}
