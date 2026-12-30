import { AgentLogo } from './AgentLogo'
// Alpha.2 default home + unified Composer (LIBRAVION-UX-001 §4.2 #1).
//
// Cold start lands here with the input already focused. The control bar is
// rendered from the capability manifests, so the model list and the thinking
// control follow the selected Agent, and the thinking control disappears
// entirely for a model that does not declare it.

import { useEffect, type ReactNode } from 'react'
import { useMessageInput } from './useMessageInput'
import { ComposerShortcutHint } from './ComposerShortcutHint'
import { ArrowUp } from 'lucide-react'
import './composer.css'
import darkMark from '../../../docs/assets/brand/libravion-mark-dark.svg'
import lightMark from '../../../docs/assets/brand/libravion-mark-light.svg'
import { AgentPicker } from './AgentPicker'
import { composerUnavailable, type AgentCapabilityManifest, type AgentId } from './agentCapability'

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
  onTextChange: (value: string, agent: AgentId, source?: 'quickStart') => void
  onSubmit: () => void | Promise<void>
  canSubmit: boolean
  codexAccountRequired?: boolean
  submitHint: string
  connectionPrompt?: ReactNode
  contextControl?: ReactNode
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
  codexAccountRequired = false,
  submitHint,
  connectionPrompt,
  contextControl,
  projects,
  projectId,
  projectLocked = false,
  onProjectChange,
  light,
  disabled = false,
}: HomeComposerProps) {
  const reason = (item: AgentCapabilityManifest | undefined) => composerUnavailable(item, codexAccountRequired)
  const unavailable = reason(manifests.find(item => item.agentId === agentId))
  const { input, field, submit, shortcutHint, canSubmit: ready } = useMessageInput(
    text, value => onTextChange(value, agentId), canSubmit, onSubmit, disabled || !!unavailable,
  )

  useEffect(() => {
    // The test renderer has no DOM focus implementation.
    const field = input.current as { focus?: () => void } | null
    if (field && typeof field.focus === 'function') field.focus()
  }, [])

  const quickCards = manifests
    .filter(manifest => !reason(manifest) && manifest.models.length > 0)
    .map(manifest => QUICK_START_CONTENT[manifest.agentId])
    .filter((card): card is QuickStart => card !== undefined)
    .slice(0, 3)

  return (
    <div className={'alpha2-home' + (projectLocked ? ' alpha2-home-project' : '')}>
      <div className="alpha2-home-inner">
        <div className="alpha2-home-head">
          <span className="alpha2-home-mark">
            <img alt="" src={light ? lightMark : darkMark} width={24} height={24} />
          </span>
          <h1>{projectLocked ? '在此项目开始对话' : '你的下一个创造，从这里开始'}</h1>
          {projectLocked
            ? <p>预览并确认要附带的记录，再开始这次对话。</p>
            : <p className="alpha2-home-subtitle" lang="en">Your next creation starts here.</p>}
        </div>

        {connectionPrompt}
        <div className="alpha2-composer">
          <textarea
            {...field}
            className="alpha2-composer-input"
            aria-label="消息"
            placeholder="输入你的问题或任务…"
          />
          <div className="alpha2-controlbar">
            <AgentPicker
              manifests={manifests}
              unavailable={reason}
              agentId={agentId}
              modelId={modelId}
              thinking={thinking}
              onAgentChange={onAgentChange}
              onModelChange={onModelChange}
              onThinkingChange={onThinkingChange}
              disabled={disabled}
              idPrefix="home"
            />
            {(projects.length > 0 || projectLocked) && (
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
                  <option value="">独立会话</option>
                  {projects.map(project => (
                    <option key={project.id} value={String(project.id)}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {contextControl}
            <span className="alpha2-controlbar-spacer" />
            <div className="alpha2-controlbar-tail">
              <button tabIndex={0}
                type="button"
                className="primary alpha2-send"
                disabled={!ready}
                title={!ready ? unavailable || submitHint || (text.trim() ? '请先检查当前连接和模型' : '请输入消息') : '发送消息'}
                onClick={submit}
              >
                发送
                <ArrowUp size={14} />
              </button>
            </div>
          </div>
          <ComposerShortcutHint {...shortcutHint} notice={unavailable || submitHint || (!text.trim() ? '输入消息后即可发送' : '')} />
        </div>

        {!projectLocked && quickCards.length > 0 && (
          <div className="alpha2-quick">
            <div className="alpha2-quick-head">
              <span>快速开始</span>
              <small>仅显示当前可用的模型和功能</small>
            </div>
            <div className="alpha2-quick-grid">
              {quickCards.map(card => (
                <button tabIndex={0}
                  key={card.agentId}
                  type="button"
                  className="alpha2-quick-card"
                  disabled={disabled}
                  onClick={() => {
                    onAgentChange(card.agentId)
                    onTextChange(card.prompt, card.agentId, 'quickStart')
                    input.current?.focus()
                  }}
                >
                  <span className={`agent-badge agent-badge-sm agent-badge-${card.agentId}`} aria-hidden="true">
                    <AgentLogo id={card.agentId} />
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
