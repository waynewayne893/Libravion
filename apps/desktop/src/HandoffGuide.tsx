import type { HandoffBrief, HandoffMode } from './projectContextModel'

const fields = [
  ['goal', '目标与背景', '这次需要解决的问题、期望的成果'],
  ['constraints', '关键约束', '方法、范围、隐私和禁止事项'],
  ['completed', '已完成事项', '已经做过的工作与验证结果'],
  ['pending', '未完成事项', '缺失资料、待确认请求和下一步'],
  ['decisions', '已确认决策', '已作出的选择和理由'],
  ['references', '文件、成果与研究状态', '相对路径、表格位置、研究进展'],
  ['evidence', 'GitHub 引用与核验依据', 'Issue、提交、PR、测试或文献引用'],
] as const

export function prepareBrief(input: HandoffBrief) {
  const brief: HandoffBrief = {}
  let count = 0
  let bytes = 0
  let oversized = false
  for (const [key] of fields) {
    const value = input[key]?.trim()
    if (!value) continue
    const size = new TextEncoder().encode(value).length
    oversized ||= size > 8192
    bytes += size
    count++
    brief[key] = value
  }
  return { brief, count, oversized: oversized || bytes > 32768 }
}

export function HandoffGuide({ mode, brief, count, busy, onMode, onEdit }: {
  mode: HandoffMode
  brief: HandoffBrief
  count: number
  busy: boolean
  onMode: (mode: HandoffMode) => void
  onEdit: (value: HandoffBrief) => void
}) {
  return <>
    <label className="pc-field">交接方式
      <select aria-label="交接方式" disabled={busy} value={mode} onChange={e => onMode(e.target.value as HandoffMode)}>
        <option value="continue">接续当前工作</option>
        <option value="review">审阅已有成果</option>
        <option value="independent">独立重新分析</option>
      </select>
    </label>
    {mode === 'independent' ? <>
      <p>只发送输入框中的本次问题和独立分析要求。已选记录、临时说明和资源均不会附加。</p>
      <small>请先移除问题中已有的答案。新会话不会自动核验结论，也不会重复发送上一条请求。</small>
    </> : <>
      {mode === 'review' && <small>选择要检查的成果和依据。接收方会看到所选材料，审阅结果仍需你核实。</small>}
      <details className="pc-field">
        <summary>填写本次交接说明{count ? `（已填 ${count} 项）` : '（可选）'}</summary>
        <small>关闭前请先预览并确认。内容只用于本次消息，引用路径不会读取文件或授予权限。</small>
        {fields.map(([key, label, placeholder]) => <label key={key} className="pc-field">{label}
          <textarea aria-label={label} placeholder={placeholder} rows={2} value={brief[key] ?? ''}
            disabled={busy} onChange={event => onEdit({ ...brief, [key]: event.target.value })} />
        </label>)}
      </details>
    </>}
  </>
}
