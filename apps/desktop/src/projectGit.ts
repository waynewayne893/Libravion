import { invoke } from '@tauri-apps/api/core'
import { requestTransfer, type SourceSelection } from './projectContextModel'

type Tree = {
  name: string
  branch: string | null
  commit: string | null
  current: boolean
  locked: boolean
}

type Change = { path: string; status: string }
type Branch = { name: string; commit: string }

export type GitReport = {
  snapshot: string
  trees: Tree[]
  branches: Branch[]
  branchesPartial: boolean
  changes: Change[]
  hidden: number
  truncated: boolean
  partial: boolean
  operation: boolean
}

type Scope = { projectId: number; boundAtMs: number }
type Mutation = { op: 'switch'; worktree: number } | { op: 'create'; branch: string }

const failures = {
  ExcerptStale: '无法核对源码摘录，请刷新工作树并重新查找。',
  ExcerptUnknown: '无法确认保存结果，请先打开项目记录核对，避免重复保存。',
  Busy: '工作区正在处理其他任务，或上一次任务结果尚待核对。请稍后重试。',
  Stale: '绑定、分支、文件或审阅意见已变动。请刷新目录信息后重新查看。',
  Untrusted: '无法安全读取目录。请检查目录权限、链接和本地磁盘状态。',
  Tools: '未找到可信的 Git。请在这台 Mac 上安装 Apple 命令行工具后重试。',
  Layout: '无法核对仓库结构。请绑定普通 Git 仓库或同级工作树。暂不支持子模块、链接文件和稀疏检出。',
  Limit: '文件数量、大小、差异或检查时间超过本地限制。请在 Git 客户端查看。',
  Protected: '为保护本地数据，无法显示此内容。请用本地编辑器核对敏感、二进制或超长文本。',
  Dirty: '当前或目标工作树有未提交改动、操作锁或未核对的文件。请先在 Git 客户端处理，再刷新状态。',
  Unborn: '尚无可用提交。请先在 Git 客户端完成首次提交。',
  Collision: '分支、工作树、目录或锁已存在。请刷新后选择其他名称。',
  Name: '请使用 1 至 48 个英文字母、数字、连字符、下划线或点，以字母或数字开头。',
  Volume: '新工作树需要位于本机启动磁盘上的同级目录。',
  Partial: '创建中断。请检查恢复记录，核对已创建的内容，不要重复创建。',
  RecoveryBlocked: '恢复记录与当前项目或文件不符。现场已保留，请在原项目中核对。',
} as const

export function gitFailure(reason: unknown) {
  return typeof reason === 'string' && Object.hasOwn(failures, reason)
    ? failures[reason as keyof typeof failures]
    : '未能确认 Git 操作结果。请先刷新目录信息，核对后再试。'
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

const control = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u

function validPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1024 &&
    !control.test(value) && !/[\\:]/.test(value) && value.split('/').every(part =>
      !!part && part.trim() === part && part !== '.' && part !== '..' && part.length <= 255 &&
      !/^(?:\.git|\.env(?:\.(?!example$|template$|sample$).*)?|\.ssh|\.aws|\.netrc|\.npmrc|auth\.json|\.git-credentials)$/i.test(part))
}

function validTree(value: unknown): value is Tree {
  return record(value) && validPath(value.name) && !value.name.includes('/') &&
    (value.branch === null || (validPath(value.branch) && /^[A-Za-z0-9_.\/-]{1,768}$/.test(value.branch))) &&
    (value.commit === null || (typeof value.commit === 'string' && /^[a-f0-9]{40}$/.test(value.commit) && !/^0+$/.test(value.commit))) &&
    (value.branch !== null || value.commit !== null) && typeof value.current === 'boolean' && typeof value.locked === 'boolean'
}

function validChange(value: unknown): value is Change {
  return record(value) && validPath(value.path) && typeof value.status === 'string' &&
    /^(?:\?\?|[ AMTDU]{2})$/.test(value.status) && value.status !== '  '
}

function validLocalBranch(value: unknown): value is Branch {
  return record(value) && validPath(value.name) && /^[A-Za-z0-9_.\/-]{1,768}$/.test(value.name) &&
    typeof value.commit === 'string' && /^[a-f0-9]{40}$/.test(value.commit) && !/^0+$/.test(value.commit)
}

