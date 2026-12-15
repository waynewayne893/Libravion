export type ReasoningCapability = 'supported' | 'unsupported' | 'unknown'

export type EffortOption = {
  value: string
  description: string
}

export type ModelSpec = {
  id: string
  model: string
  displayName: string
  reasoningCapability: ReasoningCapability
  supportedReasoningEfforts: EffortOption[]
  defaultReasoningEffort: string | null
}

export type Catalog = {
  runtimeId: string
  epoch: number
  models: ModelSpec[]
}

export type SelectionValidation =
  | { ok: true; effort: string | null }
  | { ok: false; reason: string }

export function selectEffortOnModelChange(models: readonly ModelSpec[], modelName: string): string {
  const spec = models.find(m => m.model === modelName)
  if (!spec || spec.reasoningCapability !== 'supported') return ''
  const def = spec.defaultReasoningEffort?.trim()
  if (def && spec.supportedReasoningEfforts.some(opt => opt.value === def)) {
    return def
  }
  return ''
}

export function validateSelection(
  models: readonly ModelSpec[],
  modelName: string,
  effort: string | null,
): SelectionValidation {
  const spec = models.find(m => m.model === modelName)
  if (!spec) {
    return { ok: false, reason: '请选择本次发现的模型' }
  }
  const normalized = effort ? effort.trim() : ''
  if (spec.reasoningCapability === 'supported') {
    if (!normalized) {
      return { ok: false, reason: '当前模型需选择受支持的思考强度' }
    }
    if (!spec.supportedReasoningEfforts.some(opt => opt.value === normalized)) {
      return { ok: false, reason: `当前模型不支持思考强度「${normalized}」` }
    }
    return { ok: true, effort: normalized }
  }
  if (spec.reasoningCapability === 'unsupported') {
    if (normalized) {
      return { ok: false, reason: '当前模型不支持调整思考强度' }
    }
    return { ok: true, effort: null }
  }
  if (normalized) {
    return { ok: false, reason: '当前模型思考强度能力未知，拒绝猜测或传参' }
  }
  return { ok: true, effort: null }
}

export function effortPlaceholder(spec: ModelSpec | undefined): string {
  if (!spec) return '未连接 Codex'
  if (spec.reasoningCapability === 'unsupported') return '不支持调整'
  if (spec.reasoningCapability === 'unknown') return '能力未知（不传参）'
  return '请选择思考强度'
}
