import type { PreviewSession } from './nativePreviewModel'

type Props = {
  projectId: number
  previewSessions: readonly PreviewSession[]
  codexSessionCount: number
}

function cwdsFor(sessions: readonly PreviewSession[]): string[] {
  const seen = new Set<string>()
  for (const session of sessions) {
    const cwd = typeof session.cwd === 'string' ? session.cwd.trim() : ''
    if (cwd) seen.add(cwd)
  }
  return [...seen]
}

function cwdSummary(sessions: readonly PreviewSession[]): string {
  if (sessions.length === 0) return '尚无归属本项目的 Preview 会话。'
  const cwds = cwdsFor(sessions)
  if (cwds.length === 0) return 'Preview 会话尚未报告工作目录。'
  return '宿主固定的 Preview 工作目录：' + cwds.join('；')
}

export function ProjectWorkspaceContextCard({ projectId, previewSessions, codexSessionCount }: Props) {
  const scoped = previewSessions.filter(session => (session.projectId ?? null) === projectId)
  const dsh = scoped.filter(session => session.agent === 'dsh')
  const antigravity = scoped.filter(session => session.agent === 'antigravity')
  return (
    <section className="alpha2-card" aria-label="项目会话与工作目录">
      <div className="alpha2-card-row">
        <div>
          <strong>会话与工作目录</strong>
          <small>项目归属与工作目录分开记录；绑定项目文件夹不会切换或授权任何 Agent 的工作目录。</small>
        </div>
      </div>
      <ul>
        <li>
          <div>
            <strong>Codex · 本项目 {codexSessionCount} 条会话</strong>
            <small>纯文本连接使用宿主独立空运行目录；项目关联只决定会话归属，不代表文件访问，统一列表中的 cwd 为 null。</small>
          </div>
        </li>
        <li>
          <div>
            <strong>DeepSeek Harness · 本项目 {dsh.length} 条 Preview 会话</strong>
            <small>{cwdSummary(dsh)}</small>
          </div>
        </li>
        <li>
          <div>
            <strong>Antigravity · 本项目 {antigravity.length} 条 Preview 会话</strong>
            <small>{cwdSummary(antigravity)}</small>
          </div>
        </li>
      </ul>
      <details>
        <summary>工作目录能力差异与重启恢复</summary>
        <p>
          <small>DeepSeek Harness / Antigravity：创建时由 Rust 宿主固定 cwd；projectId 与 cwd 随 Preview 记录持久化。重启后记录仍在，但重新连接与 resume 仍需人工操作，不会自动重发。</small>
        </p>
        <p>
          <small>Codex：会话记录与项目归属保存在 SQLite，重启后恢复项目内会话与已选会话；运行目录固定为空目录，记录中没有 cwd。</small>
        </p>
        <p>
          <small>当前三 Agent 都不会把项目文件夹当作执行工作目录；以上是现有真实能力的边界。</small>
        </p>
      </details>
    </section>
  )
}