function parseReport(value: unknown): GitReport {
  if (!record(value) || typeof value.snapshot !== 'string' || !/^[0-9a-f]{64}$/.test(value.snapshot) ||
    !Array.isArray(value.trees) || value.trees.length > 64 || !value.trees.every(validTree) ||
    !Array.isArray(value.branches) || value.branches.length > 128 || !value.branches.every(validLocalBranch) ||
    typeof value.branchesPartial !== 'boolean' ||
    value.trees.filter(tree => tree.current).length !== 1 || new Set(value.trees.map(tree => tree.name)).size !== value.trees.length ||
    !Array.isArray(value.changes) || value.changes.length > 256 || !value.changes.every(validChange) ||
    typeof value.hidden !== 'number' || !Number.isSafeInteger(value.hidden) || value.hidden < 0 ||
    typeof value.truncated !== 'boolean' || typeof value.partial !== 'boolean' || typeof value.operation !== 'boolean') {
    throw Error('Invalid Git status')
  }
  return {
    snapshot: value.snapshot, trees: value.trees, changes: value.changes,
    branches: value.branches, branchesPartial: value.branchesPartial,
    hidden: value.hidden, truncated: value.truncated, partial: value.partial, operation: value.operation,
  }
}

function request({ projectId, boundAtMs }: Scope, action: object) {
  if (!Number.isSafeInteger(projectId) || projectId <= 0 || !Number.isSafeInteger(boundAtMs) || boundAtMs < 0) {
    throw Error('Invalid project binding')
  }
  return invoke<unknown>('project_git_request', { projectId, request: { boundAtMs, action } })
}

const inventory = {
  prepared: '0000', locked: '1000', branched: '0100', checkedOut: '0110', published: '0111',
} as const
type Artifact = 'missing' | 'verified' | 'changed'
type Phase = keyof typeof inventory
export type GitRecovery = {
  snapshot: string
  main: string
  folder: string
  branch: string
  commit: string
  lock: Artifact
  reference: Artifact
  checkout: Artifact
  registration: Artifact
  phase: Phase | null
  canFinish: boolean
  canClear: boolean
  alreadyBound: boolean
}
export type WorktreeResult = 'changed' | 'pending' | 'cancelled' | 'cleared'

function artifact(value: unknown): value is Artifact {
  return value === 'missing' || value === 'verified' || value === 'changed'
}

function phaseName(value: unknown): value is Phase {
  return typeof value === 'string' && Object.hasOwn(inventory, value)
}

function parseRecovery(raw: unknown): GitRecovery {
  if (!record(raw) || typeof raw.snapshot !== 'string' || !/^[0-9a-f]{64}$/.test(raw.snapshot) ||
      !validLocalBranch({ name: raw.branch, commit: raw.commit }) ||
      typeof raw.commit !== 'string' || typeof raw.branch !== 'string' || !validBranch(raw.branch) ||
      !validPath(raw.main) || raw.main.includes('/') || raw.main.startsWith('.') ||
      !validPath(raw.folder) || raw.folder !== raw.main + '-' + raw.branch ||
      !artifact(raw.lock) || !artifact(raw.reference) || !artifact(raw.checkout) || !artifact(raw.registration) ||
      (raw.phase !== null && !phaseName(raw.phase)) || typeof raw.canFinish !== 'boolean' ||
      typeof raw.canClear !== 'boolean' || typeof raw.alreadyBound !== 'boolean') {
    throw Error('Invalid recovery report')
  }
  const actual = [raw.lock, raw.reference, raw.checkout, raw.registration]
    .map(state => state === 'verified' ? '1' : state === 'missing' ? '0' : '?').join('')
  if ((raw.phase !== null && inventory[raw.phase] !== actual) ||
      (raw.alreadyBound && raw.phase !== 'published') ||
      (raw.canFinish && (!raw.phase || raw.alreadyBound)) ||
      (raw.canClear && raw.phase !== 'published' && actual !== '0000')) {
    throw Error('Inconsistent recovery report')
  }
  return {
    snapshot: raw.snapshot, main: raw.main, folder: raw.folder, branch: raw.branch, commit: raw.commit,
    lock: raw.lock, reference: raw.reference, checkout: raw.checkout, registration: raw.registration,
    phase: raw.phase, canFinish: raw.canFinish, canClear: raw.canClear, alreadyBound: raw.alreadyBound,
  }
}

export async function gitStatus(scope: Scope): Promise<GitReport | { recovery: GitRecovery }> {
  const status = await request(scope, { op: 'status' })
  if (record(status) && 'recovery' in status) {
    if (Object.keys(status).length !== 1) throw Error('Ambiguous Git status')
    return { recovery: parseRecovery(status.recovery) }
  }
  return parseReport(status)
}

