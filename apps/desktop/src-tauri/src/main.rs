#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};

pub mod agent_adapter;
mod agent_account;
mod app_data;
mod agent_auth;
pub mod continuity;
pub mod dsh_native;
#[cfg(windows)]
mod dsh_live;
#[cfg(not(windows))]
#[path = "dsh_live_unsupported.rs"]
mod dsh_live;
mod native_preview;
mod provider_stats;
mod events;
mod harness;
mod engineering;
mod native;
#[cfg(windows)]
mod process_host;
#[cfg(not(windows))]
#[path = "process_host_unsupported.rs"]
mod process_host;
mod runtime;
mod state_contract;
mod stop;
mod store;
mod tier1a_ipc;
mod session_lifecycle;
mod project_folder;
mod project_folder_git;
mod github_mcp;
mod google_identity;
mod updates;

use native::Registry;
use serde_json::{json, Value};
use std::sync::Mutex;
use store::{Edit, Store};
use tauri::{ipc::Channel, Manager, State};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
type Ipc<T> = std::result::Result<T, String>;
struct Core {
    control: stop::Control,
    db: Mutex<Store>,
    registry: std::sync::Arc<Mutex<Registry>>,
    cwd: std::path::PathBuf,
    data_root: std::path::PathBuf,
    updates: std::sync::Arc<updates::Service>,
}
impl Core {
    fn db(&self) -> Ipc<std::sync::MutexGuard<'_, Store>> {
        self.updates.check_workspace()?;
        self.db.lock().map_err(|_| "工作区已锁定".to_owned())
    }
}
#[tauri::command]
fn workspace(window: tauri::WebviewWindow, core: State<'_, Core>, edit: Option<Edit>) -> Ipc<Value> {
    // Keep the same registry → DB order as execute/reconcile, including the
    // gap before a live turn has acquired a SQLite reservation.
    let _lifecycle = if matches!(&edit, Some(Edit::SessionLifecycle(_))) {
        only_main_window(&window)?;
        let guard = core.updates.begin_agent_operation()?;
        let registry = core.registry.try_lock().map_err(|_| "请等待 Codex 任务结束")?;
        if !registry.active_tasks().is_empty() || core.control.requested().map_err(|e| e.to_string())? {
            return Err("运行或停止状态未确认，无法更改会话".into());
        }
        Some((guard, registry))
    } else {
        None
    };
    let mut db = core.db()?;
    match edit {
        Some(action) => db.edit(action),
        None => db.snapshot(),
    }
    .map_err(|e| e.to_string())
}

fn only_main_window(window: &tauri::WebviewWindow) -> Ipc<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("此操作仅在主窗口可用".into())
    }
}

#[tauri::command]
fn read_project_folder(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    project_id: i64,
) -> Ipc<Option<project_folder::ProjectFolder>> {
    only_main_window(&window)?;
    let binding = core.db()?.project_folder(project_id).map_err(|e| e.to_string())?;
    Ok(binding.map(project_folder::ProjectFolder::inspect_git))
}

