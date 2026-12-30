//! Shared domain models, IPC request/response contracts, and error taxonomy
//! for Studio Cloud & GitHub.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fmt;

/// Provenance marker distinguishing real remote observations from synthetic
/// test fixtures and local SQLite ledger reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EvidenceSource {
    LiveRemote,
    Synthetic,
    LocalReceiptStore,
}

impl EvidenceSource {
    pub fn is_live_remote(self) -> bool {
        matches!(self, Self::LiveRemote)
    }
}

/// Supported cloud and GitHub execution providers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CloudProvider {
    CodexCloud,
    AntigravityRemote,
    GithubCodespaces,
    GithubActions,
}

impl CloudProvider {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::CodexCloud => "codex-cloud",
            Self::AntigravityRemote => "antigravity-remote",
            Self::GithubCodespaces => "github-codespaces",
            Self::GithubActions => "github-actions",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::CodexCloud => "Codex Cloud",
            Self::AntigravityRemote => "Antigravity Remote",
            Self::GithubCodespaces => "GitHub Codespaces",
            Self::GithubActions => "GitHub Actions",
        }
    }
}

/// Lifecycle state for a persisted cloud/GitHub task receipt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReceiptStatus {
    Submitting,
    SubmissionOutcomeUnknown,
    Accepted,
    Running,
    Succeeded,
    Failed,
    PermissionDenied,
    RemoteUnavailable,
    Cancelled,
}

impl ReceiptStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Submitting => "submitting",
            Self::SubmissionOutcomeUnknown => "submission_outcome_unknown",
            Self::Accepted => "accepted",
            Self::Running => "running",
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::PermissionDenied => "permission_denied",
            Self::RemoteUnavailable => "remote_unavailable",
            Self::Cancelled => "cancelled",
        }
    }

    pub fn from_db(value: &str) -> Result<Self, String> {
        match value {
            "submitting" => Ok(Self::Submitting),
            "submission_outcome_unknown" => Ok(Self::SubmissionOutcomeUnknown),
            "accepted" => Ok(Self::Accepted),
            "running" => Ok(Self::Running),
            "succeeded" => Ok(Self::Succeeded),
            "failed" => Ok(Self::Failed),
            "permission_denied" => Ok(Self::PermissionDenied),
            "remote_unavailable" => Ok(Self::RemoteUnavailable),
            "cancelled" => Ok(Self::Cancelled),
            other => Err(format!("未知回执状态: {other}")),
        }
    }

    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            Self::Succeeded | Self::Failed | Self::PermissionDenied | Self::Cancelled
        )
    }

    pub fn blocks_same_key_resubmit(self) -> bool {
        matches!(
            self,
            Self::Submitting
                | Self::SubmissionOutcomeUnknown
                | Self::Accepted
                | Self::Running
        )
    }

    pub fn blocks_target_resubmit(self) -> bool {
        matches!(self, Self::Submitting | Self::SubmissionOutcomeUnknown)
    }
}

/// Durable receipt keyed by repository, environment, and native task ID.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudReceipt {
    pub receipt_id: String,
    pub idempotency_key: String,
    pub provider: CloudProvider,
    pub project_id: Option<i64>,
    pub repository: String,
    pub environment: String,
    pub native_task_id: Option<String>,
    pub workflow_or_target: String,
    pub branch: String,
    pub commit_sha: Option<String>,
    pub pr_number: Option<u64>,
    pub status: ReceiptStatus,
    pub status_detail: String,
    pub evidence_source: EvidenceSource,
    pub web_url: Option<String>,
    pub billable_authorized: bool,
    pub resubmit_blocked: bool,
    pub recovered_after_exit: bool,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub last_queried_at_ms: Option<i64>,
}

/// Filter criteria for restart-safe receipt queries.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptFilter {
    pub repository: Option<String>,
    pub environment: Option<String>,
    pub native_task_id: Option<String>,
    pub provider: Option<CloudProvider>,
    pub only_blocked: bool,
}

/// Structured error categories returned across the IPC boundary.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CloudErrorKind {
    InvalidInput,
    AuthorizationRequired,
    ResubmitBlocked,
    PermissionDenied,
    AuthRequired,
    RemoteFailed,
    SubmissionOutcomeUnknown,
    CliUnavailable,
    StorageError,
}

