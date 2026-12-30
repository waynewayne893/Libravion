//! Core orchestration service for Studio Cloud & GitHub.

use super::github;
use super::model::{
    ArtifactReference, CloudAction, CloudError, CloudErrorKind, CloudProvider, CloudReceipt,
    CloudResponse, EvidenceSource, LocalRepoDiscovery, NativeLaunchPlan, ReceiptFilter,
    ReceiptStatus, ReconcileResolution, RecoverSessionResult, RepoOverview, WorkflowRunDetail,
};
use super::providers;
use super::receipt::ReceiptStore;
use super::runner::{ApprovalGate, CommandRunner, CommandSpec};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const READ_TIMEOUT: Duration = Duration::from_secs(25);
const SUBMIT_TIMEOUT: Duration = Duration::from_secs(30);

pub struct CloudService<'a, R: CommandRunner, A: ApprovalGate> {
    store: &'a mut ReceiptStore,
    runner: &'a R,
    approval: &'a A,
    gh_path: Option<PathBuf>,
    local_discovery: Option<LocalRepoDiscovery>,
}

impl<'a, R: CommandRunner, A: ApprovalGate> CloudService<'a, R, A> {
    pub fn new(
        store: &'a mut ReceiptStore,
        runner: &'a R,
        approval: &'a A,
        gh_path: Option<PathBuf>,
        local_discovery: Option<LocalRepoDiscovery>,
    ) -> Self {
        Self {
            store,
            runner,
            approval,
            gh_path,
            local_discovery,
        }
    }

    pub fn handle(&mut self, action: CloudAction) -> Result<CloudResponse, CloudError> {
        let now = now_ms();
        match action {
            CloudAction::RecoverSession => self.recover_session(now),
            CloudAction::ListReceipts {
                repository,
                environment,
                native_task_id,
                provider,
                only_blocked,
            } => self.list_receipts(ReceiptFilter {
                repository,
                environment,
                native_task_id,
                provider,
                only_blocked,
            }),
            CloudAction::RecordManualReceipt {
                provider,
                project_id,
                repository,
                environment,
                native_task_id,
                workflow_or_target,
                branch,
                commit_sha,
                pr_number,
                web_url,
                note,
            } => self.record_manual_receipt(
                provider,
                project_id,
                &repository,
                &environment,
                &native_task_id,
                workflow_or_target.as_deref(),
                branch.as_deref(),
                commit_sha.as_deref(),
                pr_number,
                web_url.as_deref(),
                note.as_deref(),
                now,
            ),
            CloudAction::ReconcileReceipt {
                receipt_id,
                native_task_id,
                resolution,
                note,
            } => self.reconcile_receipt(
                &receipt_id,
                native_task_id.as_deref(),
                resolution,
                note.as_deref(),
                now,
            ),
            CloudAction::QueryRepoOverview {
                project_id: _,
                repository,
                branch,
            } => self.query_repo_overview(&repository, branch.as_deref()),
            CloudAction::QueryRunStatus {
                receipt_id,
                repository,
                native_task_id,
            } => self.query_run_status(receipt_id.as_deref(), &repository, &native_task_id, now),
            CloudAction::QueryRunLog {
                repository,
                native_task_id,
                failed_only,
                max_lines,
            } => self.query_run_log(&repository, &native_task_id, failed_only, max_lines),
            CloudAction::QueryPullRequests {
                repository,
                branch,
                state,
            } => self.query_pull_requests(&repository, branch.as_deref(), state.as_deref()),
            CloudAction::QueryBranchesAndCommits { repository, branch } => {
                self.query_branches_and_commits(&repository, branch.as_deref())
            }
            CloudAction::QueryCodespaces { repository } => {
                self.query_codespaces(repository.as_deref())
            }
            CloudAction::SubmitWorkflow {
                project_id,
                repository,
                environment,
                workflow,
                branch,
                idempotency_key,
                authorization_confirmed,
            } => self.submit_workflow(
                project_id,
                &repository,
                &environment,
                &workflow,
                &branch,
                &idempotency_key,
                authorization_confirmed,
                now,
            ),
            CloudAction::PrepareNativeLaunch {
                provider,
                project_id,
                repository,
                environment,
                target,
                branch,
                idempotency_key,
                authorization_confirmed,
            } => self.prepare_native_launch(
                provider,
                project_id,
                &repository,
                &environment,
                target.as_deref(),
                branch.as_deref(),
                &idempotency_key,
                authorization_confirmed,
                now,
            ),
            CloudAction::BuildReference {
                receipt_id,
                repository,
                environment,
                native_task_id,
                branch,
                commit_sha,
                pr_number,
                ci_summary,
                log_excerpt,
                url,
            } => self.build_reference(
                receipt_id.as_deref(),
                &repository,
                &environment,
                native_task_id.as_deref(),
                branch.as_deref(),
                commit_sha.as_deref(),
                pr_number,
                ci_summary.as_deref(),
                log_excerpt.as_deref(),
                url.as_deref(),
            ),
        }
    }