#[tauri::command]
fn unbind_project_folder(window: tauri::WebviewWindow, core: State<'_, Core>, project_id: i64) -> Ipc<()> {
    only_main_window(&window)?;
    let bench = window.state::<engineering::Workbench>();
    let _binding = bench.binding_guard(project_id)?;
    let mut db = core.db()?;
    engineering::check_rebind(&db, project_id)?;
    db.unbind_project_folder(project_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_project_folder(
    window: tauri::WebviewWindow,
    project_id: i64,
) -> Ipc<Option<project_folder::ProjectFolder>> {
    only_main_window(&window)?;
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = project_id;
        Err("当前仅支持 Windows 和 macOS 文件夹选择器".into())
    }
    #[cfg(target_os = "macos")]
    {
        use std::sync::atomic::{AtomicBool, Ordering};
        static PICKING: AtomicBool = AtomicBool::new(false);
        struct PickerLease;
        impl Drop for PickerLease {
            fn drop(&mut self) { PICKING.store(false, Ordering::Release); }
        }
        {
            let core = window.state::<Core>();
            core.db()?.require_project(project_id).map_err(|e| e.to_string())?;
        }
        if PICKING.swap(true, Ordering::AcqRel) {
            return Err("已有文件夹选择器打开".into());
        }
        let lease = PickerLease;
        let (sender, receiver) = std::sync::mpsc::channel();
        window
            .run_on_main_thread(move || {
                let choice = project_folder::pick_folder(0)
                    .and_then(|p| p.map(|p| project_folder::validated_folder(&p)).transpose());
                let _ = sender.send(choice);
            })
            .map_err(|_| "无法打开文件夹选择器".to_string())?;
        let (chosen, _lease) = tauri::async_runtime::spawn_blocking(move || {
            let choice = receiver
                .recv()
                .map_err(|_| "文件夹选择器未能完成".to_string())
                .and_then(|chosen| chosen);
            (choice, lease)
        })
        .await
        .map_err(|_| "文件夹选择器未能完成".to_string())?;
        let Some(path) = chosen? else { return Ok(None); };
        let core = window.state::<Core>();
        let bench = window.state::<engineering::Workbench>();
        let _binding = bench.binding_guard(project_id)?;
        let binding = {
            let mut db = core.db()?;
            engineering::check_rebind(&db, project_id)?;
            db.bind_project_folder(project_id, &path).map_err(|e| e.to_string())?
        };
        Ok(Some(binding.inspect_git()))
    }
    #[cfg(windows)]
    {
        use std::sync::atomic::{AtomicBool, Ordering};
        static PICKING: AtomicBool = AtomicBool::new(false);
        struct PickerLease;
        impl Drop for PickerLease {
            fn drop(&mut self) { PICKING.store(false, Ordering::Release); }
        }
        {
            let core = window.state::<Core>();
            core.db()?.require_project(project_id).map_err(|e| e.to_string())?;
        }
        let owner = window.hwnd().map_err(|_| "主窗口不可用")?.0 as isize;
        if PICKING.swap(true, Ordering::AcqRel) {
            return Err("已有文件夹选择器打开".into());
        }
        let lease = PickerLease;
        let (chosen, _lease) = tauri::async_runtime::spawn_blocking(move || {
            let choice = project_folder::pick_folder(owner)
                .and_then(|p| p.map(|p| project_folder::validated_folder(&p)).transpose());
            (choice, lease)
        })
        .await.map_err(|_| "文件夹选择器未能完成")?;
        let Some(path) = chosen? else { return Ok(None); };
        let core = window.state::<Core>();
        let bench = window.state::<engineering::Workbench>();
        let _binding = bench.binding_guard(project_id)?;
        let binding = {
            let mut db = core.db()?;
            engineering::check_rebind(&db, project_id)?;
            db.bind_project_folder(project_id, &path).map_err(|e| e.to_string())?
        };
        Ok(Some(binding.inspect_git()))
    }
}

#[tauri::command]
fn read_project_github_mcp(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    project_id: i64,
) -> Ipc<Option<github_mcp::ProjectGithubMcp>> {
    only_main_window(&window)?;
    let db = core.db()?;
    github_mcp::read_project_github_mcp(&db, project_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_project_github_repository(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    project_id: i64,
    repository: String,
) -> Ipc<github_mcp::ProjectGithubMcp> {
    only_main_window(&window)?;
    let mut db = core.db()?;
    github_mcp::save_project_github_repository(&mut db, project_id, &repository)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_project_github_mcp_enabled(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    project_id: i64,
    repository: String,
    enabled: bool,
) -> Ipc<github_mcp::ProjectGithubMcp> {
    only_main_window(&window)?;
    let mut db = core.db()?;
    github_mcp::set_project_github_mcp_enabled(&mut db, project_id, &repository, enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn github_mcp_call(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    request: github_mcp::ToolCallRequest,
) -> Ipc<github_mcp::GithubReadResult> {
    only_main_window(&window)?;
    if provider_stats::no_provider_mode() {
        return Err("Offline acceptance mode does not allow GitHub MCP network calls.".into());
    }
    let authorized = {
        let db = core.db()?;
        github_mcp::authorize_call(&db, &request).map_err(|e| e.to_string())?
    };
    tauri::async_runtime::spawn_blocking(move || {
        github_mcp::call_live_authorized(&authorized)
    })
    .await
    .map_err(|_| "GitHub MCP 读取中断".to_owned())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn github_mcp_fixture_call(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    request: github_mcp::ToolCallRequest,
) -> Ipc<github_mcp::IssueListResult> {
    only_main_window(&window)?;
    let db = core.db()?;
    github_mcp::call_local_fixture_list_issues(&db, &request).map_err(|e| e.to_string())
}

#[tauri::command]
fn scheduler(
    core: State<'_, Core>,
    planner: State<'_, Mutex<agent_adapter::governance::Planner>>,
    request: agent_adapter::governance::Query,
) -> Ipc<Value> {
    let host = planner.lock().map_err(|_| "调度器已锁定".to_owned())?;
    host.query(&mut core.db()?.0, request).map_err(|e| e.to_string())
}

#[tauri::command]
fn continuity(
    core: State<'_, Core>,
    request: continuity::Request,
    events: Channel<Value>,
) -> Ipc<Value> {
    use continuity::Request::{Inspect, List, Lookup};
    let write = !matches!(request, List { .. } | Inspect { .. } | Lookup { .. });
    let result = continuity::request(&mut core.db()?.0, request).map_err(|e| e.to_string())?;
    if write {
        let _ = events.send(json!({"schema":1,"kind":"continuity.changed","id":result["id"]}));
    }
    Ok(result)
}

#[tauri::command]
fn harness_capabilities() -> Value {
    harness::capabilities()
}
#[tauri::command]
fn cancel_turn(core: State<'_, Core>, binding: stop::Binding) -> Ipc<()> {
    core.control.request(&binding).map_err(|e| e.to_string())
}

#[tauri::command]
fn adapter(core: State<'_, Core>) -> Ipc<Value> {
    let r = core.registry.try_lock().map_err(|_| "Codex 正忙")?;
    let status = native::access_status();
    Ok(json!({
        "provider": "codex",
        "macB1Chat": native::personal_mac_b1_chat_enabled() && r.codex.is_some(),
        "executable": r.codex,
        "warning": status.warning,
        "blocked": status.blocked
    }))
}

#[tauri::command]
async fn connect(app: tauri::AppHandle, events: Channel<Value>) -> Ipc<native::Catalog> {
    let guard = app
        .state::<Core>()
        .updates
        .begin_agent_operation()
        .map_err(|e| e)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let core = app.state::<Core>();
        let mut r = core.registry.try_lock().map_err(|_| "Codex 正忙")?;
        let runtime = core.db()?.runtime_id().map_err(|e| e.to_string())?;
        r.connect(
            &core.cwd,
            events::Events::new(runtime, move |v| {
                let _ = events.send(v);
            }),
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "连接中断")?
}

#[tauri::command]
async fn send_text(
    app: tauri::AppHandle,
    session: i64,
    runtime_id: String,
    catalog_epoch: u64,
    request_id: String,
    model: String,
    effort: Option<String>,
    prompt: String,
) -> std::result::Result<(), Value> {
    let guard = app.state::<Core>().updates.begin_agent_operation()
        .map_err(|_| json!({"notSent":true, "reason":"workspace"}))?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        app.state::<Core>().send_checked(runtime::Request {
            session, runtime_id, catalog_epoch, request_id, model, effort, prompt,
        })
    })
    .await
    .map_err(|_| json!("发送状态未知，请核对会话"))?
}

impl Core {
    fn guard(&self) -> Ipc<()> {
        harness::admit_live(harness::Profile::ChatOnly).map_err(|e| e.to_string())?;
        let access = native::access_status();
        #[cfg(target_os = "macos")]
        if !access.blocked && native::personal_mac_b1_chat_enabled() {
            // B1 never launches in the generic workspace-v1/runtime directory.
            let registry = self.registry.try_lock().map_err(|_| "Codex 正忙")?;
            return registry.check_b1_cwd().map_err(|e| e.to_string());
        }
        if access.blocked
            || self
                .cwd
                .read_dir()
                .map_err(|_| "运行目录不可用")?
                .next()
                .is_some()
        {
            return Err("访问受限或运行目录非空，已阻止操作".into());
        }
        Ok(())
    }
}

#[tauri::command]
async fn disconnect(app: tauri::AppHandle, runtime_id: String) -> Ipc<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<Core>();
        let mut r = core.registry.try_lock().map_err(|_| "Codex 正忙")?;
        if r.connection.is_none() {
            return Ok(());
        }
        r.identify(&runtime_id).map_err(|e| e.to_string())?;
        r.close("user").map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "退出状态未知")?
}

#[tauri::command]
async fn reconcile(app: tauri::AppHandle, runtime_id: String, session: i64) -> Ipc<()> {
    let guard = app
        .state::<Core>()
        .updates
        .begin_agent_operation()
        .map_err(|e| e)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let core = app.state::<Core>();
        core.guard()?;
        core.reconcile(&runtime_id, session)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "核对中断")?
}

#[tauri::command]
async fn dsh_live_request(app: tauri::AppHandle, request: dsh_live::Request, events: Channel<Value>) -> Ipc<Value> {
    // Cancelling is always admitted, including while the update gate is
    // closed; it only flags the active mailbox and never starts a new task.
    let read_only = matches!(
        &request,
        dsh_live::Request::Status {} | dsh_live::Request::Cancel { .. }
    );
    let guard = if read_only {
        None
    } else {
        Some(
            app.state::<Core>()
                .updates
                .begin_agent_operation()
                .map_err(|e| e)?,
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        app.state::<dsh_live::Host>().handle(request, |event| { let _ = events.send(event); })
    }).await.map_err(|_| "DSH 宿主中断，请检查持久化记录")?
}

#[tauri::command]
async fn native_preview_request(window: tauri::WebviewWindow, app: tauri::AppHandle, request: native_preview::Request, events: Channel<Value>) -> Ipc<Value> {
    if matches!(&request, native_preview::Request::SessionLifecycle { .. }) {
        only_main_window(&window)?;
    }
    let read_only = matches!(
        &request,
        native_preview::Request::Status {} | native_preview::Request::Cancel { .. }
    );
    let guard = if read_only {
        None
    } else {
        Some(
            app.state::<Core>()
                .updates
                .begin_agent_operation()
                .map_err(|e| e)?,
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        match &request {
            native_preview::Request::NewInProject { project_id, .. }
            | native_preview::Request::SessionLifecycle { project_id: Some(project_id), .. } => {
                let core = app.state::<Core>();
                core.db()?.require_project(*project_id).map_err(|e| e.to_string())?;
            }
            _ => {}
        }
        app.state::<native_preview::Host>().handle_ipc(request, |event| { let _ = events.send(event); })
    }).await.map_err(|_| "Native Preview 宿主中断，请核对持久化记录")?
}

#[tauri::command]
fn dsh_native_status() -> Ipc<Value> {
    Ok(dsh_native::status_value())
}

#[tauri::command]
fn gui_test_mode() -> Value {
    json!({
        "noProvider": provider_stats::no_provider_mode(),
        "starts": provider_stats::start_counts(),
    })
}

// The only operation is a read over the Codex connection the workbench already
// owns. It runs off the UI thread because the vendor may take seconds to
// answer, and it never starts a provider or changes the account.
#[tauri::command]
async fn agent_account_request(app: tauri::AppHandle, request: agent_account::Request) -> Ipc<Value> {
    if !matches!(request, agent_account::Request::Read {}) {
        return Err("账号与额度只支持读取".into());
    }
    tauri::async_runtime::spawn_blocking(move || agent_account::read(&app.state::<Core>()))
        .await
        .map_err(|_| "账号读取中断，未取得结果".to_owned())
}

#[tauri::command]
fn dsh_native_snapshot(
    host: State<'_, Mutex<dsh_native::DshNativeHost>>,
) -> Ipc<Value> {
    let host = host.lock().map_err(|_| "DSH 原生 chat 状态已锁定".to_owned())?;
    Ok(host.snapshot())
}

#[tauri::command]
fn dsh_native_fixture_seed(
    host: State<'_, Mutex<dsh_native::DshNativeHost>>,
) -> Ipc<Value> {
    let mut host = host.lock().map_err(|_| "DSH 原生 chat 状态已锁定".to_owned())?;
    host.seed_fixture().map_err(|e| e.to_string())?;
    Ok(host.snapshot())
}

#[tauri::command]
fn dsh_native_fixture_send(
    host: State<'_, Mutex<dsh_native::DshNativeHost>>,
    session_id: String,
    prompt: String,
) -> Ipc<Value> {
    let mut host = host.lock().map_err(|_| "DSH 原生 chat 状态已锁定".to_owned())?;
    host.fixture_send(&session_id, &prompt).map_err(|e| e.to_string())?;
    Ok(host.snapshot())
}

#[tauri::command]
fn dsh_native_fixture_set_config(
    host: State<'_, Mutex<dsh_native::DshNativeHost>>,
    session_id: String,
    config_id: String,
    value: String,
) -> Ipc<Value> {
    let mut host = host.lock().map_err(|_| "DSH 原生 chat 状态已锁定".to_owned())?;
    host.fixture_set_config(&session_id, &config_id, &value).map_err(|e| e.to_string())?;
    Ok(host.snapshot())
}

/// Read-only backend proof used by both the update UI and the install gate.
/// Lock contention is treated as busy so a just-started turn cannot be missed
/// in the window between admission and its native turn registration.
fn collect_active_tasks(app: &tauri::AppHandle) -> Vec<String> {
    let mut tasks = Vec::new();
    let core = app.state::<Core>();
    match core.registry.try_lock() {
        Ok(registry) => tasks.extend(registry.active_tasks()),
        Err(std::sync::TryLockError::WouldBlock) => tasks.push("Codex 正在处理请求".into()),
        Err(std::sync::TryLockError::Poisoned(_)) => tasks.push("Codex 任务状态未知".into()),
    }
    match core.db.try_lock() {
        Ok(store) => tasks.extend(updates::persisted_store_tasks(&store)),
        Err(std::sync::TryLockError::WouldBlock) => {
            tasks.push("工作区数据库正在处理请求".into())
        }
        Err(std::sync::TryLockError::Poisoned(_)) => {
            tasks.push("工作区数据库状态未知".into())
        }
    }
    let dsh = app.state::<dsh_live::Host>();
    tasks.extend(dsh.active_tasks());
    let preview = app.state::<native_preview::Host>();
    tasks.extend(preview.active_tasks());
    tasks.extend(tier1a_ipc::active_update_blockers(&core.data_root));
    if app.state::<agent_auth::Host>().login_in_progress() {
        tasks.push("Agent authorization is in progress".into());
    }
    if app.state::<google_identity::Host>().login_in_progress() {
        tasks.push("Google sign-in is in progress".into());
    }
    tasks.sort();
    tasks.dedup();
    tasks
}

fn updater_status_value(app: &tauri::AppHandle) -> Ipc<Value> {
    let mut value = serde_json::to_value(app.state::<Core>().updates.status())
        .map_err(|_| "无法读取更新状态".to_owned())?;
    let object = value
        .as_object_mut()
        .ok_or_else(|| "无法读取更新状态".to_owned())?;
    object.insert(
        "activeTasks".into(),
        serde_json::to_value(collect_active_tasks(app)).map_err(|_| "无法读取任务状态".to_owned())?,
    );
    Ok(value)
}

#[tauri::command]
fn updater_status(app: tauri::AppHandle) -> Ipc<Value> {
    updater_status_value(&app)
}

#[tauri::command]
fn updater_set_channel(app: tauri::AppHandle, channel: String) -> Ipc<Value> {
    let channel = updates::Channel::parse(&channel)?;
    app.state::<Core>().updates.set_channel(channel)?;
    updater_status_value(&app)
}

#[tauri::command]
async fn updater_check(app: tauri::AppHandle, channel: String) -> Ipc<updates::CheckResult> {
    let channel = updates::Channel::parse(&channel)?;
    let service = app.state::<Core>().updates.clone();
    Ok(service.check_update(&app, channel).await)
}

fn blocked_update(active: Vec<String>) -> Value {
    json!({
        "status": "blocked_by_active_tasks",
        "activeTasks": active,
        "message": "检测到正在运行或尚未确认完成的后台 Agent 任务。请等待完成或手动停止后再更新；Libravion 不会静默中断它们。"
    })
}

async fn download_and_launch(
    app: &tauri::AppHandle,
    service: &std::sync::Arc<updates::Service>,
    update: tauri_plugin_updater::Update,
    info: updates::UpdateInfo,
    kind: &'static str,
    events: &Channel<Value>,
) -> Ipc<Value> {
    let from = service.current_version().to_owned();
    let mut downloaded = 0u64;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded = downloaded.saturating_add(chunk as u64);
                let _ = events.send(json!({
                    "phase": "downloading",
                    "downloaded": downloaded,
                    "total": total
                }));
            },
            || {
                let _ = events.send(json!({ "phase": "verifying" }));
            },
        )
        .await
        .map_err(|e| format!("下载或签名校验失败：{e}"))?;
    updates::verify_downloaded_bytes(&bytes, &info.sha256).map_err(|e| e.to_string())?;

    // The hold has blocked new operations since before the download. Probe
    // once more immediately before replacing anything, in case an external
    // runtime started outside the command admission path.
    let active = collect_active_tasks(app);
    if !active.is_empty() {
        return Ok(blocked_update(active));
    }
    service.check_tier1a_interlock()?;

    let snapshot = {
        let core = app.state::<Core>();
        service
            .create_snapshot(kind, &from, &info.version, &core.db)
            .map_err(|e| format!("创建更新前快照失败，已取消更新：{e}"))?
    };
    updates::mark_update_pending(service, kind, &from, &info.version, &snapshot)
        .map_err(|e| format!("保存更新恢复状态失败，已取消更新：{e}"))?;
    let _ = events.send(json!({ "phase": "installing", "version": info.version }));
    match update.install(&bytes) {
        Ok(()) => {
            let _ = events.send(json!({ "phase": "restarting", "version": info.version }));
            app.restart()
        }
        Err(error) => {
            // The pending marker may survive on disk. The caller has to say so
            // instead of silently forgetting an unfinished update.
            let cleared = updates::clear_pending_after_failed_launch(service);
            Err(match cleared {
                Ok(()) => format!("安装程序启动失败：{error}"),
                // The wording comes from the persistence layer: it states
                // whether the marker was cleared or the disk still holds it.
                Err(clear_error) => format!("安装程序启动失败：{error}；{clear_error}"),
            })
        }
    }
}

