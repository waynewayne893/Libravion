import { invoke } from '@tauri-apps/api/core'
import type {
  CloudAction,
  CloudError,
  CloudErrorKind,
  CloudProvider,
  CloudResponse,
  CloudTransport,
  EvidenceSource,
  ReceiptStatus,
} from './types'

export const REPO_STORAGE_KEY = 'libravion.github.lastRepo'
export const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/

export const tauriCloudTransport: CloudTransport = <T = unknown>(action: CloudAction) =>
  invoke<CloudResponse<T>>('cloud_request', { action })

const KNOWN_ERROR_KINDS: ReadonlySet<CloudErrorKind> = new Set<CloudErrorKind>([
  'invalid_input',
  'authorization_required',
  'resubmit_blocked',
  'permission_denied',
  'auth_required',
  'remote_failed',
  'submission_outcome_unknown',
  'cli_unavailable',
  'storage_error',
])

export function parseCloudError(raw: unknown): CloudError {
  if (raw && typeof raw === 'object' && 'kind' in raw && 'message' in raw) {
    const obj = raw as Partial<CloudError>
    const kind = KNOWN_ERROR_KINDS.has(obj.kind as CloudErrorKind)
      ? (obj.kind as CloudErrorKind)
      : 'remote_failed'
    return {
      kind,
      message: String(obj.message ?? '云端操作失败'),
      retryable: Boolean(obj.retryable),
      receiptId: typeof obj.receiptId === 'string' ? obj.receiptId : null,
      resubmitBlocked: Boolean(obj.resubmitBlocked),
    }
  }
  const text = raw instanceof Error ? raw.message : String(raw ?? '云端操作失败')
  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const parsed = JSON.parse(text) as Partial<CloudError>
      if (parsed.kind && parsed.message && KNOWN_ERROR_KINDS.has(parsed.kind)) {
        return {
          kind: parsed.kind,
          message: parsed.message,
          retryable: Boolean(parsed.retryable),
          receiptId: typeof parsed.receiptId === 'string' ? parsed.receiptId : null,
          resubmitBlocked: Boolean(parsed.resubmitBlocked),
        }
      }
    } catch {
      // fall through to plain message
    }
  }
  return {
    kind: 'remote_failed',
    message: text,
    retryable: false,
    receiptId: null,
    resubmitBlocked: false,
  }
}

export function evidenceLabel(source: EvidenceSource): string {
  switch (source) {
    case 'live_remote':
      return '真实远端回执'
    case 'synthetic':
      return '合成验证'
    case 'local_receipt_store':
      return '本地回执台账'
  }
}

export function providerLabel(provider: CloudProvider): string {
  switch (provider) {
    case 'codex-cloud':
      return 'Codex Cloud'
    case 'antigravity-remote':
      return 'Antigravity Remote'
    case 'github-codespaces':
      return 'Codespaces'
    case 'github-actions':
      return 'GitHub Actions'
  }
}

export function receiptStatusLabel(status: ReceiptStatus): string {
  switch (status) {
    case 'submitting':
      return '提交中'
    case 'submission_outcome_unknown':
      return '提交结果未知（防重发已锁定）'
    case 'accepted':
      return '已受理'
    case 'running':
      return '运行中'
    case 'succeeded':
      return '已完成'
    case 'failed':
      return '失败'
    case 'permission_denied':
      return '权限不足'
    case 'remote_unavailable':
      return '远端不可用/未认证'
    case 'cancelled':
      return '已取消'
  }
}

export function errorKindLabel(kind: CloudErrorKind): string {
  switch (kind) {
    case 'authorization_required':
      return '需要专项授权'
    case 'resubmit_blocked':
      return '已阻止重发'
    case 'submission_outcome_unknown':
      return '提交结果未知'
    case 'permission_denied':
      return '权限不足'
    case 'auth_required':
      return '需要登录认证'
    case 'cli_unavailable':
      return 'CLI 不可用'
    case 'invalid_input':
      return '参数无效'
    case 'storage_error':
      return '回执存储异常'
    case 'remote_failed':
      return '远端失败'
  }
}

let keySeq = 0
export function makeIdempotencyKey(prefix: string): string {
  keySeq += 1
  const clean = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'task'
  return `${clean}-${Date.now().toString(36)}-${keySeq.toString(36)}`
}

export function readLastRepo(): string {
  try {
    return globalThis.localStorage?.getItem(REPO_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveLastRepo(repo: string): void {
  if (!REPO_PATTERN.test(repo)) return
  try {
    globalThis.localStorage?.setItem(REPO_STORAGE_KEY, repo)
  } catch {
    // ignore storage errors in restricted hosts
  }
}

export function isValidRepo(repo: string): boolean {
  return REPO_PATTERN.test(repo.trim())
}