    fn require_gh(&self) -> Result<PathBuf, CloudError> {
        self.gh_path.clone().ok_or_else(|| {
            CloudError::new(
                CloudErrorKind::CliUnavailable,
                "未找到已安装的 GitHub CLI (gh)，请先安装并执行 gh auth login。",
            )
        })
    }

    fn run_gh(
        &self,
        args: Vec<String>,
        timeout: Duration,
        is_write_submission: bool,
    ) -> Result<(String, EvidenceSource), CloudError> {
        let program = self.require_gh()?;
        let output = self.runner.run(&CommandSpec {
            program,
            args,
            timeout,
        })?;
        if !output.success() {
            return Err(github::classify_gh_failure(&output, is_write_submission));
        }
        Ok((output.stdout, output.evidence_source))
    }

    fn recover_session(&mut self, now: i64) -> Result<CloudResponse, CloudError> {
        let recovered_count = self.store.recover_inflight_on_startup(now)?;
        let receipts = self.store.query_receipts(&ReceiptFilter::default())?;
        let blocked_receipts: Vec<CloudReceipt> = receipts
            .iter()
            .filter(|r| {
                r.resubmit_blocked
                    || matches!(
                        r.status,
                        ReceiptStatus::Submitting | ReceiptStatus::SubmissionOutcomeUnknown
                    )
            })
            .cloned()
            .collect();
        let notice = if recovered_count > 0 {
            format!(
                "已恢复 {recovered_count} 条退出前未完成的提交回执，并标记为结果未知（已阻止自动重发）。"
            )
        } else if !blocked_receipts.is_empty() {
            format!(
                "当前有 {} 条待核对回执处于防重发锁定状态，请先核对远端状态。",
                blocked_receipts.len()
            )
        } else {
            "已从本地回执台账加载历史记录（离线查询不代表远端最新状态）。".into()
        };
        CloudResponse::new(
            EvidenceSource::LocalReceiptStore,
            notice,
            RecoverSessionResult {
                recovered_count,
                blocked_receipts,
                receipts,
            },
        )
    }

    fn list_receipts(&self, filter: ReceiptFilter) -> Result<CloudResponse, CloudError> {
        let receipts = self.store.query_receipts(&filter)?;
        let notice = format!("本地回执台账命中 {} 条记录。", receipts.len());
        CloudResponse::new(EvidenceSource::LocalReceiptStore, notice, receipts)
    }