#[tauri::command]
async fn updater_install(
    app: tauri::AppHandle,
    channel: String,
    version: String,
    events: Channel<Value>,
) -> Ipc<Value> {
    let channel = updates::Channel::parse(&channel)?;
    let service = app.state::<Core>().updates.clone();
    let active = collect_active_tasks(&app);
    if !active.is_empty() {
        return Ok(blocked_update(active));
    }
    let hold = service.acquire_update_hold().map_err(|e| e)?;
    let active = collect_active_tasks(&app);
    if !active.is_empty() {
        drop(hold);
        return Ok(blocked_update(active));
    }
    let (update, info) = match service.candidate_for(channel, &version) {
        Ok(candidate) => candidate,
        Err(error) => {
            drop(hold);
            return Err(error);
        }
    };
    let result =
        download_and_launch(&app, &service, update, info, "install", &events).await;
    drop(hold);
    result
}

#[tauri::command]
async fn updater_rollback(
    app: tauri::AppHandle,
    version: String,
    events: Channel<Value>,
) -> Ipc<Value> {
    let service = app.state::<Core>().updates.clone();
    {
        let status = service.status();
        if status.rollback.target_version.as_deref() != Some(version.as_str()) {
            return Err("只允许回滚到记录中的上一可用版本".into());
        }
    }
    let (update, info) = service
        .rollback_candidate(&app, &version)
        .await
        .map_err(|e| e)?;
    let db_version = app.state::<Core>().db()?.schema_version();
    if !updates::rollback_schema_allowed(db_version, info.schema_version) {
        return Err(format!(
            "无法回滚：当前数据库版本 v{db_version} 高于目标版本声明的可读版本 v{}；已停止，未修改任何数据。",
            info.schema_version
        ));
    }
    if !updates::rollback_persistence_allowed(info.persistence_version) {
        return Err(format!(
            "无法回滚：目标版本声明支持的持久数据格式 v{} 低于当前 v{}；已停止，未修改任何数据。",
            info.persistence_version,
            updates::PERSISTENCE_FORMAT_VERSION
        ));
    }
    let active = collect_active_tasks(&app);
    if !active.is_empty() {
        return Ok(blocked_update(active));
    }
    let hold = service.acquire_update_hold().map_err(|e| e)?;
    let active = collect_active_tasks(&app);
    if !active.is_empty() {
        drop(hold);
        return Ok(blocked_update(active));
    }
    let result =
        download_and_launch(&app, &service, update, info, "rollback", &events).await;
    drop(hold);
    result
}

