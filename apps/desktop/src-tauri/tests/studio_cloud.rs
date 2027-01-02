//! Independent integration tests for `apps/desktop/src-tauri/src/studio/cloud/`
//! and its reuse of `apps/desktop/src-tauri/src/github_cli.rs`.
//!
//! Default tests (`cargo test --test studio_cloud`) are strictly synthetic and
//! perform zero network calls, zero workflow submissions, and zero billing.
//!
//! Live read-only GitHub verification is explicitly separated behind `#[ignore]`:
//! `cargo test --test studio_cloud live_readonly_github_receipt_and_restart_query -- --ignored --nocapture`

#![allow(dead_code)]

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

// Mount real production `github_cli.rs`.
#[path = "../src/github_cli.rs"]
mod github_cli;

// Minimal compile-checked shims matching exact signatures used by `studio/cloud/commands.rs`.
type Ipc<T> = Result<T, String>;

struct FakeDb;
struct FakeUpdates;
impl FakeUpdates {
    fn begin_agent_operation(&self) -> Ipc<()> {
        Ok(())
    }
}

struct Core {
    data_root: PathBuf,
    updates: FakeUpdates,
}
impl Core {
    fn db(&self) -> Ipc<FakeDb> {
        Ok(FakeDb)
    }
}

fn only_main_window(window: &tauri::WebviewWindow) -> Ipc<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("此操作仅在主窗口可用".into())
    }
}

mod human_terminal {
    use super::*;
    pub(crate) fn confirm(
        _window: &tauri::WebviewWindow,
        _title: &'static str,
        _body: String,
        _button: &'static str,
    ) -> Ipc<()> {
        Err("synthetic harness never approves dialogs".into())
    }
}

mod mac_environment {
    use std::path::PathBuf;
    pub(crate) fn github_cli() -> Option<PathBuf> {
        let p = PathBuf::from("/opt/homebrew/bin/gh");
        p.is_file().then_some(p)
    }
}

mod github_mcp {
    use super::FakeDb;
    pub struct ProjectGithubMcp {
        pub repository: String,
    }
    pub fn read_project_github_mcp(
        _db: &FakeDb,
        _project_id: i64,
    ) -> Result<Option<ProjectGithubMcp>, String> {
        Ok(None)
    }
}

#[path = "."]
mod studio {
    use super::{Core, Ipc};
    use std::path::PathBuf;

    pub(crate) struct Directory {
        pub path: PathBuf,
    }

    pub(crate) fn available(_core: &Core) -> Ipc<()> {
        Ok(())
    }

    pub(crate) fn directory(_core: &Core, _project: i64, _bound: Option<i64>) -> Ipc<Directory> {
        Err("unconfigured".into())
    }

    // Mount real production `studio/cloud/` including `commands.rs`!
    #[path = "../src/studio/cloud/mod.rs"]
    pub mod cloud;
}

use studio::cloud::github;
use studio::cloud::model::{
    ArtifactReference, CloudAction, CloudError, CloudErrorKind, CloudProvider, CloudReceipt,
    EvidenceSource, ReceiptFilter, ReceiptStatus, ReconcileResolution, RecoverSessionResult,
    RepoOverview, WorkflowRunDetail,
};
use studio::cloud::receipt::ReceiptStore;
use studio::cloud::runner::{ApprovalGate, CommandOutput, CommandRunner, CommandSpec, OsCommandRunner};
use studio::cloud::service::CloudService;

struct MockRunner {
    calls: Arc<Mutex<Vec<Vec<String>>>>,
    handler: Box<dyn Fn(&[String]) -> Result<CommandOutput, CloudError> + Send + Sync>,
}

impl MockRunner {
    fn new(
        handler: impl Fn(&[String]) -> Result<CommandOutput, CloudError> + Send + Sync + 'static,
    ) -> Self {
        Self {
            calls: Arc::new(Mutex::new(Vec::new())),
            handler: Box::new(handler),
        }
    }

    fn recorded_calls(&self) -> Vec<Vec<String>> {
        self.calls.lock().unwrap().clone()
    }
}

impl CommandRunner for MockRunner {
    fn run(&self, spec: &CommandSpec) -> Result<CommandOutput, CloudError> {
        self.calls.lock().unwrap().push(spec.args.clone());
        (self.handler)(&spec.args)
    }
}

