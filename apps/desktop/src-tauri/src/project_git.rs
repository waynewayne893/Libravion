//! User-invoked local Git operations scoped to a pinned project binding.
//! No repository paths, command strings, revisions or executable names over IPC.
use crate::{only_main_window, Ipc, Store};
use serde::Deserialize;
use serde_json::Value;

#[cfg(target_os = "macos")]
mod desktop;
#[cfg(target_os = "macos")]
mod git;
#[cfg(target_os = "macos")]
mod journal;
#[cfg(target_os = "macos")]
mod repository;
#[cfg(target_os = "macos")]
mod review;
#[cfg(target_os = "macos")]
mod shadow;
#[cfg(target_os = "macos")]
mod source_search;
#[cfg(all(test, target_os = "macos"))]
mod tests;
#[cfg(target_os = "macos")]
mod worktree;
#[cfg(all(test, target_os = "macos"))]
pub(crate) static TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(all(test, target_os = "macos"))]
pub(crate) use tests::test_repository;

#[cfg(target_os = "macos")]
type Local<T> = Result<T, Fault>;

#[cfg(target_os = "macos")]
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
enum Fault {
    Stale,
    Untrusted,
    Layout,
    Limit,
    Tools,
    Dirty,
    Unborn,
    Protected,
    Busy,
    Collision,
    Name,
    Volume,
    Partial,
    RecoveryBlocked,
}

#[cfg(target_os = "macos")]
impl From<std::io::Error> for Fault {
    fn from(_: std::io::Error) -> Self {
        Self::Untrusted
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    bound_at_ms: i64,
    action: Action,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Deserialize)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Action {
    Status {},
    Diff {
        snapshot: String,
        change: usize,
    },
    Search {
        snapshot: String,
        needle: String,
    },
    Review {
        snapshot: String,
        change: usize,
        stamp: String,
        revision: i64,
        verdict: Verdict,
    },
    Switch {
        snapshot: String,
        worktree: usize,
    },
    Create {
        snapshot: String,
        branch: String,
    },
    Recover {
        snapshot: String,
        decision: Decision,
    },
}

// The UI can select one previously displayed result by ordinal. It never
// supplies a source path or bytes to persist as a Git-origin record.
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SourceSelection {
    snapshot: String,
    needle: String,
    hit: usize,
}

#[cfg(target_os = "macos")]
pub(crate) fn context_excerpt(
    db: &Store,
    project: i64,
    selection: &SourceSelection,
) -> crate::Result<String> {
    desktop::excerpt(db, project, selection)
        .map_err(|_| "无法核对源码摘录，请刷新工作树并重新查找。".into())
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Verdict {
    Accepted,
    Changes,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Decision {
    Finish,
    Clear,
}

pub(crate) fn context_reference(db: &Store, project: i64) -> crate::Result<String> {
    #[cfg(target_os = "macos")]
    {
        desktop::reference(db, project)
            .map_err(|_| "无法核对 Git 引用。请先刷新该项目的本地 Git 状态。".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (db, project);
        Err("此系统暂不支持 Git 引用".into())
    }
}

#[tauri::command]
pub(crate) async fn project_git_request(
    window: tauri::WebviewWindow,
    project_id: i64,
    request: Request,
) -> Ipc<Value> {
    only_main_window(&window)?;
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || desktop::handle(&window, project_id, request))
            .await
            .map_err(|_| "Busy".to_owned())?
            .map_err(|e| format!("{e:?}"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (project_id, request);
        Err("当前系统暂不支持本地 Git 工作台".into())
    }
}
