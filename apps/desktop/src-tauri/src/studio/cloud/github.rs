//! GitHub CLI (`gh`) argv builders, strict validators, JSON parsers (reusing
//! `crate::github_cli`), bounded log sanitizer, and failure classification.

use super::model::{
    BranchSummary, CiArtifactSummary, CiCheckSummary, CiJobSummary, CloudError, CloudErrorKind,
    CodespaceSummary, CommitSummary, IssueItem, LocalRepoDiscovery, LogExcerpt, PullRequestDetail,
    ReceiptStatus, WorkflowRunDetail, WorkflowSummary,
};
use super::runner::CommandOutput;
use crate::github_cli::{
    discover_repository, parse_gh_issue_list, parse_gh_pr_list, parse_gh_run_list,
};
use serde::Deserialize;
use std::path::Path;

const MAX_LOG_BYTES: usize = 256 * 1024;
const DEFAULT_MAX_LOG_LINES: usize = 200;
const HARD_MAX_LOG_LINES: usize = 1000;

fn safe_segment(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 180
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
        && !value.contains("..")
}

pub fn validate_repo(repo: &str) -> Result<String, CloudError> {
    let trimmed = repo.trim();
    let mut parts = trimmed.split('/');
    let Some(owner) = parts.next() else {
        return Err(invalid("请填写有效的 GitHub 仓库 owner/repo"));
    };
    let Some(name) = parts.next() else {
        return Err(invalid("请填写有效的 GitHub 仓库 owner/repo"));
    };
    if parts.next().is_some() || !safe_segment(owner) || !safe_segment(name) {
        return Err(invalid("GitHub 仓库格式必须为 owner/repo，且不含非法字符"));
    }
    Ok(format!("{owner}/{name}"))
}

pub fn validate_branch(branch: &str) -> Result<String, CloudError> {
    let trimmed = branch.trim();
    if trimmed.is_empty()
        || trimmed.len() > 200
        || trimmed.starts_with('-')
        || trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.contains("..")
        || trimmed.contains("//")
        || !trimmed.split('/').all(safe_segment)
    {
        return Err(invalid("分支名称不合法，请避免特殊字符、空白或前导 '-'"));
    }
    Ok(trimmed.to_owned())
}

pub fn validate_workflow(workflow: &str) -> Result<String, CloudError> {
    let trimmed = workflow.trim();
    if !safe_segment(trimmed) || (!trimmed.ends_with(".yml") && !trimmed.ends_with(".yaml")) {
        return Err(invalid("工作流文件名必须以 .yml 或 .yaml 结尾，且不含路径遍历"));
    }
    Ok(trimmed.to_owned())
}

pub fn validate_run_id(run_id: &str) -> Result<String, CloudError> {
    let trimmed = run_id.trim();
    if trimmed.is_empty() || trimmed.len() > 20 || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid("运行编号必须为 1 至 20 位纯数字"));
    }
    Ok(trimmed.to_owned())
}

pub fn validate_env_id(env: &str) -> Result<String, CloudError> {
    let trimmed = env.trim();
    if trimmed.is_empty()
        || trimmed.len() > 120
        || trimmed.starts_with('-')
        || trimmed.contains("..")
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.:/".contains(&b))
    {
        return Err(invalid("环境名称不合法（仅允许字母、数字及 _ - . : /）"));
    }
    Ok(trimmed.to_owned())
}

pub fn validate_native_task_id(task_id: &str) -> Result<String, CloudError> {
    let trimmed = task_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 180
        || trimmed.starts_with('-')
        || trimmed.contains("..")
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.:/".contains(&b))
    {
        return Err(invalid("原生任务 ID 格式不合法"));
    }
    Ok(trimmed.to_owned())
}

pub fn validate_idempotency_key(key: &str) -> Result<String, CloudError> {
    let trimmed = key.trim();
    if trimmed.len() < 8
        || trimmed.len() > 128
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-:.".contains(&b))
    {
        return Err(invalid("幂等键长度须为 8 至 128 字符，仅允许字母、数字及 _ - : ."));
    }
    Ok(trimmed.to_owned())
}

pub fn validate_optional_sha(sha: Option<&str>) -> Result<Option<String>, CloudError> {
    let Some(raw) = sha.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if !(7..=40).contains(&raw.len()) || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(invalid("Commit SHA 必须为 7 至 40 位十六进制字符"));
    }
    Ok(Some(raw.to_ascii_lowercase()))
}