struct MockApproval {
    allow: bool,
    calls: Arc<Mutex<usize>>,
}

impl MockApproval {
    fn new(allow: bool) -> Self {
        Self {
            allow,
            calls: Arc::new(Mutex::new(0)),
        }
    }

    fn count(&self) -> usize {
        *self.calls.lock().unwrap()
    }
}

impl ApprovalGate for MockApproval {
    fn confirm(
        &self,
        _title: &'static str,
        _body: String,
        _button: &'static str,
    ) -> Result<(), CloudError> {
        *self.calls.lock().unwrap() += 1;
        if self.allow {
            Ok(())
        } else {
            Err(CloudError::new(
                CloudErrorKind::AuthorizationRequired,
                "cancelled by mock gate",
            ))
        }
    }
}

fn ok_out(stdout: &str) -> Result<CommandOutput, CloudError> {
    Ok(CommandOutput {
        exit_code: Some(0),
        stdout: stdout.into(),
        stderr: String::new(),
        timed_out: false,
        evidence_source: EvidenceSource::Synthetic,
    })
}

fn err_out(code: Option<i32>, stderr: &str, timed_out: bool) -> Result<CommandOutput, CloudError> {
    Ok(CommandOutput {
        exit_code: code,
        stdout: String::new(),
        stderr: stderr.into(),
        timed_out,
        evidence_source: EvidenceSource::Synthetic,
    })
}

fn temp_db(name: &str) -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::Builder::new()
        .prefix(&format!("lr-cloud-test-{name}-"))
        .tempdir()
        .unwrap();
    let db = dir.path().join("receipts.sqlite");
    (dir, db)
}

#[test]
fn tauri_command_handler_compiles() {
    let _handler: Box<dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync> =
        Box::new(tauri::generate_handler![studio::cloud::cloud_request]);
}

#[test]
fn receipt_persistence_and_restart_query_by_repo_env_task_id() {
    let (_dir, db_path) = temp_db("restart");
    {
        let mut store = ReceiptStore::open(&db_path).unwrap();
        let runner = MockRunner::new(|_| panic!("should not run CLI"));
        let approval = MockApproval::new(false);
        let mut svc = CloudService::new(&mut store, &runner, &approval, Some("/fake/gh".into()), None);

        let res = svc
            .handle(CloudAction::RecordManualReceipt {
                provider: CloudProvider::CodexCloud,
                project_id: Some(7),
                repository: "waynewayne893/Libravion".into(),
                environment: "prod-env".into(),
                native_task_id: "task_abc_123".into(),
                workflow_or_target: Some("codex-cloud-run".into()),
                branch: Some("feat/030-cloud-github".into()),
                commit_sha: Some("b90f2cc29eb251e74f77ccdea1fc61431293346a".into()),
                pr_number: Some(80),
                web_url: Some("https://github.com/waynewayne893/Libravion/pull/80".into()),
                note: Some("manual synthetic receipt".into()),
            })
            .unwrap();
        assert_eq!(res.evidence_source, EvidenceSource::LocalReceiptStore);
        assert!(!res.live_remote);
    }

    // Simulate process restart by reopening SQLite from disk.
    let mut reopened = ReceiptStore::open(&db_path).unwrap();
    let runner = MockRunner::new(|_| panic!("should not run CLI"));
    let approval = MockApproval::new(false);
    let mut svc = CloudService::new(&mut reopened, &runner, &approval, Some("/fake/gh".into()), None);

    let list = svc
        .handle(CloudAction::ListReceipts {
            repository: Some("waynewayne893/libravion".into()),
            environment: Some("prod-env".into()),
            native_task_id: Some("task_abc_123".into()),
            provider: Some(CloudProvider::CodexCloud),
            only_blocked: false,
        })
        .unwrap();
    let rows: Vec<CloudReceipt> = serde_json::from_value(list.payload).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].native_task_id.as_deref(), Some("task_abc_123"));
    assert_eq!(rows[0].environment, "prod-env");
    assert_eq!(rows[0].pr_number, Some(80));
}

