export type BrowserControl = 'agent' | 'paused' | 'human'
export type BrowserPermission = 'observe' | 'side-effect' | 'outbound' | 'control'
export type BrowserToolName = 'read' | 'click' | 'input' | 'navigate' | 'pause' | 'resume'

export type BrowserBinding = {
  sessionId: string
  panelId: number
  pageId: string
  generation: number
  epoch: number
  control: BrowserControl
}

export type BrowserElement = {
  id: string
  tag: string
  text: string
  value: string | null
  href: string | null
}

export type BrowserSnapshot = {
  url: string
  title: string
  text: string
  elements: BrowserElement[]
}

export type BrowserToolRequest = {
  sessionId: string
  panelId: number
  pageId: string
  generation: number
  epoch: number
  tool: BrowserToolName
  selector?: string
  text?: string
  url?: string
}

export type BrowserToolResult = {
  ok: boolean
  binding: BrowserBinding
  permission: BrowserPermission
  code: string | null
  message: string | null
  snapshot: BrowserSnapshot | null
  driver: string
}

export const BROWSER_TOOL_PERMISSION: Record<BrowserToolName, BrowserPermission> = {
  read: 'observe',
  click: 'side-effect',
  input: 'side-effect',
  navigate: 'outbound',
  pause: 'control',
  resume: 'control',
}
