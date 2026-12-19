// Alpha.2 default home + unified Composer (LIBRAVION-UX-001 §4.2 #1).
//
// Cold start lands here with the input already focused. The control bar is
// rendered from the capability manifests, so the model list and the thinking
// control follow the selected Agent, and the thinking control disappears
// entirely for a model that does not declare it.

import { useEffect, useRef } from 'react'
import { ArrowUp, Laptop } from 'lucide-react'
import darkMark from '../../../docs/assets/brand/libravion-mark-dark.svg'
import lightMark from '../../../docs/assets/brand/libravion-mark-light.svg'
import { AgentPicker } from './AgentPicker'
import { AGENT_BADGE_CODES, type AgentCapabilityManifest, type AgentId } from './agentCapability'

export type QuickStart = {
  agentId: AgentId
  title: string
  detail: string
  prompt: string
}

const QUICK_START_CONTENT: Partial<Record<AgentId, QuickStart>> = {
  codex: {
    agentId: 'codex',
    title: '审阅技术方案与契约',
    detail: '纯文本分析架构、边界条件与重构风险。',
    prompt: '帮我审阅这段接口契约设计是否存在状态机遗漏。',
  },
  'deepseek-harness': {
    agentId: 'deepseek-harness',
    title: '梳理工作优先级',
    detail: '直接用 DeepSeek Harness 开展通用规划与思考。',
    prompt: '帮我梳理一份本周工作优先级清单。',
  },
  antigravity: {
    agentId: 'antigravity',
    title: '比较可选方案',
    detail: '先用纯文本对照候选方案与取舍。',
    prompt: '帮我比较这几个方案的优点、风险和验证方式。',
  },
}

export type HomeComposerProps = {
  manifests: readonly AgentCapabilityManifest[]
  agentId: AgentId
  modelId: string
  thinking: string
  onAgentChange: (agentId: AgentId) => void
  onModelChange: (modelId: string) => void
  onThinkingChange: (value: string) => void
  text: string
  onTextChange: (value: string, agent: AgentId) => void
  onSubmit: () => void
  canSubmit: boolean
  submitHint: string
  projects: readonly { id: number; name: string }[]
  projectId: number | null
  projectLocked?: boolean
  onProjectChange: (projectId: number | null) => void
  light: boolean
  disabled?: boolean
}

export function HomeComposer({
  manifests,
  agentId,
  modelId,
  thinking,
  onAgentChange,
  onModelChange,
  onThinkingChange,
  text,
  onTextChange,
  onSubmit,
  canSubmit,
  submitHint,
  projects,
  projectId,
  projectLocked = false,
  onProjectChange,
  light,
  disabled = false,
}: HomeComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    // The test renderer has no DOM focus implementation.
    const field = input.current as { focus?: () => void } | null
    if (field && typeof field.focus === 'function') field.focus()
  }, [])

  const current = manifests.find(manifest => manifest.agentId === agentId)
  const quickCards = manifests
    .filter(manifest => manifest.availability === 'ready' && manifest.capabilities.plainTextChat && manifest.models.length > 0)
    .slice(0, 3)
    .map(manifest => QUICK_START_CONTENT[manifest.agentId])
    .filter((card): card is QuickStart => card !== undefined)

  return (
    <div className={'alpha2-home' + (projectLocked ? ' alpha2-home-project' : '')}>
      <div className="alpha2-home-inner">
        <div className="alpha2-home-head">
          <span className="alpha2-home-mark">
            <img alt="" src={light ? lightMark : darkMark} width={24} height={24} />
          </span>
          <h1>{projectLocked ? '在此项目开始对话' : '开始新的对话'}</h1>
          <p>选择任意已就绪的 Agent、模型与思考强度，直接开始工作。</p>
        </div>

        <div className="alpha2-composer">
          <textarea
            ref={input}
            className="alpha2-composer-input"
            aria-label="消息"
            value={text}
            maxLength={10000}
            disabled={disabled}
            placeholder="输入你的问题或任务…（Enter 发送，Shift+Enter 换行）"
            onChange={event => onTextChange(event.target.value, agentId)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.shiftKey) return
              // While an IME composition is active, Enter confirms the candidate
              // word. It must never send the message.
              if (event.nativeEvent.isComposing) return
              event.preventDefault()
              if (!canSubmit || disabled) return
              onSubmit()
            }}
          />
          <div className="alpha2-controlbar">
            <AgentPicker
              manifests={manifests}
              agentId={agentId}
              modelId={modelId}
              thinking={thinking}
              onAgentChange={onAgentChange}
              onModelChange={onModelChange}
              onThinkingChange={onThinkingChange}
              disabled={disabled}
              idPrefix="home"
            />
            <span className="control-chip is-static" title="当前 Agent 在本机运行">
              <Laptop size={13} />
              本地
            </span>
            <label className="control-select">
              <span className="sr-only">项目</span>
              <select
                aria-label="项目"
                value={projectId === null ? '' : String(projectId)}
                disabled={disabled || projectLocked}
                onChange={event =>
                  onProjectChange(event.target.value === '' ? null : Number(event.target.value))
                }
              >
                <option value="">项目：无</option>
                {projects.map(project => (
                  <option key={project.id} value={String(project.id)}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="alpha2-controlbar-spacer" />
            <span className="alpha2-scope-note">{current?.displayName ?? ''} · 对话模式</span>
            <button
              type="button"
              className="primary alpha2-send"
              disabled={!canSubmit || disabled}
              onClick={onSubmit}
            >
              发送
              <ArrowUp size={14} />
            </button>
          </div>
          {submitHint && <p className="alpha2-compose-hint">{submitHint}</p>}
        </div>

        {!projectLocked && quickCards.length > 0 && (
          <div className="alpha2-quick">
            <div className="alpha2-quick-head">
              <span>快速开始</span>
              <small>仅展示当前可用能力 · 工程写入与自动派工尚未正式准入</small>
            </div>
            <div className="alpha2-quick-grid">
              {quickCards.map(card => (
                <button
                  key={card.agentId}
                  type="button"
                  className="alpha2-quick-card"
                  onClick={() => {
                    onAgentChange(card.agentId)
                    onTextChange(card.prompt, card.agentId)
                    input.current?.focus()
                  }}
                >
                  <span className={`agent-badge agent-badge-sm agent-badge-${card.agentId}`} aria-hidden="true">
                    {AGENT_BADGE_CODES[card.agentId]}
                  </span>
                  <strong>{card.title}</strong>
                  <small>{card.detail}</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