#[test]
fn unknown_submission_outcome_blocks_resubmit_until_reconciled() {
    let (_dir, db_path) = temp_db("unknown-resubmit");
    let mut store = ReceiptStore::open(&db_path).unwrap();
    let runner = MockRunner::new(|args| {
        if args.starts_with(&["workflow".into(), "run".into()]) {
            return err_out(None, "HTTP 504 Gateway Timeout", true);
        }
        panic!("unexpected args: {args:?}");
    });
    let approval = MockApproval::new(true);
    let mut svc = CloudService::new(&mut store, &runner, &approval, Some("/fake/gh".into()), None);

    // First attempt times out -> outcome unknown -> resubmit locked.
    let first_err = svc
        .handle(CloudAction::SubmitWorkflow {
            project_id: Some(1),
            repository: "demo/repo".into(),
            environment: "ci-prod".into(),
            workflow: "deploy.yml".into(),
            branch: "main".into(),
            idempotency_key: "key-attempt-0001".into(),
            authorization_confirmed: true,
        })
        .unwrap_err();
    assert_eq!(first_err.kind, CloudErrorKind::SubmissionOutcomeUnknown);
    assert!(first_err.resubmit_blocked);
    let receipt_id = first_err.receipt_id.expect("must attach receipt_id");

    // Second attempt with a DIFFERENT idempotency key MUST still be blocked without invoking runner!
    let second_err = svc
        .handle(CloudAction::SubmitWorkflow {
            project_id: Some(1),
            repository: "demo/repo".into(),
            environment: "ci-prod".into(),
            workflow: "deploy.yml".into(),
            branch: "main".into(),
            idempotency_key: "key-attempt-0002".into(),
            authorization_confirmed: true,
        })
        .unwrap_err();
    assert_eq!(second_err.kind, CloudErrorKind::ResubmitBlocked);
    assert!(second_err.resubmit_blocked);
    assert_eq!(
        runner.recorded_calls().len(),
        1,
        "runner must NOT be called again while outcome is unknown"
    );

    // Reconcile the receipt as confirmed not submitted -> lock lifts.
    let rec = svc
        .handle(CloudAction::ReconcileReceipt {
            receipt_id,
            native_task_id: None,
            resolution: ReconcileResolution::ConfirmedNotSubmitted,
            note: Some("checked remote runs list, absent".into()),
        })
        .unwrap();
    let updated: CloudReceipt = serde_json::from_value(rec.payload).unwrap();
    assert!(!updated.resubmit_blocked);
    assert_eq!(updated.status, ReceiptStatus::Cancelled);
}

#[test]
fn exit_recovery_marks_inflight_submitting_as_unknown_and_blocks_resubmit() {
    let (_dir, db_path) = temp_db("exit-recovery");
    {
        let mut store = ReceiptStore::open(&db_path).unwrap();
        let inflight = CloudReceipt {
            receipt_id: "cr-inflight-crash".into(),
            idempotency_key: "crash-key-0001".into(),
            provider: CloudProvider::GithubActions,
            project_id: Some(1),
            repository: "demo/repo".into(),
            environment: "staging".into(),
            native_task_id: None,
            workflow_or_target: "release.yml".into(),
            branch: "main".into(),
            commit_sha: None,
            pr_number: None,
            status: ReceiptStatus::Submitting,
            status_detail: "in flight before crash".into(),
            evidence_source: EvidenceSource::LocalReceiptStore,
            web_url: None,
            billable_authorized: true,
            resubmit_blocked: true,
            recovered_after_exit: false,
            created_at_ms: 1000,
            updated_at_ms: 1000,
            last_queried_at_ms: None,
        };
        store.begin_submission(&inflight).unwrap();
    }

    // Reopen and run startup recovery.
    let mut store = ReceiptStore::open(&db_path).unwrap();
    let runner = MockRunner::new(|_| panic!("recovery must be offline"));
    let approval = MockApproval::new(true);
    let mut svc = CloudService::new(&mut store, &runner, &approval, Some("/fake/gh".into()), None);

    let res = svc.handle(CloudAction::RecoverSession).unwrap();
    let recovered: RecoverSessionResult = serde_json::from_value(res.payload).unwrap();
    assert_eq!(recovered.recovered_count, 1);
    assert_eq!(recovered.blocked_receipts.len(), 1);
    assert_eq!(
        recovered.blocked_receipts[0].status,
        ReceiptStatus::SubmissionOutcomeUnknown
    );
    assert!(recovered.blocked_receipts[0].recovered_after_exit);
    assert!(recovered.blocked_receipts[0].resubmit_blocked);

    // Resubmission must be rejected while recovered lock stands.
    let blocked = svc
        .handle(CloudAction::SubmitWorkflow {
            project_id: Some(1),
            repository: "demo/repo".into(),
            environment: "staging".into(),
            workflow: "release.yml".into(),
            branch: "main".into(),
            idempotency_key: "fresh-after-restart".into(),
            authorization_confirmed: true,
        })
        .unwrap_err();
    assert_eq!(blocked.kind, CloudErrorKind::ResubmitBlocked);
    assert_eq!(runner.recorded_calls().len(), 0);
}