pub fn validate_pr_state(state: Option<&str>) -> Result<&'static str, CloudError> {
    match state.map(str::trim).filter(|s| !s.is_empty()) {
        None | Some("open") | Some("OPEN") => Ok("open"),
        Some("closed") | Some("CLOSED") => Ok("closed"),
        Some("merged") | Some("MERGED") => Ok("merged"),
        Some("all") | Some("ALL") => Ok("all"),
        Some(_) => Err(invalid("PR 状态仅支持 open、closed、merged 或 all")),
    }
}

pub fn validate_https_github_url(url: Option<&str>) -> Result<Option<String>, CloudError> {
    let Some(raw) = url.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if raw.len() > 512 || !raw.starts_with("https://") || raw.chars().any(char::is_whitespace) {
        return Err(invalid("回执链接必须为不含空白的 HTTPS URL"));
    }
    Ok(Some(raw.to_owned()))
}

fn invalid(msg: &'static str) -> CloudError {
    CloudError::new(CloudErrorKind::InvalidInput, msg)
}

/// Reuses `crate::github_cli::discover_repository` backed by `gix-discover`.
pub fn discover_local_repo(start: &Path, bound_repo: Option<String>) -> Option<LocalRepoDiscovery> {
    let found = discover_repository(start)?;
    Some(LocalRepoDiscovery {
        work_dir: found.work_dir.map(|p| p.display().to_string()),
        git_dir: found.git_dir.display().to_string(),
        is_bare: found.is_bare,
        bound_repository: bound_repo,
    })
}

// --- Pure `gh` argv builders (no shell interpolation) ---

pub fn workflow_list_args(repo: &str) -> Vec<String> {
    vec![
        "workflow".into(),
        "list".into(),
        "--repo".into(),
        repo.into(),
        "--json".into(),
        "id,name,path,state".into(),
    ]
}

pub fn run_list_args(repo: &str, branch: Option<&str>, limit: u32) -> Vec<String> {
    let mut args = vec![
        "run".into(),
        "list".into(),
        "--repo".into(),
        repo.into(),
        "--limit".into(),
        limit.clamp(1, 50).to_string(),
    ];
    if let Some(b) = branch {
        args.push("--branch".into());
        args.push(b.into());
    }
    args.extend([
        "--json".into(),
        "databaseId,name,status,conclusion,headBranch,headSha,event,url,workflowName,createdAt,updatedAt".into(),
    ]);
    args
}

pub fn run_view_args(repo: &str, run_id: &str) -> Vec<String> {
    vec![
        "run".into(),
        "view".into(),
        run_id.into(),
        "--repo".into(),
        repo.into(),
        "--json".into(),
        "databaseId,name,workflowName,status,conclusion,headBranch,headSha,event,url,createdAt,updatedAt,jobs".into(),
    ]
}

pub fn run_log_args(repo: &str, run_id: &str, failed_only: bool) -> Vec<String> {
    let mut args = vec![
        "run".into(),
        "view".into(),
        run_id.into(),
        "--repo".into(),
        repo.into(),
    ];
    if failed_only {
        args.push("--log-failed".into());
    } else {
        args.push("--log".into());
    }
    args
}

pub fn run_artifacts_args(repo: &str, run_id: &str) -> Vec<String> {
    vec![
        "api".into(),
        format!("repos/{repo}/actions/runs/{run_id}/artifacts?per_page=30"),
    ]
}

pub fn pr_list_args(repo: &str, state: &str, branch: Option<&str>, limit: u32) -> Vec<String> {
    let mut args = vec![
        "pr".into(),
        "list".into(),
        "--repo".into(),
        repo.into(),
        "--state".into(),
        state.into(),
        "--limit".into(),
        limit.clamp(1, 50).to_string(),
    ];
    if let Some(b) = branch {
        args.push("--head".into());
        args.push(b.into());
    }
    args.extend([
        "--json".into(),
        "number,title,state,headRefName,baseRefName,headRefOid,isDraft,url,updatedAt,statusCheckRollup".into(),
    ]);
    args
}

