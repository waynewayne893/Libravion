import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'

type Failure = 'denied' | 'timeout' | 'browser' | 'network' | 'token_rejected' | 'stale'
export type GoogleIdentityView =
  | { status: 'not_configured' | 'offline' | 'ready' | 'waiting' }
  | { status: 'signed_in'; email: string; name?: string | null }
  | { status: 'failed'; reason: Failure }

export type GoogleIdentityControls = {
  view: GoogleIdentityView | null
  busy: boolean
  note: string
  start: () => void
  clear: () => void
}

export const GOOGLE_IDENTITY_FAILURE_COPY: Record<Failure, string> = {
  denied: '未同意 Google 登录。本地模式仍可用。',
  timeout: '登录等待超时，可以重试。',
  browser: '无法打开浏览器或接收本机回调。',
  network: '无法连接 Google 登录服务。',
  token_rejected: 'Google 未完成身份验证。请确认使用的是桌面应用客户端 ID。',
  stale: '登录已取消。',
}

export function useGoogleIdentity(): GoogleIdentityControls {
  const [view, setView] = useState<GoogleIdentityView | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const generation = useRef(0)
  const working = useRef(false)

  // Serial polls only while a sign-in is in progress. Read-only status never
  // starts a browser or network request.
  useEffect(() => {
    if (view && view.status !== 'waiting') return
    let closed = false
    let next: ReturnType<typeof setTimeout> | undefined
    const check = async () => {
      const seq = generation.current
      try {
        const observed = await invoke<GoogleIdentityView>('google_identity_status')
        if (!closed && !working.current && seq === generation.current && observed) {
          setNote('')
          if (observed.status !== 'waiting' || view?.status !== 'waiting') setView(observed)
        }
      } catch {
        if (!closed && seq === generation.current && !working.current) {
          setNote('暂时无法核对账号状态。')
        }
      }
      if (!closed && view?.status === 'waiting') next = setTimeout(check, 650)
    }
    if (view?.status === 'waiting') next = setTimeout(check, 650)
    else void check()
    return () => { closed = true; clearTimeout(next) }
  }, [view])

  const change = async (command: 'google_identity_start' | 'google_identity_clear') => {
    if (working.current) return
    working.current = true
    const seq = ++generation.current
    setBusy(true)
    setNote('')
    try {
      const observed = await invoke<GoogleIdentityView>(command)
      if (seq === generation.current && observed) setView(observed)
    } catch {
      if (seq === generation.current) setNote('操作未完成，请稍后重试。')
    } finally {
      if (seq === generation.current) { working.current = false; setBusy(false) }
    }
  }
  return { view, busy, note, start: () => { void change('google_identity_start') },
    clear: () => { void change('google_identity_clear') } }
}