#[test]
fn permission_denied_is_classified_and_never_retried() {
    let (_dir, db_path) = temp_db("perm-denied");
    let mut store = ReceiptStore::open(&db_path).unwrap();
    let runner = MockRunner::new(|_| {
        err_out(
            Some(1),
            "HTTP 403: Resource not accessible by integration",
            false,
        )
    });
    let approval = MockApproval::new(true);
    let mut svc = CloudService::new(&mut store, &runner, &approval, Some("/fake/gh".into()), None);

    let err = svc
        .handle(CloudAction::SubmitWorkflow {
            project_id: None,
            repository: "org/private".into(),
            environment: "prod".into(),
            workflow: "ci.yml".into(),
            branch: "main".into(),
            idempotency_key: "perm-test-0001".into(),
            authorization_confirmed: true,
        })
        .unwrap_err();
    assert_eq!(err.kind, CloudErrorKind::PermissionDenied);
    assert!(!err.retryable);
    assert!(!err.resubmit_blocked);
    assert_eq!(runner.recorded_calls().len(), 1);

    let rows = store.query_receipts(&ReceiptFilter::default()).unwrap();
    assert_eq!(rows[0].status, ReceiptStatus::PermissionDenied);
}

#[test]
fn remote_failure_is_classified_and_recorded() {
    let (_dir, db_path) = temp_db("remote-fail");
    let mut store = ReceiptStore::open(&db_path).unwrap();
    let runner = MockRunner::new(|_| {
        err_out(
            Some(1),
            "HTTP 422: Workflow does not have 'workflow_dispatch' trigger",
            false,
        )
    });
    let approval = MockApproval::new(true);
    let mut svc = CloudService::new(&mut store, &runner, &approval, Some("/fake/gh".into()), None);

    let err = svc
        .handle(CloudAction::SubmitWorkflow {
            project_id: None,
            repository: "org/repo".into(),
            environment: "ci".into(),
            workflow: "missing.yml".into(),
            branch: "main".into(),
            idempotency_key: "fail-test-0001".into(),
            authorization_confirmed: true,
        })
        .unwrap_err();
    assert_eq!(err.kind, CloudErrorKind::RemoteFailed);
    assert!(!err.resubmit_blocked);

    let rows = store.query_receipts(&ReceiptFilter::default()).unwrap();
    assert_eq!(rows[0].status, ReceiptStatus::Failed);
}

#[test]
fn billable_submit_and_launch_require_explicit_authorization() {
    let (_dir, db_path) = temp_db("auth-gate");
    let mut store = ReceiptStore::open(&db_path).unwrap();
    let runner = MockRunner::new(|_| panic!("runner must not execute without authorization"));
    let denied_gate = MockApproval::new(false);
    let mut svc = CloudService::new(&mut store, &runner, &denied_gate, Some("/fake/gh".into()), None);

    // authorization_confirmed = false fails before approval dialog or runner.
    let e1 = svc
        .handle(CloudAction::SubmitWorkflow {
            project_id: None,
            repository: "org/repo".into(),
            environment: "ci".into(),
            workflow: "ci.yml".into(),
            branch: "main".into(),
            idempotency_key: "auth-wf-0001".into(),
            authorization_confirmed: false,
        })
        .unwrap_err();
    assert_eq!(e1.kind, CloudErrorKind::AuthorizationRequired);
    assert_eq!(denied_gate.count(), 0);

    // authorization_confirmed = true but dialog cancelled still fails closed.
    let e2 = svc
        .handle(CloudAction::PrepareNativeLaunch {
            provider: CloudProvider::CodexCloud,
            project_id: None,
            repository: "org/repo".into(),
            environment: "env_123".into(),
            target: Some("env_123".into()),
            branch: Some("main".into()),
            idempotency_key: "auth-launch-0001".into(),
            authorization_confirmed: true,
        })
        .unwrap_err();
    assert_eq!(e2.kind, CloudErrorKind::AuthorizationRequired);
    assert_eq!(denied_gate.count(), 1);
    assert_eq!(runner.recorded_calls().len(), 0);
}