    #[allow(clippy::too_many_arguments)]
    fn record_manual_receipt(
        &mut self,
        provider: CloudProvider,
        project_id: Option<i64>,
        repository: &str,
        environment: &str,
        native_task_id: &str,
        workflow_or_target: Option<&str>,
        branch: Option<&str>,
        commit_sha: Option<&str>,
        pr_number: Option<u64>,
        web_url: Option<&str>,
        note: Option<&str>,
        now: i64,
    ) -> Result<CloudResponse, CloudError> {
        let repo = github::validate_repo(repository)?;
        let env = github::validate_env_id(environment)?;
        let task_id = github::validate_native_task_id(native_task_id)?;
        let br = match branch.map(str::trim).filter(|s| !s.is_empty()) {
            Some(b) => github::validate_branch(b)?,
            None => "main".into(),
        };
        let sha = github::validate_optional_sha(commit_sha)?;
        let url = github::validate_https_github_url(web_url)?;
        let target = workflow_or_target
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&task_id)
            .to_owned();
        let receipt_id = make_receipt_id(provider, &repo, &env, &task_id);
        let receipt = CloudReceipt {
            receipt_id: receipt_id.clone(),
            idempotency_key: format!("manual-{task_id}"),
            provider,
            project_id,
            repository: repo,
            environment: env,
            native_task_id: Some(task_id),
            workflow_or_target: target,
            branch: br,
            commit_sha: sha,
            pr_number,
            status: ReceiptStatus::Accepted,
            status_detail: note
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| format!("已登记原生回执: {s}"))
                .unwrap_or_else(|| "已手工登记原生任务 ID，支持重启后按仓库、环境与任务 ID 检索。".into()),
            evidence_source: EvidenceSource::LocalReceiptStore,
            web_url: url,
            billable_authorized: false,
            resubmit_blocked: false,
            recovered_after_exit: false,
            created_at_ms: now,
            updated_at_ms: now,
            last_queried_at_ms: None,
        };
        let saved = self.store.upsert_receipt(&receipt)?;
        CloudResponse::new(
            EvidenceSource::LocalReceiptStore,
            "已保存回执到本地台账。",
            saved,
        )
    }

    fn reconcile_receipt(
        &mut self,
        receipt_id: &str,
        native_task_id: Option<&str>,
        resolution: ReconcileResolution,
        note: Option<&str>,
        now: i64,
    ) -> Result<CloudResponse, CloudError> {
        let validated_id = match native_task_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => Some(github::validate_native_task_id(id)?),
            None => None,
        };
        let saved = self.store.reconcile_receipt(
            receipt_id.trim(),
            validated_id.as_deref(),
            resolution,
            note,
            EvidenceSource::LocalReceiptStore,
            now,
        )?;
        CloudResponse::new(
            EvidenceSource::LocalReceiptStore,
            "已更新回执状态并记录核对结论。",
            saved,
        )
    }

    fn query_repo_overview(
        &mut self,
        repository: &str,
        branch: Option<&str>,
    ) -> Result<CloudResponse, CloudError> {
        let repo = github::validate_repo(repository)?;
        let br = match branch.map(str::trim).filter(|s| !s.is_empty()) {
            Some(b) => Some(github::validate_branch(b)?),
            None => None,
        };
        let mut partial_errors = Vec::new();
        let mut observed_source = EvidenceSource::LiveRemote;
        let mut fatal_auth_or_perm: Option<CloudError> = None;

        let workflows = match self.run_gh(github::workflow_list_args(&repo), READ_TIMEOUT, false) {
            Ok((raw, src)) => {
                observed_source = src;
                github::parse_workflows(&raw).unwrap_or_else(|e| {
                    partial_errors.push(e.message);
                    Vec::new()
                })
            }
            Err(err) => {
                if matches!(
                    err.kind,
                    CloudErrorKind::AuthRequired
                        | CloudErrorKind::PermissionDenied
                        | CloudErrorKind::CliUnavailable
                ) {
                    fatal_auth_or_perm = Some(err);
                } else {
                    partial_errors.push(format!("工作流列表: {}", err.message));
                }
                Vec::new()
            }
        };
        if let Some(err) = fatal_auth_or_perm {
            return Err(err);
        }

        let runs = match self.run_gh(
            github::run_list_args(&repo, br.as_deref(), 15),
            READ_TIMEOUT,
            false,
        ) {
            Ok((raw, src)) => {
                observed_source = src;
                github::parse_run_list(&raw).unwrap_or_else(|e| {
                    partial_errors.push(e.message);
                    Vec::new()
                })
            }
            Err(err) => {
                partial_errors.push(format!("CI 运行列表: {}", err.message));
                Vec::new()
            }
        };

        let pull_requests = match self.run_gh(
            github::pr_list_args(&repo, "open", None, 15),
            READ_TIMEOUT,
            false,
        ) {
            Ok((raw, src)) => {
                observed_source = src;
                github::parse_pull_requests(&raw).unwrap_or_else(|e| {
                    partial_errors.push(e.message);
                    Vec::new()
                })
            }
            Err(err) => {
                partial_errors.push(format!("PR 列表: {}", err.message));
                Vec::new()
            }
        };

        let issues = match self.run_gh(github::issue_list_args(&repo, 10), READ_TIMEOUT, false) {
            Ok((raw, src)) => {
                observed_source = src;
                github::parse_issues(&raw).unwrap_or_else(|e| {
                    partial_errors.push(e.message);
                    Vec::new()
                })
            }
            Err(err) => {
                partial_errors.push(format!("Issue 列表: {}", err.message));
                Vec::new()
            }
        };

        let branches = match self.run_gh(github::branches_args(&repo), READ_TIMEOUT, false) {
            Ok((raw, src)) => {
                observed_source = src;
                github::parse_branches(&raw).unwrap_or_else(|e| {
                    partial_errors.push(e.message);
                    Vec::new()
                })
            }
            Err(err) => {
                partial_errors.push(format!("分支列表: {}", err.message));
                Vec::new()
            }
        };

        let commits = match self.run_gh(
            github::commits_args(&repo, br.as_deref()),
            READ_TIMEOUT,
            false,
        ) {
            Ok((raw, src)) => {
                observed_source = src;
                github::parse_commits(&raw).unwrap_or_else(|e| {
                    partial_errors.push(e.message);
                    Vec::new()
                })
            }
            Err(err) => {
                partial_errors.push(format!("提交记录: {}", err.message));
                Vec::new()
            }
        };

        let notice = if partial_errors.is_empty() {
            format!("已只读获取 {repo} 概览（工作流、CI、PR、Issue、分支与提交）。")
        } else {
            format!(
                "已部分获取 {repo} 概览，有 {} 项子查询失败。",
                partial_errors.len()
            )
        };
        CloudResponse::new(
            observed_source,
            notice,
            RepoOverview {
                repository: repo,
                branch: br,
                workflows,
                runs,
                pull_requests,
                issues,
                branches,
                commits,
                local_discovery: self.local_discovery.clone(),
                partial_errors,
            },
        )
    }

    fn query_run_status(
        &mut self,
        receipt_id: Option<&str>,
        repository: &str,
        native_task_id: &str,
        now: i64,
    ) -> Result<CloudResponse, CloudError> {
        let repo = github::validate_repo(repository)?;
        let run_id = github::validate_run_id(native_task_id)?;
        let (raw, src) = self.run_gh(github::run_view_args(&repo, &run_id), READ_TIMEOUT, false)?;
        let mut detail = github::parse_run_view(&raw)?;

        if let Ok((art_raw, _)) =
            self.run_gh(github::run_artifacts_args(&repo, &run_id), READ_TIMEOUT, false)
        {
            if let Ok(artifacts) = github::parse_artifacts(&art_raw) {
                detail.artifacts = artifacts;
            }
        }

        let mapped_status =
            github::map_run_to_receipt_status(&detail.status, detail.conclusion.as_deref());
        let status_detail = format!(
            "CI 状态: {} / 结论: {}",
            detail.status,
            detail.conclusion.as_deref().unwrap_or("无")
        );

        if let Some(id) = receipt_id.map(str::trim).filter(|s| !s.is_empty()) {
            let _ = self.store.update_after_submission(
                id,
                mapped_status,
                &status_detail,
                Some(&run_id),
                detail.url.as_deref(),
                detail.head_sha.as_deref(),
                src,
                false,
                now,
            );
        } else {
            let auto_receipt = CloudReceipt {
                receipt_id: make_receipt_id(
                    CloudProvider::GithubActions,
                    &repo,
                    "github-actions",
                    &run_id,
                ),
                idempotency_key: format!("observed-run-{run_id}"),
                provider: CloudProvider::GithubActions,
                project_id: None,
                repository: repo.clone(),
                environment: "github-actions".into(),
                native_task_id: Some(run_id.clone()),
                workflow_or_target: detail
                    .workflow_name
                    .clone()
                    .unwrap_or_else(|| detail.name.clone()),
                branch: detail.head_branch.clone(),
                commit_sha: detail.head_sha.clone(),
                pr_number: None,
                status: mapped_status,
                status_detail,
                evidence_source: src,
                web_url: detail.url.clone(),
                billable_authorized: false,
                resubmit_blocked: false,
                recovered_after_exit: false,
                created_at_ms: now,
                updated_at_ms: now,
                last_queried_at_ms: Some(now),
            };
            let _ = self.store.upsert_receipt(&auto_receipt);
        }

        CloudResponse::new(
            src,
            format!("已刷新运行 #{run_id} 的状态与成果列表。"),
            detail,
        )
    }

    fn query_run_log(
        &self,
        repository: &str,
        native_task_id: &str,
        failed_only: bool,
        max_lines: Option<usize>,
    ) -> Result<CloudResponse, CloudError> {
        let repo = github::validate_repo(repository)?;
        let run_id = github::validate_run_id(native_task_id)?;
        let (raw, src) = self.run_gh(
            github::run_log_args(&repo, &run_id, failed_only),
            READ_TIMEOUT,
            false,
        )?;
        let excerpt = github::format_bounded_log(&repo, &run_id, failed_only, &raw, max_lines);
        let notice = if excerpt.truncated {
            format!("已读取运行 #{run_id} 日志（已截断保留末尾 {} 行）。", excerpt.line_count)
        } else {
            format!("已读取运行 #{run_id} 日志（共 {} 行）。", excerpt.line_count)
        };
        CloudResponse::new(src, notice, excerpt)
    }

    fn query_pull_requests(
        &self,
        repository: &str,
        branch: Option<&str>,
        state: Option<&str>,
    ) -> Result<CloudResponse, CloudError> {
        let repo = github::validate_repo(repository)?;
        let st = github::validate_pr_state(state)?;
        let br = match branch.map(str::trim).filter(|s| !s.is_empty()) {
            Some(b) => Some(github::validate_branch(b)?),
            None => None,
        };
        let (raw, src) = self.run_gh(
            github::pr_list_args(&repo, st, br.as_deref(), 25),
            READ_TIMEOUT,
            false,
        )?;
        let prs = github::parse_pull_requests(&raw)?;
        CloudResponse::new(src, format!("已查询 {repo} 的 {} 个 PR。", prs.len()), prs)
    }

    fn query_branches_and_commits(
        &self,
        repository: &str,
        branch: Option<&str>,
    ) -> Result<CloudResponse, CloudError> {
        let repo = github::validate_repo(repository)?;
        let br = match branch.map(str::trim).filter(|s| !s.is_empty()) {
            Some(b) => Some(github::validate_branch(b)?),
            None => None,
        };
        let (br_raw, src) = self.run_gh(github::branches_args(&repo), READ_TIMEOUT, false)?;
        let branches = github::parse_branches(&br_raw)?;
        let (cm_raw, src2) =
            self.run_gh(github::commits_args(&repo, br.as_deref()), READ_TIMEOUT, false)?;
        let commits = github::parse_commits(&cm_raw)?;
        let effective = if src == EvidenceSource::Synthetic || src2 == EvidenceSource::Synthetic {
            EvidenceSource::Synthetic
        } else {
            src
        };
        CloudResponse::new(
            effective,
            format!("已获取 {repo} 分支与提交记录。"),
            serde_json::json!({
                "repository": repo,
                "branch": br,
                "branches": branches,
                "commits": commits,
            }),
        )
    }

    fn query_codespaces(&self, repository: Option<&str>) -> Result<CloudResponse, CloudError> {
        let repo = match repository.map(str::trim).filter(|s| !s.is_empty()) {
            Some(r) => Some(github::validate_repo(r)?),
            None => None,
        };
        let (raw, src) =
            self.run_gh(github::codespace_list_args(repo.as_deref()), READ_TIMEOUT, false)?;
        let spaces = github::parse_codespaces(&raw)?;
        CloudResponse::new(
            src,
            format!("已查询到 {} 个 Codespace。", spaces.len()),
            spaces,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn submit_workflow(
        &mut self,
        project_id: Option<i64>,
        repository: &str,
        environment: &str,
        workflow: &str,
        branch: &str,
        idempotency_key: &str,
        authorization_confirmed: bool,
        now: i64,
    ) -> Result<CloudResponse, CloudError> {
        let repo = github::validate_repo(repository)?;
        let env = github::validate_env_id(environment)?;
        let wf = github::validate_workflow(workflow)?;
        let br = github::validate_branch(branch)?;
        let key = github::validate_idempotency_key(idempotency_key)?;

        if !authorization_confirmed {
            return Err(CloudError::new(
                CloudErrorKind::AuthorizationRequired,
                "实际任务提交、计费和仓库写入需要专项授权，请先勾选授权确认。",
            ));
        }

        let receipt_id = make_receipt_id(CloudProvider::GithubActions, &repo, &env, &key);
        let pending = CloudReceipt {
            receipt_id: receipt_id.clone(),
            idempotency_key: key,
            provider: CloudProvider::GithubActions,
            project_id,
            repository: repo.clone(),
            environment: env.clone(),
            native_task_id: None,
            workflow_or_target: wf.clone(),
            branch: br.clone(),
            commit_sha: None,
            pr_number: None,
            status: ReceiptStatus::Submitting,
            status_detail: "正在等待确认并提交工作流。".into(),
            evidence_source: EvidenceSource::LocalReceiptStore,
            web_url: None,
            billable_authorized: true,
            resubmit_blocked: true,
            recovered_after_exit: false,
            created_at_ms: now,
            updated_at_ms: now,
            last_queried_at_ms: None,
        };

        // Check anti-resubmit lock and persist write-ahead row BEFORE calling the runner.
        self.approval.confirm(
            "确认提交 GitHub Actions 工作流？",
            format!(
                "仓库: {repo}\n环境: {env}\n工作流: {wf}\n分支: {br}\n\n此操作将触发远端任务执行，可能消耗额度或写入仓库。关闭窗口不会取消已提交任务。"
            ),
            "确认提交",
        )?;

        self.store.begin_submission(&pending)?;

        match self.run_gh(github::workflow_run_args(&repo, &wf, &br), SUBMIT_TIMEOUT, true) {
            Ok((_stdout, src)) => {
                // Best-effort read-only lookup to capture the newly created native run ID.
                let matched = self.try_find_latest_run(&repo, &br, &wf);
                let (native_id, web_url, commit_sha, detail) = match matched {
                    Some(run) => (
                        Some(run.database_id.to_string()),
                        run.url,
                        run.head_sha,
                        format!("工作流已提交，已匹配运行编号 #{}。", run.database_id),
                    ),
                    None => (
                        None,
                        None,
                        None,
                        "工作流命令返回成功，但远端尚未索引出新运行编号。请稍后刷新查询，切勿盲目重发。".into(),
                    ),
                };
                let saved = self.store.update_after_submission(
                    &receipt_id,
                    ReceiptStatus::Accepted,
                    &detail,
                    native_id.as_deref(),
                    web_url.as_deref(),
                    commit_sha.as_deref(),
                    src,
                    false,
                    now_ms(),
                )?;
                CloudResponse::new(src, detail, saved)
            }
            Err(err) => {
                let (status, blocked) = match err.kind {
                    CloudErrorKind::PermissionDenied => (ReceiptStatus::PermissionDenied, false),
                    CloudErrorKind::AuthRequired => (ReceiptStatus::RemoteUnavailable, false),
                    CloudErrorKind::RemoteFailed => (ReceiptStatus::Failed, false),
                    CloudErrorKind::SubmissionOutcomeUnknown => {
                        (ReceiptStatus::SubmissionOutcomeUnknown, true)
                    }
                    _ => (ReceiptStatus::SubmissionOutcomeUnknown, true),
                };
                let _ = self.store.update_after_submission(
                    &receipt_id,
                    status,
                    &err.message,
                    None,
                    None,
                    None,
                    EvidenceSource::LocalReceiptStore,
                    blocked,
                    now_ms(),
                );
                Err(err.with_receipt(receipt_id, blocked))
            }
        }
    }

    fn try_find_latest_run(
        &self,
        repo: &str,
        branch: &str,
        workflow: &str,
    ) -> Option<WorkflowRunDetail> {
        let (raw, _) = self
            .run_gh(github::run_list_args(repo, Some(branch), 5), READ_TIMEOUT, false)
            .ok()?;
        let runs = github::parse_run_list(&raw).ok()?;
        let wf_stem = workflow
            .trim_end_matches(".yml")
            .trim_end_matches(".yaml")
            .to_ascii_lowercase();
        runs.into_iter().find(|r| {
            r.event.as_deref() == Some("workflow_dispatch")
                && (r.name.to_ascii_lowercase().contains(&wf_stem)
                    || r.workflow_name
                        .as_deref()
                        .is_some_and(|w| w.to_ascii_lowercase().contains(&wf_stem)))
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn prepare_native_launch(
        &mut self,
        provider: CloudProvider,
        project_id: Option<i64>,
        repository: &str,
        environment: &str,
        target: Option<&str>,
        branch: Option<&str>,
        idempotency_key: &str,
        authorization_confirmed: bool,
        now: i64,
    ) -> Result<CloudResponse, CloudError> {
        if !authorization_confirmed {
            return Err(CloudError::new(
                CloudErrorKind::AuthorizationRequired,
                "启动云端会话可能触发计费或远端写入，请先勾选专项授权确认。",
            ));
        }
        let repo = github::validate_repo(repository)?;
        let env = github::validate_env_id(environment)?;
        let key = github::validate_idempotency_key(idempotency_key)?;
        let br = match branch.map(str::trim).filter(|s| !s.is_empty()) {
            Some(b) => github::validate_branch(b)?,
            None => "main".into(),
        };
        let planned = providers::build_native_launch_plan(provider, &repo, &env, target, Some(&br))?;

        self.approval.confirm(
            "确认准备启动云端原生会话？",
            format!(
                "平台: {}\n仓库: {repo}\n环境: {env}\n\n{}",
                provider.display_name(),
                planned.warning
            ),
            "确认启动",
        )?;

        let receipt_id = make_receipt_id(provider, &repo, &env, &key);
        let receipt = CloudReceipt {
            receipt_id,
            idempotency_key: key,
            provider,
            project_id,
            repository: repo,
            environment: env,
            native_task_id: None,
            workflow_or_target: planned
                .launch
                .target
                .clone()
                .unwrap_or_else(|| provider.as_str().into()),
            branch: br,
            commit_sha: None,
            pr_number: None,
            status: ReceiptStatus::Accepted,
            status_detail: "已获授权准备启动原生 CLI 会话；原生任务 ID 需在会话输出后手工登记或核对。".into(),
            evidence_source: EvidenceSource::LocalReceiptStore,
            web_url: None,
            billable_authorized: true,
            resubmit_blocked: false,
            recovered_after_exit: false,
            created_at_ms: now,
            updated_at_ms: now,
            last_queried_at_ms: None,
        };
        let saved = self.store.upsert_receipt(&receipt)?;
        CloudResponse::new(
            EvidenceSource::LocalReceiptStore,
            format!("已准备 {} 启动参数，交由原生终端执行。", provider.display_name()),
            NativeLaunchPlan {
                title: planned.title,
                launch: planned.launch,
                warning: planned.warning,
                receipt: Some(saved),
            },
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn build_reference(
        &self,
        receipt_id: Option<&str>,
        repository: &str,
        environment: &str,
        native_task_id: Option<&str>,
        branch: Option<&str>,
        commit_sha: Option<&str>,
        pr_number: Option<u64>,
        ci_summary: Option<&str>,
        log_excerpt: Option<&str>,
        url: Option<&str>,
    ) -> Result<CloudResponse, CloudError> {
        let receipt = match receipt_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => self.store.get_receipt(id)?,
            None => None,
        };
        let repo = if !repository.trim().is_empty() {
            github::validate_repo(repository)?
        } else if let Some(r) = &receipt {
            r.repository.clone()
        } else {
            return Err(CloudError::new(
                CloudErrorKind::InvalidInput,
                "生成成果引用需要指定仓库",
            ));
        };
        let env = if !environment.trim().is_empty() {
            github::validate_env_id(environment)?
        } else if let Some(r) = &receipt {
            r.environment.clone()
        } else {
            "default".into()
        };
        let task_id = native_task_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| receipt.as_ref().and_then(|r| r.native_task_id.clone()));
        let br = branch
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| receipt.as_ref().map(|r| r.branch.clone()));
        let sha = github::validate_optional_sha(commit_sha)?
            .or_else(|| receipt.as_ref().and_then(|r| r.commit_sha.clone()));
        let pr = pr_number.or_else(|| receipt.as_ref().and_then(|r| r.pr_number));
        let link = github::validate_https_github_url(url)?
            .or_else(|| receipt.as_ref().and_then(|r| r.web_url.clone()));
        let source = receipt
            .as_ref()
            .map(|r| r.evidence_source)
            .unwrap_or(EvidenceSource::LocalReceiptStore);

        let source_label = match source {
            EvidenceSource::LiveRemote => "真实远端回执",
            EvidenceSource::Synthetic => "合成验证",
            EvidenceSource::LocalReceiptStore => "本地回执台账",
        };
        let mut lines = vec![
            format!("来源：{source_label}"),
            format!("仓库：{repo}"),
            format!("环境：{env}"),
        ];
        if let Some(id) = &task_id {
            lines.push(format!("原生任务 ID：{id}"));
        }
        if let Some(b) = &br {
            lines.push(format!("分支：{b}"));
        }
        if let Some(s) = &sha {
            lines.push(format!("提交：{s}"));
        }
        if let Some(n) = pr {
            lines.push(format!("PR：#{n}"));
        }
        if let Some(ci) = ci_summary.map(str::trim).filter(|s| !s.is_empty()) {
            lines.push(format!("CI：{ci}"));
        }
        if let Some(u) = &link {
            lines.push(format!("链接：{u}"));
        }
        if let Some(log) = log_excerpt.map(str::trim).filter(|s| !s.is_empty()) {
            let clipped: String = log.lines().take(20).collect::<Vec<_>>().join("\n");
            lines.push(format!("日志摘录：\n{clipped}"));
        }
        let title = match (&task_id, pr) {
            (Some(id), _) => format!("云端成果 · {repo} #{id}"),
            (None, Some(n)) => format!("GitHub PR · {repo} #{n}"),
            (None, None) => format!("云端引用 · {repo}"),
        };
        CloudResponse::new(
            source,
            "已生成成果引用，可加入当前会话草稿。",
            ArtifactReference {
                title,
                text: lines.join("\n"),
                repository: repo,
                environment: env,
                native_task_id: task_id,
                branch: br,
                commit_sha: sha,
                pr_number: pr,
                evidence_source: source,
            },
        )
    }
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn make_receipt_id(
    provider: CloudProvider,
    repository: &str,
    environment: &str,
    key_or_task: &str,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(provider.as_str().as_bytes());
    hasher.update(b"\0");
    hasher.update(repository.to_ascii_lowercase().as_bytes());
    hasher.update(b"\0");
    hasher.update(environment.as_bytes());
    hasher.update(b"\0");
    hasher.update(key_or_task.as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().take(12).map(|b| format!("{b:02x}")).collect();
    format!("cr-{hex}")
}
