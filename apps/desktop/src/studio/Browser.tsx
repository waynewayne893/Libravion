import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { Panel, Reference } from './model'

export function Browser({ panel, reference }: { panel: Panel; reference: Reference }) {
  const [url, setUrl] = useState(panel.url ?? 'https://github.com/')
  const [status, setStatus] = useState('')
  async function run(action: string) {
    try {
      const link = await invoke<string>('browser_control', { action, url, id: panel.id })
      if (action === 'link') {
        setUrl(link)
        reference('网页', link)
      }
      setStatus('')
    } catch (e) {
      setStatus(String(e))
    }
  }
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
        }).map(([action, label]) => (
          <button tabIndex={0} key={action} onClick={() => void run(action)}>
            {label}
          </button>
        ))}
      </div>
      <p>每个标签对应一个独立的应用内浏览器窗口。网页不能访问工作台命令。引用会去掉网址的查询参数和片段。</p>
      <p role="status">{status}</p>
    </div>
  )
}