#[test]
fn github_cli_reuse_and_logs_branches_commits_prs_ci_and_reference() {
    let (_dir, db_path) = temp_db("overview");
    let mut store = ReceiptStore::open(&db_path).unwrap();
    let runner = MockRunner::new(|args| match args.first().map(String::as_str) {
        Some("workflow") => ok_out(
            r#"[{"id":1,"name":"CI","path":".github/workflows/ci.yml","state":"active"}]"#,
        ),
        Some("run") if args.get(1).map(String::as_str) == Some("list") => ok_out(
            r#"[{"databaseId":999001,"name":"CI","workflowName":"CI","status":"completed","conclusion":"success","headBranch":"main","headSha":"abcdef1234567890","event":"push","url":"https://github.com/demo/repo/actions/runs/999001"}]"#,
        ),
        Some("run") if args.iter().any(|a| a == "--log") => {
            ok_out("\x1b[32mbuild ok\x1b[0m\nline two\nline three")
        }
        Some("run") => ok_out(
            r#"{"databaseId":999001,"name":"CI","workflowName":"CI","status":"completed","conclusion":"success","headBranch":"main","headSha":"abcdef1234567890","url":"https://github.com/demo/repo/actions/runs/999001","jobs":[{"databaseId":11,"name":"test","status":"completed","conclusion":"success"}]}"#,
        ),
        Some("pr") => ok_out(
            r#"[{"number":42,"title":"Add CloudPanel","state":"OPEN","headRefName":"feat/030-cloud-github","baseRefName":"feat/unified-workspace-030","headRefOid":"abcdef1234567890","isDraft":true,"url":"https://github.com/demo/repo/pull/42","statusCheckRollup":[{"name":"build","status":"COMPLETED","conclusion":"SUCCESS"}]}]"#,
        ),
        Some("issue") => ok_out(r#"[{"number":7,"title":"Cloud receipts","state":"OPEN"}]"#),
        Some("api") if args[1].contains("/branches") => {
            ok_out(r#"[{"name":"main","commit":{"sha":"abcdef1234567890"},"protected":true}]"#)
        }
        Some("api") if args[1].contains("/commits") => ok_out(
            r#"[{"sha":"abcdef1234567890","commit":{"message":"feat: cloud panel\n\nbody","author":{"name":"dev","date":"2026-12-30T00:00:00Z"}},"html_url":"https://github.com/demo/repo/commit/abcdef1234567890"}]"#,
        ),
        Some("api") if args[1].contains("/artifacts") => ok_out(
            r#"{"artifacts":[{"id":555,"name":"desktop-bundle","size_in_bytes":2048,"expired":false}]}"#,
        ),
        other => panic!("unexpected mock call: {other:?} {args:?}"),
    });
    let approval = MockApproval::new(false);
    let mut svc = CloudService::new(&mut store, &runner, &approval, Some("/fake/gh".into()), None);

    let ov_res = svc
        .handle(CloudAction::QueryRepoOverview {
            project_id: None,
            repository: "demo/repo".into(),
            branch: Some("main".into()),
        })
        .unwrap();
    assert_eq!(ov_res.evidence_source, EvidenceSource::Synthetic);
    assert!(!ov_res.live_remote);
    let ov: RepoOverview = serde_json::from_value(ov_res.payload).unwrap();
    assert_eq!(ov.workflows.len(), 1);
    assert_eq!(ov.runs.len(), 1);
    assert_eq!(ov.pull_requests.len(), 1);
    assert_eq!(ov.pull_requests[0].is_draft, Some(true));
    assert_eq!(ov.pull_requests[0].checks.len(), 1);
    assert_eq!(ov.branches[0].name, "main");
    assert_eq!(ov.commits[0].short_sha, "abcdef1234");
    assert_eq!(ov.issues[0].number, 7);

    let run_res = svc
        .handle(CloudAction::QueryRunStatus {
            receipt_id: None,
            repository: "demo/repo".into(),
            native_task_id: "999001".into(),
        })
        .unwrap();
    let run_detail: WorkflowRunDetail = serde_json::from_value(run_res.payload).unwrap();
    assert_eq!(run_detail.jobs.len(), 1);
    assert_eq!(run_detail.artifacts.len(), 1);
    assert_eq!(run_detail.artifacts[0].name, "desktop-bundle");

    let log_res = svc
        .handle(CloudAction::QueryRunLog {
            repository: "demo/repo".into(),
            native_task_id: "999001".into(),
            failed_only: false,
            max_lines: Some(50),
        })
        .unwrap();
    let log_text = log_res.payload["text"].as_str().unwrap();
    assert!(!log_text.contains("\x1b["));
    assert!(log_text.contains("build ok"));

    let ref_res = svc
        .handle(CloudAction::BuildReference {
            receipt_id: None,
            repository: "demo/repo".into(),
            environment: "github-actions".into(),
            native_task_id: Some("999001".into()),
            branch: Some("main".into()),
            commit_sha: Some("abcdef1234567890".into()),
            pr_number: Some(42),
            ci_summary: Some("CI success".into()),
            log_excerpt: Some(log_text.into()),
            url: Some("https://github.com/demo/repo/actions/runs/999001".into()),
        })
        .unwrap();
    let art: ArtifactReference = serde_json::from_value(ref_res.payload).unwrap();
    assert!(art.text.contains("仓库：demo/repo"));
    assert!(art.text.contains("原生任务 ID：999001"));
    assert!(art.text.contains("PR：#42"));
    assert!(art.text.contains("build ok"));
}

#[test]
fn input_validation_rejects_shell_and_flag_injection() {
    assert!(github::validate_repo("-rf/repo").is_err());
    assert!(github::validate_repo("a/b;whoami").is_err());
    assert!(github::validate_repo("a/../b").is_err());
    assert!(github::validate_branch("-c").is_err());
    assert!(github::validate_branch("feat/../main").is_err());
    assert!(github::validate_workflow("run.sh").is_err());
    assert!(github::validate_workflow("../ci.yml").is_err());
    assert!(github::validate_run_id("123;ls").is_err());
    assert!(github::validate_idempotency_key("short").is_err());
    assert!(github::validate_https_github_url(Some("javascript:alert(1)")).is_err());
    assert!(github::validate_repo("waynewayne893/Libravion").is_ok());
    assert!(github::validate_branch("feat/030-cloud-github").is_ok());
    assert!(github::validate_workflow("personal-stable.yml").is_ok());
}

#[test]
fn synthetic_vs_live_evidence_source_is_explicitly_separated() {
    assert!(!EvidenceSource::Synthetic.is_live_remote());
    assert!(!EvidenceSource::LocalReceiptStore.is_live_remote());
    assert!(EvidenceSource::LiveRemote.is_live_remote());
}

#[test]
#[ignore = "live read-only GitHub CLI verification — no workflow submit, no billing, no repo write"]
fn live_readonly_github_receipt_and_restart_query() {
    let gh = PathBuf::from("/opt/homebrew/bin/gh");
    assert!(gh.is_file(), "expected /opt/homebrew/bin/gh");

    let (_dir, db_path) = temp_db("live-readonly");
    let runner = OsCommandRunner;
    let approval = MockApproval::new(false);
    let repo = "waynewayne893/Libravion";

    let first_run_id: String;
    {
        let mut store = ReceiptStore::open(&db_path).unwrap();
        let mut svc = CloudService::new(&mut store, &runner, &approval, Some(gh.clone()), None);

        let ov_res = svc
            .handle(CloudAction::QueryRepoOverview {
                project_id: None,
                repository: repo.into(),
                branch: None,
            })
            .expect("live read-only QueryRepoOverview failed");
        assert_eq!(ov_res.evidence_source, EvidenceSource::LiveRemote);
        assert!(ov_res.live_remote);

        let ov: RepoOverview = serde_json::from_value(ov_res.payload).unwrap();
        assert!(
            !ov.runs.is_empty(),
            "expected at least one historical CI run; partial_errors={:?}",
            ov.partial_errors
        );
        assert!(!ov.branches.is_empty(), "expected branches");
        assert!(!ov.commits.is_empty(), "expected commits");
        first_run_id = ov.runs[0].database_id.to_string();

        let status_res = svc
            .handle(CloudAction::QueryRunStatus {
                receipt_id: None,
                repository: repo.into(),
                native_task_id: first_run_id.clone(),
            })
            .expect("live read-only QueryRunStatus failed");
        assert_eq!(status_res.evidence_source, EvidenceSource::LiveRemote);
        assert!(status_res.live_remote);
        let detail: WorkflowRunDetail = serde_json::from_value(status_res.payload).unwrap();
        println!(
            "LIVE_RECEIPT repo={repo} run_id={} name={:?} status={} conclusion={:?} branches={} commits={} prs={} workflows={} artifacts={} evidence=live_remote",
            detail.database_id,
            detail.name,
            detail.status,
            detail.conclusion,
            ov.branches.len(),
            ov.commits.len(),
            ov.pull_requests.len(),
            ov.workflows.len(),
            detail.artifacts.len()
        );
    }

    // Reopen SQLite to verify restart query of the real live_remote receipt.
    let mut reopened = ReceiptStore::open(&db_path).unwrap();
    let mut svc = CloudService::new(&mut reopened, &runner, &approval, Some(gh), None);
    let queried = svc
        .handle(CloudAction::ListReceipts {
            repository: Some(repo.into()),
            environment: Some("github-actions".into()),
            native_task_id: Some(first_run_id.clone()),
            provider: Some(CloudProvider::GithubActions),
            only_blocked: false,
        })
        .unwrap();
    let rows: Vec<CloudReceipt> = serde_json::from_value(queried.payload).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].evidence_source, EvidenceSource::LiveRemote);
    assert_eq!(rows[0].native_task_id.as_deref(), Some(first_run_id.as_str()));
    assert_eq!(approval.count(), 0, "read-only live test must never invoke approval gate");
}