function receipt(value: unknown, clearing = false): WorktreeResult {
  if (!record(value) || typeof value.changed !== 'boolean' ||
      ('pending' in value && (typeof value.pending !== 'boolean' || !value.changed)) ||
      ('cleared' in value && (value.cleared !== true || !clearing)) ||
      (clearing && value.changed)) throw Error('Unknown result')
  if (value.cleared) return 'cleared'
  return value.changed ? value.pending ? 'pending' : 'changed' : 'cancelled'
}

export type RecoveryDecision = 'finish' | 'clear'

export async function recoverWorktree(scope: Scope, report: GitRecovery, decision: RecoveryDecision) {
  const current = parseRecovery(report)
  if (!(decision === 'finish' && current.canFinish || decision === 'clear' && current.canClear)) {
    throw Error('Recovery unavailable')
  }
  const result = await request(scope, { op: 'recover', snapshot: current.snapshot, decision })
  return receipt(result, decision === 'clear')
}

type SourceHit = { path: string; first: number; line: number; lines: string[] }
export type SourceResults = { hits: SourceHit[]; limited: boolean }

export function validSourceQuery(text: string) {
  return [...text].length >= 2 && text === text.trim() && !control.test(text) &&
    new TextEncoder().encode(text).length <= 128
}

export async function findSource(scope: Scope, report: GitReport, needle: string): Promise<SourceResults> {
  if (!validSourceQuery(needle)) throw Error('Invalid query')
  const value = await request(scope, { op: 'search', snapshot: report.snapshot, needle })
  if (!record(value) || value.snapshot !== report.snapshot || typeof value.limited !== 'boolean' ||
      !Array.isArray(value.hits) || value.hits.length > 40) throw Error('Invalid search')
  const seen = new Set<string>()
  const hits = value.hits.map((hit): SourceHit => {
    if (!record(hit) || !validPath(hit.path) || hit.path.split('/').some(part => part.startsWith('.')) ||
        typeof hit.first !== 'number' || !Number.isSafeInteger(hit.first) || hit.first < 1 ||
        typeof hit.line !== 'number' || !Number.isSafeInteger(hit.line) || hit.line > 262144 ||
        hit.line < hit.first || hit.line > hit.first + 1 || !Array.isArray(hit.lines) ||
        hit.lines.length > 3 || hit.lines.length > hit.line - hit.first + 2 ||
        !hit.lines.every((line: unknown) => typeof line === 'string' && line.length <= 512 &&
          !control.test(line.replace(/\t/g, '')) && !/<\s*\/?\s*(?:system[-_]reminder|analysis|think|internal|tool_call|tool_result)\b/i.test(line)) ||
        !hit.lines[hit.line - hit.first]?.includes(needle)) throw Error('Invalid source excerpt')
    const key = hit.path + ':' + hit.line
    if (seen.has(key)) throw Error('Duplicate source excerpt')
    seen.add(key)
    return { path: hit.path, first: hit.first, line: hit.line, lines: hit.lines }
  })
  return { hits, limited: value.limited }
}

export type SourcePreview = {
  selection: SourceSelection
  text: string
  review: { ticket: string; proof: string }
}

// Request the same ordinal under the same snapshot. Never send a path or
// source text back as input. Display only a review that matches the local hit.
export async function previewSource(scope: Scope, report: GitReport, result: SourceResults, needle: string,
  index: number): Promise<SourcePreview> {
  const hit = result.hits[index]
  if (!hit || report.operation || report.partial || !validSourceQuery(needle)) throw 'ExcerptStale'
  const selection = { snapshot: report.snapshot, needle, hit: index }
  const end = hit.first + hit.lines.length - 1
  const text = '工作树摘录 · ' + hit.path + ' · 第 ' + hit.first + '–' + end + ' 行\n快照 ' +
    report.snapshot + '\n' + hit.lines.join('\n')
  try {
    const response = await requestTransfer(scope.projectId, scope.boundAtMs, 'previewGitExcerpt', { selection })
    const review = response?.review
    if (response?.text === text && typeof review?.ticket === 'string' && /^[0-9a-f]{48}$/.test(review.ticket) &&
        typeof review.proof === 'string' && /^[0-9a-f]{64}$/.test(review.proof)) {
      return { selection, text, review: { ticket: review.ticket, proof: review.proof } }
    }
  } catch {
    // Never forward arbitrary host errors or source bytes to a notice.
  }
  throw 'ExcerptStale'
}