/// Structured, serializable error payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudError {
    pub kind: CloudErrorKind,
    pub message: String,
    pub retryable: bool,
    pub receipt_id: Option<String>,
    pub resubmit_blocked: bool,
}

impl CloudError {
    pub fn new(kind: CloudErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            retryable: matches!(kind, CloudErrorKind::RemoteFailed),
            receipt_id: None,
            resubmit_blocked: matches!(
                kind,
                CloudErrorKind::ResubmitBlocked | CloudErrorKind::SubmissionOutcomeUnknown
            ),
        }
    }

    pub fn with_receipt(mut self, receipt_id: impl Into<String>, blocked: bool) -> Self {
        self.receipt_id = Some(receipt_id.into());
        self.resubmit_blocked = blocked;
        self
    }

    pub fn retryable(mut self, retryable: bool) -> Self {
        self.retryable = retryable;
        self
    }
}

impl fmt::Display for CloudError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for CloudError {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchSummary {
    pub name: String,
    pub commit_sha: String,
    pub protected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitSummary {
    pub sha: String,
    pub short_sha: String,
    pub message: String,
    pub author: String,
    pub date: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CiCheckSummary {
    pub name: String,
    pub status: String,
    pub conclusion: Option<String>,
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestDetail {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub head_ref_name: String,
    pub base_ref_name: String,
    pub head_ref_oid: Option<String>,
    pub is_draft: Option<bool>,
    pub url: Option<String>,
    pub updated_at: Option<String>,
    pub checks: Vec<CiCheckSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CiJobSummary {
    pub database_id: Option<u64>,
    pub name: String,
    pub status: String,
    pub conclusion: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CiArtifactSummary {
    pub id: u64,
    pub name: String,
    pub size_in_bytes: u64,
    pub expired: bool,
    pub created_at: Option<String>,
    pub download_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRunDetail {
    pub database_id: u64,
    pub name: String,
    pub workflow_name: Option<String>,
    pub status: String,
    pub conclusion: Option<String>,
    pub head_branch: String,
    pub head_sha: Option<String>,
    pub event: Option<String>,
    pub url: Option<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
    pub jobs: Vec<CiJobSummary>,
    pub artifacts: Vec<CiArtifactSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowSummary {
    pub id: u64,
    pub name: String,
    pub path: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueItem {
    pub number: u64,
    pub title: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodespaceSummary {
    pub name: String,
    pub display_name: Option<String>,
    pub repository: Option<String>,
    pub state: String,
    pub machine_name: Option<String>,
    pub last_used_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogExcerpt {
    pub repository: String,
    pub native_task_id: String,
    pub failed_only: bool,
    pub text: String,
    pub line_count: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactReference {
    pub title: String,
    pub text: String,
    pub repository: String,
    pub environment: String,
    pub native_task_id: Option<String>,
    pub branch: Option<String>,
    pub commit_sha: Option<String>,
    pub pr_number: Option<u64>,
    pub evidence_source: EvidenceSource,
}

/// Mirrors `apps/desktop/src/studio/model.ts` `Launch` contract so mainline can
/// pass `plan.launch` directly to `Studio`'s `launch(title, options)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioLaunchOptions {
    pub tool: String,
    pub project: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeLaunchPlan {
    pub title: String,
    pub launch: StudioLaunchOptions,
    pub warning: String,
    pub receipt: Option<CloudReceipt>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalRepoDiscovery {
    pub work_dir: Option<String>,
    pub git_dir: String,
    pub is_bare: bool,
    pub bound_repository: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoOverview {
    pub repository: String,
    pub branch: Option<String>,
    pub workflows: Vec<WorkflowSummary>,
    pub runs: Vec<WorkflowRunDetail>,
    pub pull_requests: Vec<PullRequestDetail>,
    pub issues: Vec<IssueItem>,
    pub branches: Vec<BranchSummary>,
    pub commits: Vec<CommitSummary>,
    pub local_discovery: Option<LocalRepoDiscovery>,
    pub partial_errors: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverSessionResult {
    pub recovered_count: usize,
    pub blocked_receipts: Vec<CloudReceipt>,
    pub receipts: Vec<CloudReceipt>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReconcileResolution {
    Accepted,
    Running,
    Succeeded,
    Failed,
    PermissionDenied,
    Cancelled,
    ConfirmedNotSubmitted,
}

/// Complete tagged IPC request union handled by `cloud_request`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum CloudAction {
    RecoverSession,
    ListReceipts {
        #[serde(default)]
        repository: Option<String>,
        #[serde(default)]
        environment: Option<String>,
        #[serde(default)]
        native_task_id: Option<String>,
        #[serde(default)]
        provider: Option<CloudProvider>,
        #[serde(default)]
        only_blocked: bool,
    },
    RecordManualReceipt {
        provider: CloudProvider,
        #[serde(default)]
        project_id: Option<i64>,
        repository: String,
        environment: String,
        native_task_id: String,
        #[serde(default)]
        workflow_or_target: Option<String>,
        #[serde(default)]
        branch: Option<String>,
        #[serde(default)]
        commit_sha: Option<String>,
        #[serde(default)]
        pr_number: Option<u64>,
        #[serde(default)]
        web_url: Option<String>,
        #[serde(default)]
        note: Option<String>,
    },
    ReconcileReceipt {
        receipt_id: String,
        #[serde(default)]
        native_task_id: Option<String>,
        resolution: ReconcileResolution,
        #[serde(default)]
        note: Option<String>,
    },
    QueryRepoOverview {
        #[serde(default)]
        project_id: Option<i64>,
        repository: String,
        #[serde(default)]
        branch: Option<String>,
    },
    QueryRunStatus {
        #[serde(default)]
        receipt_id: Option<String>,
        repository: String,
        native_task_id: String,
    },
    QueryRunLog {
        repository: String,
        native_task_id: String,
        #[serde(default)]
        failed_only: bool,
        #[serde(default)]
        max_lines: Option<usize>,
    },
    QueryPullRequests {
        repository: String,
        #[serde(default)]
        branch: Option<String>,
        #[serde(default)]
        state: Option<String>,
    },
    QueryBranchesAndCommits {
        repository: String,
        #[serde(default)]
        branch: Option<String>,
    },
    QueryCodespaces {
        #[serde(default)]
        repository: Option<String>,
    },
    SubmitWorkflow {
        #[serde(default)]
        project_id: Option<i64>,
        repository: String,
        environment: String,
        workflow: String,
        branch: String,
        idempotency_key: String,
        authorization_confirmed: bool,
    },
    PrepareNativeLaunch {
        provider: CloudProvider,
        #[serde(default)]
        project_id: Option<i64>,
        repository: String,
        environment: String,
        #[serde(default)]
        target: Option<String>,
        #[serde(default)]
        branch: Option<String>,
        idempotency_key: String,
        authorization_confirmed: bool,
    },
    BuildReference {
        #[serde(default)]
        receipt_id: Option<String>,
        repository: String,
        environment: String,
        #[serde(default)]
        native_task_id: Option<String>,
        #[serde(default)]
        branch: Option<String>,
        #[serde(default)]
        commit_sha: Option<String>,
        #[serde(default)]
        pr_number: Option<u64>,
        #[serde(default)]
        ci_summary: Option<String>,
        #[serde(default)]
        log_excerpt: Option<String>,
        #[serde(default)]
        url: Option<String>,
    },
}

impl CloudAction {
    pub fn is_mutating_remote_or_billable(&self) -> bool {
        matches!(
            self,
            Self::SubmitWorkflow { .. } | Self::PrepareNativeLaunch { .. }
        )
    }
}

/// Uniform IPC response envelope with explicit provenance metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudResponse {
    pub evidence_source: EvidenceSource,
    pub live_remote: bool,
    pub notice: String,
    pub payload: Value,
}

impl CloudResponse {
    pub fn new(
        evidence_source: EvidenceSource,
        notice: impl Into<String>,
        payload: impl Serialize,
    ) -> Result<Self, CloudError> {
        let value = serde_json::to_value(payload).map_err(|err| {
            CloudError::new(
                CloudErrorKind::StorageError,
                format!("序列化云端响应失败: {err}"),
            )
        })?;
        Ok(Self {
            evidence_source,
            live_remote: evidence_source.is_live_remote(),
            notice: notice.into(),
            payload: value,
        })
    }
}