#[test]
fn dispatch_never_guesses_a_new_run_from_latest_history() {
    for (stdout, expected) in [
        ("https://github.com/demo/repo/actions/runs/81\n", Some("81")),
        ("https://github.com/demo/other/actions/runs/81", None),
        ("https://github.com/demo/repo/actions/runs/81/jobs/2", None),
        ("https://github.com/demo/repo/actions/runs/9\nhttps://github.com/demo/repo/actions/runs/81", None),
        ("", None),
    ] {
        let mut store = ReceiptStore::open_in_memory().unwrap();
        let runner = MockRunner::new(move |args| {
            assert_eq!(args[0], "workflow", "must never guess from a historic dispatch");
            ok_out(stdout)
        });
        let approval = MockApproval::new(true);
        let mut service = CloudService::new(&mut store, &runner, &approval, Some("/fake/gh".into()), None);
        let submit = |key: &str| CloudAction::SubmitWorkflow {
            project_id: None,
            repository: "demo/repo".into(),
            environment: "ci".into(),
            workflow: "ci.yml".into(),
            branch: "main".into(),
            idempotency_key: key.into(),
            authorization_confirmed: true,
        };
        let response = service.handle(submit("dispatch-original")).unwrap();
        let row: CloudReceipt = serde_json::from_value(response.payload).unwrap();
        assert_eq!(row.native_task_id.as_deref(), expected);
        assert_eq!(row.resubmit_blocked, expected.is_none());
        if expected.is_none() {
            assert_eq!(service.handle(submit("dispatch-retry")).unwrap_err().kind, CloudErrorKind::ResubmitBlocked);
        }
        for (repository, run) in [("demo/repo", "80"), ("other/repo", "81")] {
            let error = service.handle(CloudAction::QueryRunStatus {
                receipt_id: Some(row.receipt_id.clone()),
                repository: repository.into(),
                native_task_id: run.into(),
            }).unwrap_err();
            assert_eq!(error.kind, CloudErrorKind::InvalidInput);
        }
        assert_eq!(runner.recorded_calls().len(), 1);
        assert_eq!(store.get_receipt(&row.receipt_id).unwrap().unwrap(), row);
    }
}