// The embedded assets are served by the Tauri custom protocol. The origin
// depends on the platform: Tauri serves `tauri://localhost` everywhere
// except on Windows and Android, where it serves the assets over https at
// `tauri.localhost`. The allowlist is therefore platform-specific and
// exact: the origin this build does not serve stays denied, so a URL that
// looks like the other platform's origin is refused.
//
// Denying the origin the platform does serve leaves the native webview on
// about:blank, because the app never loads its own document.
#[cfg(windows)]
const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] = &[("https", "tauri.localhost")];
#[cfg(not(windows))]
const TRUSTED_ENTRY_ORIGINS: &[(&str, &str)] = &[("tauri", "localhost")];

// The exact entry documents of the embedded single page application. Every
// other path of the bundle stays unreachable by navigation.
const TRUSTED_ENTRY_PATHS: &[&str] = &["/", "/index.html"];

// This single-page application has no remote views or deep links.
//
// Only the two exact trusted origins above and the two exact entry paths
// below may load. Credentials, queries and fragments are rejected, and every
// other scheme, host or path stays denied. A non-default explicit port is
// rejected as well; a default port is normalized away by the URL parser and
// denotes the same origin, so it stays allowed.
fn is_entry(url: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return false;
    }
    if url.query().is_some() || url.fragment().is_some() {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let scheme = url.scheme();
    TRUSTED_ENTRY_ORIGINS
        .iter()
        .any(|(trusted_scheme, trusted_host)| {
            scheme == *trusted_scheme && host == *trusted_host
        })
        && TRUSTED_ENTRY_PATHS.contains(&url.path())
}