export async function saveSource(scope: Scope, { selection, review }: SourcePreview) {
  try {
    const row = await requestTransfer(scope.projectId, scope.boundAtMs, 'confirmGitExcerpt', { selection, review })
    if (row?.version === 1 && typeof row.id === 'string' && /^[0-9a-f]{32}$/.test(row.id)) return
  } catch {
    // A transport error could happen after the insert. Never auto-retry.
  }
  throw 'ExcerptUnknown'
}

export type GitVerdict = 'accepted' | 'changes'
type GitReview = { stamp: string; revision: number; verdict: GitVerdict | null }
export type GitPatch = { change: number; text: string; review: GitReview | null }

function readReview(value: unknown): GitReview {
  if (!record(value) || typeof value.stamp !== 'string' || !/^[a-f0-9]{64}$/.test(value.stamp) ||
      typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      (value.verdict !== null && value.verdict !== 'accepted' && value.verdict !== 'changes') ||
      (value.revision === 0) !== (value.verdict === null)) throw Error('Invalid Git review')
  return { stamp: value.stamp, revision: value.revision, verdict: value.verdict }
}

function reviewable(report: GitReport) {
  return !report.truncated && !report.partial && !report.operation && !report.hidden
}

export async function gitDiff(scope: Scope, report: GitReport, change: number): Promise<GitPatch> {
  if (!Number.isSafeInteger(change) || !report.changes[change]) throw Error('Invalid file selection')
  const value = await request(scope, { op: 'diff', snapshot: report.snapshot, change })
  if (!record(value) || value.snapshot !== report.snapshot || value.change !== change ||
    typeof value.patch !== 'string' || !value.patch || value.patch.length > 96 * 1024 ||
    control.test(value.patch.replace(/[\r\n\t]/g, ''))) throw Error('Invalid Git diff')
  const review = reviewable(report) && 'review' in value ? readReview(value.review) : null
  return { change, text: value.patch, review }
}

export async function reviewDiff(scope: Scope, report: GitReport, patch: GitPatch, verdict: GitVerdict): Promise<GitPatch> {
  const { change } = patch
  const { stamp, revision, verdict: previous } = readReview(patch.review)
  if (!reviewable(report) || !Number.isSafeInteger(change) || !report.changes[change] ||
      (verdict !== 'accepted' && verdict !== 'changes') || previous === verdict ||
      revision === Number.MAX_SAFE_INTEGER) throw Error('Invalid review selection')
  const value = await request(scope, { op: 'review', snapshot: report.snapshot, change, stamp, revision, verdict })
  if (!record(value) || value.snapshot !== report.snapshot || value.change !== change) throw Error('Unconfirmed Git review')
  const review = readReview(value.review)
  if (review.stamp !== stamp || review.revision !== revision + 1 || review.verdict !== verdict) {
    throw Error('Unconfirmed Git review')
  }
  return { ...patch, review }
}

export function canChangeWorktree(report: GitReport) {
  return reviewable(report) && !report.changes.length
}

export function validBranch(branch: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(branch) && !branch.includes('..') &&
    !branch.endsWith('.') && !branch.toLowerCase().endsWith('.lock') && branch.toUpperCase() !== 'HEAD'
}

export async function changeWorktree(scope: Scope, report: GitReport, mutation: Mutation) {
  if (!canChangeWorktree(report)) throw Error('Unsafe selection')
  if (mutation.op === 'create') {
    if (!validBranch(mutation.branch) || !report.trees.some(tree => tree.current && tree.commit)) {
      throw Error('Invalid branch')
    }
  } else {
    const tree = report.trees[mutation.worktree]
    if (!tree || tree.current || tree.locked || !tree.commit) throw Error('Invalid worktree')
  }
  const result = await request(scope, { ...mutation, snapshot: report.snapshot })
  return receipt(result)
}

const statusNames: Record<string, string> = { M: '修改', A: '新增', T: '类型更改', D: '删除', U: '冲突' }

export function changeLabel(status: string) {
  if (status === '??') return '未跟踪'
  if (status.includes('U') || status === 'AA' || status === 'DD') return '冲突'
  const [index, working] = status
  return [index && index !== ' ' ? '已暂存' + statusNames[index] : null,
    working && working !== ' ' ? '已' + statusNames[working] : null].filter(Boolean).join(' · ')
}
