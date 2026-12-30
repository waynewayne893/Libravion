import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { Panel, Reference } from './model'
import { browserPause, browserResume, browserStatus, panelSession } from './Browser/tools'
import type { BrowserBinding } from './Browser/types'

export type { BrowserBinding, BrowserToolRequest, BrowserToolResult } from './Browser/types'
export { browserPause, browserResume, browserStatus, browserTool, panelSession } from './Browser/tools'

export function Browser({ panel, reference }: { panel: Panel; reference: Reference }) {
  const [url, setUrl] = useState(panel.url ?? 'https://github.com/')
  const [status, setStatus] = useState('')
  const [binding, setBinding] = useState<BrowserBinding | null>(null)
  const session = panelSession(panel.id)

  async function refreshBinding() {
    try {
      setBinding(await browserStatus(panel.id, session))
    } catch {
      /* status is auxiliary to the existing window controls */
    }
  }

  async function run(action: string) {
    try {
      if (action === 'pause') setBinding(await browserPause(panel.id, session))
      else if (action === 'resume') setBinding(await browserResume(panel.id, session))
      else {
        const link = await invoke<string>('browser_control', { action, url, id: panel.id, session })
        if (action === 'link') {
          setUrl(link)
          reference('网页', link)
        }
        await refreshBinding()
      }
      setStatus(
        action === 'focus'
          ? 'Human 已接管。旧的自动操作已停止，恢复后才会继续。'
          : action === 'pause'
            ? '已立即暂停。'
            : action === 'resume'
              ? '已显式恢复。'
              : '',
      )
    } catch (e) {
      setStatus(String(e))
    }
  }

  const controlLabel =
    binding?.control === 'paused' ? '已暂停' : binding?.control === 'human' ? 'Human 接管' : '可自动操作'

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
        }).map(([action, label]) => (
          <button tabIndex={0} key={action} onClick={() => void run(action)}>
            {label}
          </button>
        ))}
      </div>
      <p>每个标签对应一个独立的应用内浏览器窗口。网页不能访问工作台命令。引用会去掉网址的查询参数和片段。</p>
      <p>
        会话 {session}
        {binding ? ` · 页面 ${binding.pageId} · ${controlLabel}` : ''}
        。读取以外的点击、输入和导航需逐项确认。
      </p>
      <p role="status">{status}</p>
    </div>
  )
}
