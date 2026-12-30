//! Tauri IPC command entry point for Studio Cloud & GitHub.

use super::github;
use super::model::{CloudAction, CloudError, CloudErrorKind};
use super::receipt::ReceiptStore;
use super::runner::{ApprovalGate, OsCommandRunner};
use super::service::CloudService;
use crate::{human_terminal::confirm, mac_environment, Core, Ipc};
use serde_json::Value;
use tauri::{Manager, WebviewWindow};

struct TauriApprovalGate<'a> {
    window: &'a WebviewWindow,
}

impl ApprovalGate for TauriApprovalGate<'_> {
    fn confirm(
        &self,
        title: &'static str,
        body: String,
        button: &'static str,
    ) -> Result<(), CloudError> {
        confirm(self.window, title, body, button).map_err(|_| {
            CloudError::new(
                CloudErrorKind::AuthorizationRequired,
                "用户已取消或未确认本次授权操作。",
            )
        })
    }
}

fn serialize_err(err: CloudError) -> String {
    serde_json::to_string(&err).unwrap_or_else(|_| err.message)
}

#[tauri::command]
pub(crate) async fn cloud_request(window: WebviewWindow, action: CloudAction) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    let runner_window = window.clone();
    tauri::async_runtime::spawn_blocking(move || execute(runner_window, action))
        .await
        .map_err(|_| {
            serialize_err(CloudError::new(
                CloudErrorKind::SubmissionOutcomeUnknown,
                "云端请求执行中断，结果未知，请先刷新回执核对。",
            ))
        })?
}

fn execute(window: WebviewWindow, action: CloudAction) -> Ipc<Value> {
    let core = window.state::<Core>();
    crate::studio::available(&core)?;
    let _hold = if action.is_mutating_remote_or_billable() {
        Some(core.updates.begin_agent_operation()?)
    } else {
        None
    };

    let project_id = match &action {
        CloudAction::QueryRepoOverview { project_id, .. }
        | CloudAction::SubmitWorkflow { project_id, .. }
        | CloudAction::PrepareNativeLaunch { project_id, .. }
        | CloudAction::RecordManualReceipt { project_id, .. } => *project_id,
        _ => None,
    };

    let local_discovery = project_id.and_then(|pid| {
        let dir = crate::studio::directory(&core, pid, None).ok()?;
        let bound_repo = core
            .db()
            .ok()
            .and_then(|db| crate::github_mcp::read_project_github_mcp(&db, pid).ok().flatten())
            .map(|b| b.repository);
        github::discover_local_repo(&dir.path, bound_repo)
    });

    let receipt_path = core.data_root.join("studio-cloud").join("receipts.sqlite");
    let mut store = ReceiptStore::open(&receipt_path).map_err(serialize_err)?;
    let runner = OsCommandRunner;
    let approval = TauriApprovalGate { window: &window };
    let gh_path = mac_environment::github_cli();
    let mut service = CloudService::new(&mut store, &runner, &approval, gh_path, local_discovery);

    let response = service.handle(action).map_err(serialize_err)?;
    serde_json::to_value(response).map_err(|err| {
        serialize_err(CloudError::new(
            CloudErrorKind::StorageError,
            format!("响应编码失败: {err}"),
        ))
    })
}
