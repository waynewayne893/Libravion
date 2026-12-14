// App-local UI port. A future adapter can translate B01 messages at this boundary.
export type Environment = 'Native Cloud' | 'Local' | '外部托管'
export type Surface = 'Structured Chat' | 'Terminal' | 'External Session'

export interface Preset {
  code: string
  label: string
  name: string
  env: Environment
  mode: Surface
  description: string
  color: 'teal' | 'blue' | 'violet' | 'neutral'
}

export interface Session {
  id: number
  title: string
  preset: Preset
  project: string
  time: string
  messages: readonly string[]
}

export interface Project {
  name: string
  note: string
  resources: string[]
}

export interface Snapshot {
  presets: readonly Preset[]
  sessions: readonly Session[]
  projects: readonly Project[]
  decisions: readonly { id: string; title: string; detail: string; state: string }[]
  compute: readonly { name: string; value: string; status: 'verified' | 'warning' | 'unknown' }[]
}

export interface WorkbenchProvider {
  readonly dataSource: 'mock'
  read(): Snapshot
  start(preset: Preset, project: string, prompt: string): Session
  append(id: number, prompt: string): Session
}
