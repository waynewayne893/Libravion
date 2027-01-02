import { invoke } from '@tauri-apps/api/core'
import type { BrowserBinding, BrowserToolRequest, BrowserToolResult } from './types'

export function panelSession(panelId: number) {
  return `panel-${panelId}`
}

export async function browserStatus(panelId: number, sessionId = panelSession(panelId)) {
  const raw = await invoke<string>('browser_control', {
    action: 'status',
    id: panelId,
    session: sessionId,
  })
  return JSON.parse(raw) as BrowserBinding
}

export async function browserPause(panelId: number, sessionId = panelSession(panelId)) {
  const raw = await invoke<string>('browser_control', {
    action: 'pause',
    id: panelId,
    session: sessionId,
  })
  return JSON.parse(raw) as BrowserBinding
}

export async function browserResume(panelId: number, sessionId = panelSession(panelId)) {
  const raw = await invoke<string>('browser_control', {
    action: 'resume',
    id: panelId,
    session: sessionId,
  })
  return JSON.parse(raw) as BrowserBinding
}

export async function browserTool(request: BrowserToolRequest) {
  const raw = await invoke<string>('browser_control', {
    action: 'tool',
    id: request.panelId,
    session: request.sessionId,
    page: request.pageId,
    generation: request.generation,
    epoch: request.epoch,
    tool: request.tool,
    selector: request.selector,
    text: request.text,
    url: request.url,
  })
  return JSON.parse(raw) as BrowserToolResult
}