pub fn issue_list_args(repo: &str, limit: u32) -> Vec<String> {
    vec![
        "issue".into(),
        "list".into(),
        "--repo".into(),
        repo.into(),
        "--limit".into(),
        limit.clamp(1, 30).to_string(),
        "--json".into(),
        "number,title,state".into(),
    ]
}

pub fn branches_args(repo: &str) -> Vec<String> {
    vec![
        "api".into(),
        format!("repos/{repo}/branches?per_page=30"),
    ]
}

pub fn commits_args(repo: &str, branch: Option<&str>) -> Vec<String> {
    let endpoint = match branch {
        Some(b) => format!("repos/{repo}/commits?sha={b}&per_page=15"),
        None => format!("repos/{repo}/commits?per_page=15"),
    };
    vec!["api".into(), endpoint]
}

pub fn codespace_list_args(repo: Option<&str>) -> Vec<String> {
    let mut args = vec!["codespace".into(), "list".into()];
    if let Some(r) = repo {
        args.push("--repo".into());
        args.push(r.into());
    }
    args.extend([
        "--limit".into(),
        "20".into(),
        "--json".into(),
        "name,displayName,repository,state,machineName,lastUsedAt".into(),
    ]);
    args
}

/// A dispatch can finish before indexing, or race another user. Only
/// associate an unambiguous URL returned by this invocation of gh.
pub fn dispatch_run_id(repo: &str, stdout: &str) -> Option<String> {
    let prefix = format!("https://github.com/{repo}/actions/runs/");
    let raw = stdout.trim();
    let raw = raw.strip_suffix('/').unwrap_or(raw);
    if !raw.get(..prefix.len())?.eq_ignore_ascii_case(&prefix) {
        return None;
    }
    let id = &raw[prefix.len()..];
    let number = id.parse::<u64>().ok()?;
    (number != 0 && number.to_string() == id).then(|| id.to_owned())
}

pub fn workflow_run_args(repo: &str, workflow: &str, branch: &str) -> Vec<String> {
    vec![
        "workflow".into(),
        "run".into(),
        workflow.into(),
        "--repo".into(),
        repo.into(),
        "--ref".into(),
        branch.into(),
    ]
}

// --- JSON parsers (reusing crate::github_cli parsers for base projections) ---

pub fn parse_workflows(raw: &str) -> Result<Vec<WorkflowSummary>, CloudError> {
    serde_json::from_str(raw).map_err(|err| {
        CloudError::new(
            CloudErrorKind::RemoteFailed,
            format!("解析 GitHub workflows JSON 失败: {err}"),
        )
    })
}

