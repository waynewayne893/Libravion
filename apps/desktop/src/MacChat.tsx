import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'

export function MacChat() {
  const [candidate, setCandidate] = useState<{path: string, manifest: string} | null>(null)
  const [message, setMessage] = useState('正在检查聊天权限…')
  useEffect(() => {
    let active = true
    const unavailable = '无法确认聊天权限，连接已禁用。'
    invoke<{ reason: string, candidate: typeof candidate }>('mac_chat_status').then(
      status => {
        if (active) setCandidate(status.candidate)
        if (active) setMessage(status.reason === 'policy_unverified'
          ? '尚未验证 Codex 的工具和文件访问限制。连接与发送已禁用。' : unavailable)
      },
      () => { if (active) setMessage(unavailable) },
    )
    return () => { active = false }
  }, [])
  return <main style={{ maxWidth: 560, margin: '12vh auto', padding: 32 }}>
    <p>Libravion · macOS</p>
    <h1>Codex 聊天</h1>
    <p role="status">未连接 · {message}</p>
    {candidate && <details><summary>发现未准入的原生程序</summary>
      <p>{candidate.path}</p><p style={{ overflowWrap: 'anywhere' }}>清单 SHA256 · {candidate.manifest}</p>
      <p>来源和签名尚未核实。</p>
    </details>}
    <p>当前版本不支持其他 Agent、工程工作区、终端或应用内更新。</p>
  </main>
}