/// Closes runtimes in order. `auth_host.close()` only runs after every other
/// runtime confirms shutdown, so a refused close leaves the account Host open
/// and usable for cancel/retry.
fn coordinate_window_close(
    close_dsh: impl FnOnce() -> bool,
    close_preview: impl FnOnce() -> bool,
    close_registry: impl FnOnce() -> bool,
    auth_host: &agent_auth::Host,
    clear_google: impl FnOnce(),
) -> bool {
    if !close_dsh() {
        return false;
    }
    if !close_preview() {
        return false;
    }
    if !close_registry() {
        return false;
    }
    if !auth_host.close() {
        return false;
    }
    clear_google();
    true
}

#[cfg(all(target_os = "macos", test))]
mod mac_chat;

fn main() {
    #[cfg(all(target_os = "macos", h1_handshake_probe))]
    {
        if let Err(err) = native::chat::h1_probe::run_cli() {
            eprintln!("H1_PROBE_ERROR: {err}");
            std::process::exit(1);
        }
        return;
    }
    #[cfg(all(target_os = "macos", b4_tier1a_probe))]
    {
        if let Err(err) = native::chat::b4_probe::run_cli() {
            eprintln!("B4_PROBE_ERROR: {err}");
            std::process::exit(1);
        }
        return;
    }
    let auth_host = agent_auth::Host::default();
    let auth_for_preview = auth_host.clone();
    tauri::Builder::default()
        .plugin(
            tauri_plugin_updater::Builder::new()
                .pubkey(updates::configured_pubkey())
                .build(),
        )
        .manage(google_identity::Host::default())
        .manage(auth_host)
        .invoke_handler(tauri::generate_handler![
            workspace,
            pick_project_folder,
            read_project_folder,
            unbind_project_folder,
            read_project_github_mcp,
            set_project_github_repository,
            set_project_github_mcp_enabled,
            github_mcp_call,
            github_mcp_fixture_call,
            adapter,
            connect,
            send_text,
            disconnect,
            reconcile,
            continuity,
            scheduler,
            harness_capabilities,
            engineering::engineering,
            cancel_turn,
            dsh_live_request,
            native_preview_request,
            gui_test_mode,
            agent_account_request,
            agent_auth::agent_auth_request,
            google_identity::google_identity_status,
            google_identity::google_identity_start,
            google_identity::google_identity_clear,
            dsh_native_status,
            dsh_native_snapshot,
            dsh_native_fixture_seed,
            dsh_native_fixture_send,
            dsh_native_fixture_set_config,
            updater_status,
            updater_set_channel,
            updater_check,
            updater_install,
            updater_rollback,
            tier1a_ipc::tier1a_host_status,
            tier1a_ipc::tier1a_record_disclosure,
            tier1a_ipc::tier1a_recover_reboot
        ])
        .setup(|app| {
            let exe = std::env::current_exe()?;
            let home = exe
                .parent()
                .ok_or(std::io::Error::other("missing executable directory"))?;
            let data = app_data::resolve_from_env(home).map_err(std::io::Error::other)?;
            let base = data.workspace_dir.clone();
            std::fs::create_dir_all(&base)
                .map_err(|e| std::io::Error::other(format!("workspace directory: {e}")))?;
            let updates =
                updates::Service::load(&data, env!("CARGO_PKG_VERSION")).map_err(std::io::Error::other)?;
            let db_path = base.join("workspace.sqlite3");
            let (store, _) = updates::open_workspace_with_recovery(&updates, &db_path)
                .map_err(std::io::Error::other)?;
            let _ = updates.cleanup_stale_staging(
                std::time::Duration::from_secs(24 * 3600),
                std::time::SystemTime::now(),
            );
            let registry = std::sync::Arc::new(Mutex::new(Registry::discover()));
            let watcher = std::sync::Arc::downgrade(&registry);
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(2));
                let Some(r) = watcher.upgrade() else { break };
                if let Ok(mut r) = r.try_lock() {
                    let _ = r.maintain(std::time::Instant::now());
                };
            });
            app.manage(Mutex::new(agent_adapter::governance::Planner::default()));
            app.manage(engineering::Workbench::default());
            app.manage(Core {
                control: Default::default(),
                db: Mutex::new(store),
                registry,
                cwd: base.join("runtime"),
                data_root: data.data_root.clone(),
                updates: updates.clone(),
            });
            // DSH fixture corruption is local to the DSH panel. It must not abort
            // setup before the main window (or the Codex workspace) is created.
            let dsh_host = dsh_native::DshNativeHost::open_for_app(base.join("dsh-native-chat.json"));
            app.manage(Mutex::new(dsh_host));
            #[cfg(windows)]
            app.manage(dsh_live::Host::new(base.join("dsh-live")));
            #[cfg(not(windows))]
            app.manage(updates.live.clone());
            app.manage(native_preview::Host::new(base.join("native-preview")).with_auth_host(auth_for_preview));
            app.manage(tier1a_ipc::Tier1aSurfaceState::from_data_root(&data.data_root));
            app.state::<google_identity::Host>().attach_store(base.join("google-identity.dpapi"));
            let data_dir = data.webview_data_dir.clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .data_directory(data_dir)
                .title("Libravion")
                .inner_size(1280.0, 800.0)
                .min_inner_size(800.0, 560.0)
                .center()
                .maximized(true)
                .use_https_scheme(true)
                .devtools(false)
                .disable_drag_drop_handler()
                .on_navigation(is_entry)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, _| false)
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let dsh = window.state::<dsh_live::Host>();
                let preview = window.state::<native_preview::Host>();
                let core = window.state::<Core>();
                let auth = window.state::<agent_auth::Host>();
                let closed = coordinate_window_close(
                    || dsh.close(),
                    || preview.close(),
                    || match core.registry.try_lock() {
                        Ok(mut registry) => registry.close("window").is_ok(),
                        Err(_) => false,
                    },
                    &auth,
                    || google_identity::clear_on_close(window),
                );
                if !closed {
                    api.prevent_close();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Libravion desktop host failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_entry_is_allowed() {
        #[cfg(windows)]
        let origins = ["https://tauri.localhost"];
        #[cfg(not(windows))]
        let origins = ["tauri://localhost"];
        for origin in origins {
            for path in ["/", "/index.html"] {
                assert!(
                    is_entry(&Url::parse(&format!("{origin}{path}")).unwrap()),
                    "{origin}{path}"
                );
            }
        }
    }

    #[test]
    fn the_origin_of_the_other_platform_is_not_trusted() {
        // The allowlist is platform-specific: the origin the other platform
        // serves must stay denied here, so a URL that looks like the foreign
        // origin cannot be used to reach the embedded bundle.
        #[cfg(windows)]
        let foreign = ["tauri://localhost/", "tauri://localhost/index.html"];
        #[cfg(not(windows))]
        let foreign = ["https://tauri.localhost/", "https://tauri.localhost/index.html"];
        for url in foreign {
            assert!(!is_entry(&Url::parse(url).unwrap()), "{url}");
        }
    }

    #[test]
    fn an_explicit_port_is_handled_per_platform() {
        // The URL parser removes a default port, so on the platform that
        // serves https the default port denotes the same origin and stays
        // allowed, while a non-default port is a different origin and stays
        // denied. The tauri scheme has no default port, so every explicit
        // port there is a different origin and stays denied.
        #[cfg(windows)]
        {
            assert!(is_entry(
                &Url::parse("https://tauri.localhost:443/index.html").unwrap()
            ));
            assert!(!is_entry(
                &Url::parse("https://tauri.localhost:8443/index.html").unwrap()
            ));
        }
        #[cfg(not(windows))]
        {
            assert!(!is_entry(
                &Url::parse("tauri://localhost:443/index.html").unwrap()
            ));
            assert!(!is_entry(
                &Url::parse("tauri://localhost:8443/index.html").unwrap()
            ));
        }
    }

    #[test]
    #[cfg(not(windows))]
    fn the_macos_custom_protocol_entry_is_not_denied() {
        // MAC-WK-001: the macOS asset origin is the tauri custom protocol.
        // Denying it leaves the native WKWebView on about:blank.
        assert!(is_entry(&Url::parse("tauri://localhost/").unwrap()));
        assert!(is_entry(
            &Url::parse("tauri://localhost/index.html").unwrap()
        ));
    }

    #[test]
    fn no_server_external_page_or_file_navigation() {
        for url in [
            "http://127.0.0.1:5173/",
            "http://localhost:4173/",
            "https://example.org/",
            "https://tauri.localhost.example.org/",
            "https://tauri.localhost:9999/",
            "https://tauri.localhost/other.html",
            "file:///C:/example.txt",
            "data:text/html,hello",
            // The macOS custom protocol origin is trusted only for the exact
            // entry documents.
            "tauri://localhost/other.html",
            "tauri://localhost/assets/index.js",
            "tauri://localhost.example.org/",
            "tauri://localhost:1234/",
            "tauri://user@localhost/",
            "tauri://localhost/?query",
            "tauri://localhost/#fragment",
            "tauri://localhost//evil.example/",
            "tauri://localhost./",
            "tauri://127.0.0.1/",
            "tauri://[::1]/",
            "tauri:localhost/",
            "https://tauri.localhost:8443/index.html",
            // Neither other schemes nor lookalike hosts are trusted.
            "http://tauri.localhost/",
            "tauri+http://localhost/",
            "https://tauri.localhost@evil.example/",
            "https://evil.example/tauri.localhost/",
            "https://tauri.localhost./",
        ] {
            assert!(!is_entry(&Url::parse(url).unwrap()), "{url}");
        }
    }

    #[test]
    fn window_close_refused_by_other_runtime_leaves_agent_auth_host_usable_and_retryable() {
        let auth = agent_auth::Host::new(false, false);
        let mut google_cleared = false;

        // DSH refuses close -> auth host stays open and usable.
        assert!(!coordinate_window_close(|| false, || true, || true, &auth, || google_cleared = true));
        assert!(!auth.is_closed());
        assert!(!google_cleared);
        assert!(auth.handle(agent_auth::Request::Status {}).is_ok());

        // Preview refuses close -> auth host stays open and usable.
        assert!(!coordinate_window_close(|| true, || false, || true, &auth, || google_cleared = true));
        assert!(!auth.is_closed());
        assert!(!google_cleared);

        // Registry refuses close -> auth host stays open and usable.
        assert!(!coordinate_window_close(|| true, || true, || false, &auth, || google_cleared = true));
        assert!(!auth.is_closed());
        assert!(!google_cleared);
        assert!(auth.handle(agent_auth::Request::Status {}).is_ok());

        // Retry succeeds once every runtime confirms shutdown.
        assert!(coordinate_window_close(|| true, || true, || true, &auth, || google_cleared = true));
        assert!(auth.is_closed());
        assert!(google_cleared);
    }
}