pub fn parse_issues(raw: &str) -> Result<Vec<IssueItem>, CloudError> {
    let parsed = parse_gh_issue_list(raw)
        .map_err(|err| CloudError::new(CloudErrorKind::RemoteFailed, err))?;
    Ok(parsed
        .into_iter()
        .map(|i| IssueItem {
            number: i.number,
            title: i.title,
            state: i.state,
        })
        .collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCheckItem {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    context: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    details_url: Option<String>,
    #[serde(default)]
    target_url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPullRequest {
    number: u64,
    title: String,
    state: String,
    head_ref_name: String,
    base_ref_name: String,
    #[serde(default)]
    head_ref_oid: Option<String>,
    #[serde(default)]
    is_draft: Option<bool>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    status_check_rollup: Option<Vec<RawCheckItem>>,
}

pub fn parse_pull_requests(raw: &str) -> Result<Vec<PullRequestDetail>, CloudError> {
    // Always validate base projection contract via shared `crate::github_cli`.
    let base = parse_gh_pr_list(raw)
        .map_err(|err| CloudError::new(CloudErrorKind::RemoteFailed, err))?;
    let extended: Vec<RawPullRequest> = serde_json::from_str(raw).map_err(|err| {
        CloudError::new(
            CloudErrorKind::RemoteFailed,
            format!("解析 PR 详情 JSON 失败: {err}"),
        )
    })?;
    Ok(extended
        .into_iter()
        .zip(base)
        .map(|(ext, b)| PullRequestDetail {
            number: b.number,
            title: b.title,
            state: b.state,
            head_ref_name: b.head_ref_name,
            base_ref_name: b.base_ref_name,
            head_ref_oid: ext.head_ref_oid,
            is_draft: b.is_draft.or(ext.is_draft),
            url: ext.url,
            updated_at: ext.updated_at,
            checks: ext
                .status_check_rollup
                .unwrap_or_default()
                .into_iter()
                .map(|c| CiCheckSummary {
                    name: c.name.or(c.context).unwrap_or_else(|| "check".into()),
                    status: c
                        .status
                        .or(c.state)
                        .unwrap_or_else(|| "unknown".into()),
                    conclusion: c.conclusion,
                    url: c.details_url.or(c.target_url),
                })
                .collect(),
        })
        .collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawJob {
    #[serde(default)]
    database_id: Option<u64>,
    name: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    started_at: Option<String>,
    #[serde(default)]
    completed_at: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRun {
    database_id: u64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    workflow_name: Option<String>,
    #[serde(default)]
    status: String,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    head_branch: String,
    #[serde(default)]
    head_sha: Option<String>,
    #[serde(default)]
    event: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    jobs: Vec<RawJob>,
}

pub fn parse_run_list(raw: &str) -> Result<Vec<WorkflowRunDetail>, CloudError> {
    let base = parse_gh_run_list(raw)
        .map_err(|err| CloudError::new(CloudErrorKind::RemoteFailed, err))?;
    let extended: Vec<RawRun> = serde_json::from_str(raw).map_err(|err| {
        CloudError::new(
            CloudErrorKind::RemoteFailed,
            format!("解析 CI 运行列表 JSON 失败: {err}"),
        )
    })?;
    Ok(extended
        .into_iter()
        .zip(base)
        .map(|(ext, b)| WorkflowRunDetail {
            database_id: b.database_id,
            name: b.name,
            workflow_name: ext.workflow_name,
            status: b.status,
            conclusion: b.conclusion,
            head_branch: b.head_branch,
            head_sha: ext.head_sha,
            event: ext.event,
            url: ext.url,
            created_at: ext.created_at,
            updated_at: ext.updated_at,
            jobs: map_jobs(ext.jobs),
            artifacts: Vec::new(),
        })
        .collect())
}

pub fn parse_run_view(raw: &str) -> Result<WorkflowRunDetail, CloudError> {
    let ext: RawRun = serde_json::from_str(raw).map_err(|err| {
        CloudError::new(
            CloudErrorKind::RemoteFailed,
            format!("解析 CI 运行详情 JSON 失败: {err}"),
        )
    })?;
    Ok(WorkflowRunDetail {
        database_id: ext.database_id,
        name: ext
            .name
            .or_else(|| ext.workflow_name.clone())
            .unwrap_or_else(|| format!("run-{}", ext.database_id)),
        workflow_name: ext.workflow_name,
        status: ext.status,
        conclusion: ext.conclusion,
        head_branch: ext.head_branch,
        head_sha: ext.head_sha,
        event: ext.event,
        url: ext.url,
        created_at: ext.created_at,
        updated_at: ext.updated_at,
        jobs: map_jobs(ext.jobs),
        artifacts: Vec::new(),
    })
}

fn map_jobs(raw: Vec<RawJob>) -> Vec<CiJobSummary> {
    raw.into_iter()
        .map(|j| CiJobSummary {
            database_id: j.database_id,
            name: j.name,
            status: j.status,
            conclusion: j.conclusion,
            started_at: j.started_at,
            completed_at: j.completed_at,
            url: j.url,
        })
        .collect()
}

#[derive(Deserialize)]
struct RawArtifactEnvelope {
    #[serde(default)]
    artifacts: Vec<RawArtifact>,
}

#[derive(Deserialize)]
struct RawArtifact {
    id: u64,
    name: String,
    #[serde(default)]
    size_in_bytes: u64,
    #[serde(default)]
    expired: bool,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    archive_download_url: Option<String>,
}

pub fn parse_artifacts(raw: &str) -> Result<Vec<CiArtifactSummary>, CloudError> {
    let env: RawArtifactEnvelope = serde_json::from_str(raw).map_err(|err| {
        CloudError::new(
            CloudErrorKind::RemoteFailed,
            format!("解析 CI 成果 JSON 失败: {err}"),
        )
    })?;
    Ok(env
        .artifacts
        .into_iter()
        .map(|a| CiArtifactSummary {
            id: a.id,
            name: a.name,
            size_in_bytes: a.size_in_bytes,
            expired: a.expired,
            created_at: a.created_at,
            download_url: a.archive_download_url,
        })
        .collect())
}

#[derive(Deserialize)]
struct RawBranchCommit {
    sha: String,
}

#[derive(Deserialize)]
struct RawBranch {
    name: String,
    commit: RawBranchCommit,
    #[serde(default)]
    protected: bool,
}

pub fn parse_branches(raw: &str) -> Result<Vec<BranchSummary>, CloudError> {
    let items: Vec<RawBranch> = serde_json::from_str(raw).map_err(|err| {
        CloudError::new(
            CloudErrorKind::RemoteFailed,
            format!("解析分支列表 JSON 失败: {err}"),
        )
    })?;
    Ok(items
        .into_iter()
        .map(|b| BranchSummary {
            name: b.name,
            commit_sha: b.commit.sha,
            protected: b.protected,
        })
        .collect())
}

#[derive(Deserialize)]
struct RawCommitAuthor {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    date: Option<String>,
}

#[derive(Deserialize)]
struct RawCommitInner {
    message: String,
    #[serde(default)]
    author: Option<RawCommitAuthor>,
}

#[derive(Deserialize)]
struct RawCommitItem {
    sha: String,
    commit: RawCommitInner,
    #[serde(default)]
    html_url: Option<String>,
}

pub fn parse_commits(raw: &str) -> Result<Vec<CommitSummary>, CloudError> {
    let items: Vec<RawCommitItem> = serde_json::from_str(raw).map_err(|err| {
        CloudError::new(
            CloudErrorKind::RemoteFailed,
            format!("解析提交记录 JSON 失败: {err}"),
        )
    })?;
    Ok(items
        .into_iter()
        .map(|c| {
            let short_sha: String = c.sha.chars().take(10).collect();
            let message = c
                .commit
                .message
                .lines()
                .next()
                .unwrap_or("")
                .trim()
                .to_owned();
            let author = c
                .commit
                .author
                .as_ref()
                .and_then(|a| a.name.clone())
                .unwrap_or_else(|| "unknown".into());
            let date = c
                .commit
                .author
                .as_ref()
                .and_then(|a| a.date.clone())
                .unwrap_or_default();
            CommitSummary {
                sha: c.sha,
                short_sha,
                message,
                author,
                date,
                url: c.html_url,
            }
        })
        .collect())
}

pub fn parse_codespaces(raw: &str) -> Result<Vec<CodespaceSummary>, CloudError> {
    serde_json::from_str(raw).map_err(|err| {
        CloudError::new(
            CloudErrorKind::RemoteFailed,
            format!("解析 Codespaces JSON 失败: {err}"),
        )
    })
}

pub fn map_run_to_receipt_status(status: &str, conclusion: Option<&str>) -> ReceiptStatus {
    match status.to_ascii_lowercase().as_str() {
        "queued" | "waiting" | "pending" | "requested" => ReceiptStatus::Accepted,
        "in_progress" => ReceiptStatus::Running,
        "completed" => match conclusion.unwrap_or("").to_ascii_lowercase().as_str() {
            "success" | "neutral" | "skipped" => ReceiptStatus::Succeeded,
            "cancelled" => ReceiptStatus::Cancelled,
            "failure" | "timed_out" | "action_required" | "startup_failure" => {
                ReceiptStatus::Failed
            }
            _ => ReceiptStatus::Failed,
        },
        _ => ReceiptStatus::Accepted,
    }
}

/// Removes ANSI escape sequences and bounds lines/bytes for safe panel rendering.
pub fn format_bounded_log(
    repo: &str,
    run_id: &str,
    failed_only: bool,
    raw: &str,
    max_lines: Option<usize>,
) -> LogExcerpt {
    let stripped = strip_ansi(raw);
    let line_limit = max_lines
        .unwrap_or(DEFAULT_MAX_LOG_LINES)
        .clamp(10, HARD_MAX_LOG_LINES);
    let all_lines: Vec<&str> = stripped.lines().collect();
    let mut truncated = all_lines.len() > line_limit;
    let slice_start = all_lines.len().saturating_sub(line_limit);
    let mut joined = all_lines[slice_start..].join("\n");
    if joined.len() > MAX_LOG_BYTES {
        truncated = true;
        let mut start = joined.len() - MAX_LOG_BYTES;
        while !joined.is_char_boundary(start) {
            start += 1;
        }
        joined = joined[start..].to_owned();
    }
    let line_count = joined.lines().count();
    LogExcerpt {
        repository: repo.to_owned(),
        native_task_id: run_id.to_owned(),
        failed_only,
        text: joined,
        line_count,
        truncated,
    }
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if matches!(chars.peek(), Some('[')) {
                let _ = chars.next();
                for next in chars.by_ref() {
                    if ('@'..='~').contains(&next) {
                        break;
                    }
                }
            }
            continue;
        }
        if c == '\r' || (!c.is_control() || c == '\n' || c == '\t') {
            out.push(c);
        }
    }
    out
}

/// Maps CLI execution failures into actionable `CloudError` variants, carefully
/// separating permission failures, auth loss, definite remote rejections, and
/// uncertain submission outcomes.
pub fn classify_gh_failure(output: &CommandOutput, is_write_submission: bool) -> CloudError {
    let combined = format!("{}\n{}", output.stderr, output.stdout);
    let lower = combined.to_ascii_lowercase();
    let summary = first_meaningful_line(&output.stderr, &output.stdout);

    if lower.contains("not logged into any github")
        || lower.contains("gh auth login")
        || lower.contains("http 401")
        || lower.contains("bad credentials")
        || lower.contains("authentication required")
    {
        return CloudError::new(
            CloudErrorKind::AuthRequired,
            format!("GitHub CLI 未认证或凭据失效，请在终端执行 gh auth login：{summary}"),
        )
        .retryable(false);
    }

    if lower.contains("http 403")
        || lower.contains("resource not accessible")
        || lower.contains("must have admin rights")
        || lower.contains("must have write access")
        || lower.contains("permission denied")
        || lower.contains("forbidden")
        || lower.contains("requires the `workflow`")
        || lower.contains("insufficient permissions")
    {
        return CloudError::new(
            CloudErrorKind::PermissionDenied,
            format!("远端权限不足，操作被拒绝（不会自动重试）：{summary}"),
        )
        .retryable(false);
    }

    if output.timed_out {
        if is_write_submission {
            return CloudError::new(
                CloudErrorKind::SubmissionOutcomeUnknown,
                "提交工作流超时，远端是否已受理未知。已锁定重发，请先查询运行列表核对。",
            )
            .retryable(false);
        }
        return CloudError::new(
            CloudErrorKind::RemoteFailed,
            "查询 GitHub 超时，请稍后手动重试。",
        )
        .retryable(true);
    }

    if is_write_submission {
        let definite_rejection = lower.contains("http 404")
            || lower.contains("http 422")
            || lower.contains("could not find any workflows named")
            || lower.contains("workflow does not have 'workflow_dispatch'")
            || lower.contains("no ref found");
        if definite_rejection {
            return CloudError::new(
                CloudErrorKind::RemoteFailed,
                format!("远端明确拒绝了本次工作流提交：{summary}"),
            )
            .retryable(false);
        }

        let ambiguous = output.exit_code.is_none()
            || lower.contains("http 500")
            || lower.contains("http 502")
            || lower.contains("http 503")
            || lower.contains("http 504")
            || lower.contains("eof")
            || lower.contains("broken pipe")
            || lower.contains("connection reset")
            || lower.contains("timed out")
            || lower.contains("network");
        if ambiguous {
            return CloudError::new(
                CloudErrorKind::SubmissionOutcomeUnknown,
                format!(
                    "提交结果未知（连接中断或服务端异常）。已阻止自动重发，请先核对远端运行列表：{summary}"
                ),
            )
            .retryable(false);
        }
        return CloudError::new(
            CloudErrorKind::SubmissionOutcomeUnknown,
            format!(
                "提交进程返回非零且无法确认远端是否已受理。已阻止自动重发，请先核对：{summary}"
            ),
        )
        .retryable(false);
    }

    CloudError::new(
        CloudErrorKind::RemoteFailed,
        format!("GitHub 远端查询失败：{summary}"),
    )
    .retryable(true)
}

fn first_meaningful_line(stderr: &str, stdout: &str) -> String {
    let pick = stderr
        .lines()
        .chain(stdout.lines())
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("无详细错误信息");
    let mut clipped = pick.chars().take(240).collect::<String>();
    if pick.chars().count() > 240 {
        clipped.push('…');
    }
    clipped
}
