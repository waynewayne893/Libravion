import type { Launch, Reference } from '../model'

export type EvidenceSource = 'live_remote' | 'synthetic' | 'local_receipt_store'

export type CloudProvider =
  | 'codex-cloud'
  | 'antigravity-remote'
  | 'github-codespaces'
  | 'github-actions'

export type ReceiptStatus =
  | 'submitting'
  | 'submission_outcome_unknown'
  | 'accepted'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'permission_denied'
  | 'remote_unavailable'
  | 'cancelled'

export type CloudErrorKind =
  | 'invalid_input'
  | 'authorization_required'
  | 'resubmit_blocked'
  | 'permission_denied'
  | 'auth_required'
  | 'remote_failed'
  | 'submission_outcome_unknown'
  | 'cli_unavailable'
  | 'storage_error'

export type CloudError = {
  kind: CloudErrorKind
  message: string
  retryable: boolean
  receiptId: string | null
  resubmitBlocked: boolean
}

export type CloudReceipt = {
  receiptId: string
  idempotencyKey: string
  provider: CloudProvider
  projectId: number | null
  repository: string
  environment: string
  nativeTaskId: string | null
  workflowOrTarget: string
  branch: string
  commitSha: string | null
  prNumber: number | null
  status: ReceiptStatus
  statusDetail: string
  evidenceSource: EvidenceSource
  webUrl: string | null
  billableAuthorized: boolean
  resubmitBlocked: boolean
  recoveredAfterExit: boolean
  createdAtMs: number
  updatedAtMs: number
  lastQueriedAtMs: number | null
}

export type BranchSummary = {
  name: string
  commitSha: string
  protected: boolean
}

export type CommitSummary = {
  sha: string
  shortSha: string
  message: string
  author: string
  date: string
  url: string | null
}

export type CiCheckSummary = {
  name: string
  status: string
  conclusion: string | null
  url: string | null
}

export type PullRequestDetail = {
  number: number
  title: string
  state: string
  headRefName: string
  baseRefName: string
  headRefOid: string | null
  isDraft: boolean | null
  url: string | null
  updatedAt: string | null
  checks: CiCheckSummary[]
}

export type CiJobSummary = {
  databaseId: number | null
  name: string
  status: string
  conclusion: string | null
  startedAt: string | null
  completedAt: string | null
  url: string | null
}

export type CiArtifactSummary = {
  id: number
  name: string
  sizeInBytes: number
  expired: boolean
  createdAt: string | null
  downloadUrl: string | null
}

export type WorkflowRunDetail = {
  databaseId: number
  name: string
  workflowName: string | null
  status: string
  conclusion: string | null
  headBranch: string
  headSha: string | null
  event: string | null
  url: string | null
  createdAt: string | null
  updatedAt: string | null
  jobs: CiJobSummary[]
  artifacts: CiArtifactSummary[]
}

export type WorkflowSummary = {
  id: number
  name: string
  path: string
  state: string
}

export type IssueItem = {
  number: number
  title: string
  state: string
}

export type CodespaceSummary = {
  name: string
  displayName: string | null
  repository: string | null
  state: string
  machineName: string | null
  lastUsedAt: string | null
}

export type LogExcerpt = {
  repository: string
  nativeTaskId: string
  failedOnly: boolean
  text: string
  lineCount: number
  truncated: boolean
}

export type ArtifactReference = {
  title: string
  text: string
  repository: string
  environment: string
  nativeTaskId: string | null
  branch: string | null
  commitSha: string | null
  prNumber: number | null
  evidenceSource: EvidenceSource
}

export type NativeLaunchPlan = {
  title: string
  launch: Launch
  warning: string
  receipt: CloudReceipt | null
}

export type LocalRepoDiscovery = {
  workDir: string | null
  gitDir: string
  isBare: boolean
  boundRepository: string | null
}

export type RepoOverview = {
  repository: string
  branch: string | null
  workflows: WorkflowSummary[]
  runs: WorkflowRunDetail[]
  pullRequests: PullRequestDetail[]
  issues: IssueItem[]
  branches: BranchSummary[]
  commits: CommitSummary[]
  localDiscovery: LocalRepoDiscovery | null
  partialErrors: string[]
}

export type RecoverSessionResult = {
  recoveredCount: number
  blockedReceipts: CloudReceipt[]
  receipts: CloudReceipt[]
}

export type ReconcileResolution =
  | 'accepted'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'permission_denied'
  | 'cancelled'
  | 'confirmed_not_submitted'

export type CloudAction =
  | { op: 'recoverSession' }
  | {
      op: 'listReceipts'
      repository?: string | null | undefined
      environment?: string | null | undefined
      nativeTaskId?: string | null | undefined
      provider?: CloudProvider | null | undefined
      onlyBlocked?: boolean | undefined
    }
  | {
      op: 'recordManualReceipt'
      provider: CloudProvider
      projectId?: number | null | undefined
      repository: string
      environment: string
      nativeTaskId: string
      workflowOrTarget?: string | null | undefined
      branch?: string | null | undefined
      commitSha?: string | null | undefined
      prNumber?: number | null | undefined
      webUrl?: string | null | undefined
      note?: string | null | undefined
    }
  | {
      op: 'reconcileReceipt'
      receiptId: string
      nativeTaskId?: string | null | undefined
      resolution: ReconcileResolution
      note?: string | null | undefined
    }
  | {
      op: 'queryRepoOverview'
      projectId?: number | null | undefined
      repository: string
      branch?: string | null | undefined
    }
  | {
      op: 'queryRunStatus'
      receiptId?: string | null | undefined
      repository: string
      nativeTaskId: string
    }
  | {
      op: 'queryRunLog'
      repository: string
      nativeTaskId: string
      failedOnly?: boolean | undefined
      maxLines?: number | undefined
    }
  | {
      op: 'queryPullRequests'
      repository: string
      branch?: string | null | undefined
      state?: string | null | undefined
    }
  | {
      op: 'queryBranchesAndCommits'
      repository: string
      branch?: string | null | undefined
    }
  | {
      op: 'queryCodespaces'
      repository?: string | null | undefined
    }
  | {
      op: 'submitWorkflow'
      projectId?: number | null | undefined
      repository: string
      environment: string
      workflow: string
      branch: string
      idempotencyKey: string
      authorizationConfirmed: boolean
    }
  | {
      op: 'prepareNativeLaunch'
      provider: CloudProvider
      projectId?: number | null | undefined
      repository: string
      environment: string
      target?: string | null | undefined
      branch?: string | null | undefined
      idempotencyKey: string
      authorizationConfirmed: boolean
    }
  | {
      op: 'buildReference'
      receiptId?: string | null | undefined
      repository: string
      environment: string
      nativeTaskId?: string | null | undefined
      branch?: string | null | undefined
      commitSha?: string | null | undefined
      prNumber?: number | null | undefined
      ciSummary?: string | null | undefined
      logExcerpt?: string | null | undefined
      url?: string | null | undefined
    }

export type CloudResponse<T = unknown> = {
  evidenceSource: EvidenceSource
  liveRemote: boolean
  notice: string
  payload: T
}

export type CloudTransport = <T = unknown>(action: CloudAction) => Promise<CloudResponse<T>>

export type CloudPanelProps = {
  project: number | null
  launch: (title: string, options: Launch) => void
  reference: Reference
  transport?: CloudTransport | undefined
}
