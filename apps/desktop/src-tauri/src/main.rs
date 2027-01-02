#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};

pub mod agent_adapter;
mod agent_account;
mod app_data;
#[cfg(target_os = "macos")]
mod mac_desktop;
#[cfg(target_os = "macos")]
mod mac_settings;
#[cfg(target_os = "macos")]
mod mac_update_bundle;
#[cfg(target_os = "macos")]
mod local_resources;
#[cfg(target_os = "macos")]
mod mac_directory;
#[cfg(target_os = "macos")]
mod human_terminal;
#[cfg(target_os = "macos")]
mod studio;
mod project_context;
#[cfg(target_os = "macos")]
mod mac_environment;
mod agent_auth;
pub mod continuity;
#[cfg(test)]
pub mod dsh_native;
#[cfg(windows)]
mod dsh_live;
#[cfg(not(windows))]
#[path = "dsh_live_unsupported.rs"]
mod dsh_live;
mod native_preview;
mod provider_stats;
mod provider_driver;
mod events;
mod harness;
mod engineering;
mod native;
#[cfg(windows)]
mod process_host;
#[cfg(not(windows))]
#[path = "process_host_unsupported.rs"]
mod process_host;
#[cfg(windows)]
mod windows_process;
#[cfg(windows)]
mod windows_runtime;
mod runtime;
mod state_contract;
mod stop;
mod store;
mod tier1a_ipc;
mod session_lifecycle;
mod project_archive;
mod project_folder;
mod project_git;
mod workflow;
mod project_folder_git;
mod github_mcp;
mod github_cli;
mod diagnostics;
mod skill_frontmatter;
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
        let store = self.db.lock().map_err(|_| "工作区已锁定".to_owned())?;
        self.updates.admit_workspace()?;
        store.verify_owner()?;
        Ok(store)
    }
}
#[tauri::command]
fn workspace(window: tauri::WebviewWindow, core: State<'_, Core>, edit: Option<Edit>) -> Ipc<Value> {
    // Keep the same registry → DB order as execute/reconcile, including the
    // gap before a live turn has acquired a SQLite reservation.
    if matches!(&edit, Some(Edit::ProjectArchive(_))) {
        only_main_window(&window)?;
    }
    let _lifecycle = if matches!(
        &edit,
        Some(Edit::SessionLifecycle(_) | Edit::RenameSession { .. })
    ) {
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
        Some(action) => project_context::edit_workspace(
            &mut db, &window.state::<native_preview::Host>(), action,
        ),
        None => db.snapshot(),
    }
    .map_err(|e| e.to_string())
}

// A separate preferences window must never become a second workspace client.
fn guarded_handler<R: tauri::Runtime>(
    handler: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        if !command_allowed(invoke.message.webview_ref().label(), invoke.message.command()) {
            invoke.resolver.reject("此窗口没有该操作权限");
            return true;
        }
        handler(invoke)
    }
}

fn command_allowed(label: &str, command: &str) -> bool {
    match label {
        "main" => command != "preferences_action",
        #[cfg(target_os = "macos")]
        mac_settings::LABEL => command == "preferences_action",
        _ => false,
    }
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
    let db = core.db()?;
    project_folder::read_binding(&db, project_id)
}

#[tauri::command]
fn unbind_project_folder(window: tauri::WebviewWindow, core: State<'_, Core>, project_id: i64) -> Ipc<()> {
    only_main_window(&window)?;
    let bench = window.state::<engineering::Workbench>();
    let _binding = bench.binding_guard(project_id)?;
    let mut db = core.db()?;
    engineering::check_rebind(&db, project_id)?;
    project_context::revoke_for_binding(&db, &window.state::<native_preview::Host>(), project_id)
        .map_err(|e| e.to_string())?;
    db.unbind_project_folder(project_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn pick_folder_path(window: tauri::WebviewWindow) -> Ipc<Option<String>> {
    only_main_window(&window)?;
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Err("当前仅支持 Windows 和 macOS 文件夹选择器".into())
    }
    #[cfg(any(target_os = "macos", windows))]
    {
        #[cfg(target_os = "macos")]
        mac_desktop::installed_only()?;
        use std::sync::atomic::{AtomicBool, Ordering};
        static PICKING: AtomicBool = AtomicBool::new(false);
        struct PickerLease;
        impl Drop for PickerLease {
            fn drop(&mut self) { PICKING.store(false, Ordering::Release); }
        }
        if PICKING.swap(true, Ordering::AcqRel) {
            return Err("已有文件夹选择器打开".into());
        }
        let lease = PickerLease;
        #[cfg(target_os = "macos")]
        {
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
            chosen
        }
        #[cfg(windows)]
        {
            let owner = window.hwnd().map_err(|_| "主窗口不可用")?.0 as isize;
            let (chosen, _lease) = tauri::async_runtime::spawn_blocking(move || {
                let choice = project_folder::pick_folder(owner)
                    .and_then(|p| p.map(|p| project_folder::validated_folder(&p)).transpose());
                (choice, lease)
            })
            .await
            .map_err(|_| "文件夹选择器未能完成".to_string())?;
            chosen
        }
    }
}

#[tauri::command]
fn bind_project_folder_path(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    project_id: i64,
    path: String,
) -> Ipc<Option<project_folder::ProjectFolder>> {
    only_main_window(&window)?;
    #[cfg(target_os = "macos")]
    mac_desktop::installed_only()?;
    let canonical = project_folder::validated_folder(std::path::Path::new(&path))?;
    let bench = window.state::<engineering::Workbench>();
    let _binding = bench.binding_guard(project_id)?;
    let mut db = core.db()?;
    db.require_project(project_id).map_err(|e| e.to_string())?;
    engineering::check_rebind(&db, project_id)?;
    project_context::revoke_for_binding(&db, &window.state::<native_preview::Host>(), project_id)
        .map_err(|e| e.to_string())?;
    db.bind_project_folder(project_id, &canonical).map_err(|e| e.to_string())?;
    project_folder::read_binding(&db, project_id)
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
        mac_desktop::installed_only()?;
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
        let mut db = core.db()?;
        engineering::check_rebind(&db, project_id)?;
        project_context::revoke_for_binding(&db, &window.state::<native_preview::Host>(), project_id)
            .map_err(|e| e.to_string())?;
        db.bind_project_folder(project_id, &path).map_err(|e| e.to_string())?;
        project_folder::read_binding(&db, project_id)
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
        let mut db = core.db()?;
        engineering::check_rebind(&db, project_id)?;
        project_context::revoke_for_binding(&db, &window.state::<native_preview::Host>(), project_id)
            .map_err(|e| e.to_string())?;
        db.bind_project_folder(project_id, &path).map_err(|e| e.to_string())?;
        project_folder::read_binding(&db, project_id)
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
    github_mcp::read_project_github_mcp(&db, project_id).map_err(|e| e.code.to_owned())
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
        .map_err(|e| e.code.to_owned())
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
        .map_err(|e| e.code.to_owned())
}

#[tauri::command]
async fn github_mcp_call(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    request: github_mcp::ToolCallRequest,
    expected_revision: i64,
) -> Ipc<github_mcp::VerifiedRead> {
    only_main_window(&window)?;
    if provider_stats::no_provider_mode() {
        return Err("offline".into());
    }
    let authorized = {
        let db = core.db()?;
        github_mcp::authorize_revision(&db, &request, expected_revision).map_err(|e| e.code.to_owned())?
    };
    let hold = core.updates.begin_agent_operation().map_err(|_| "busy")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _hold = hold;
        let core = window.state::<Core>();
        let recheck = || {
            if provider_stats::no_provider_mode() {
                return Err(github_mcp::GateError::new("offline", "离线模式"));
            }
            let db = core.db().map_err(|_| github_mcp::GateError::new("busy", "工作区不可用"))?;
            github_mcp::recheck_call(&db, &request, &authorized)
        };
        #[cfg(target_os = "macos")]
        {
            recheck().map_err(|e| e.code.to_owned())?;
            let message = format!(
                "使用本机 GitHub CLI 登录，通过官方 GitHub MCP 只读端点读取 {}。\n先核对工具列表，再调用一次 {}。{}不会上传工作区文件。",
                authorized.repository, authorized.tool, authorized.read_scope(),
            );
            let (send, receive) = std::sync::mpsc::sync_channel(1);
            window.run_on_main_thread(move || {
                let _ = send.send(mac_desktop::dialog("允许本次 GitHub 读取？", &message, Some("读取一次")));
            }).map_err(|_| "busy")?;
            if !receive.recv_timeout(std::time::Duration::from_secs(120)).unwrap_or(false) {
                return Err("cancelled".to_string());
            }
        }
        github_mcp::call_live_guarded(&authorized, recheck).map_err(|e| e.code.to_owned())
    })
    .await
    .map_err(|_| "transport_error".to_owned())?
}

#[tauri::command]
fn scheduler(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    planner: State<'_, Mutex<agent_adapter::governance::Planner>>,
    request: agent_adapter::governance::Query,
) -> Ipc<Value> {
    only_main_window(&window)?;
    let host = planner.lock().map_err(|_| "调度器已锁定".to_owned())?;
    host.query(&mut core.db()?.0, request).map_err(|e| e.to_string())
}

#[tauri::command]
fn continuity(
    window: tauri::WebviewWindow,
    core: State<'_, Core>,
    request: continuity::Request,
    events: Channel<Value>,
) -> Ipc<Value> {
    use continuity::Request::{Inspect, List, Lookup};
    only_main_window(&window)?;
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
async fn desktop_environment(window: tauri::WebviewWindow) -> Ipc<Value> {
    only_main_window(&window)?;
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            mac_environment::snapshot(Some(&window.state::<Core>()))
        })
            .await
            .map_err(|_| "本机检查未完成".into())
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || -> Ipc<Value> {
            let roots = windows_runtime::IsolatedRoots::from_env()?;
            Ok(windows_runtime::snapshot(&roots))
        })
        .await
        .map_err(|_| "本机检查未完成".to_owned())?
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    { Ok(Value::Null) }
}

/// Request the native, cancel-first confirmation, without accepting a path,
/// an approval flag or a command from the webview. This never starts an agent.
#[tauri::command]
async fn request_mac_chat(window: tauri::WebviewWindow) -> Ipc<bool> {
    only_main_window(&window)?;
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let core = window.state::<Core>();
            let _guard = core.updates.begin_agent_operation().map_err(|_| "busy")?;
            if !collect_active_tasks(window.app_handle()).is_empty() {
                return Err("busy".into());
            }
            let mut registry = core.registry.try_lock().map_err(|_| "busy")?;
            if core.control.requested().unwrap_or(true) || !registry.active_tasks().is_empty() {
                return Err("busy".into());
            }
            mac_desktop::request_chat(&window, &mut registry)
        })
        .await
        .map_err(|_| "unconfirmed")?
    }
    #[cfg(not(target_os = "macos"))]
    { Err("restricted".into()) }
}

/// Read-only backend proof used by both the update UI and the install gate.
/// Lock contention is treated as busy so a just-started turn cannot be missed
/// in the window between admission and its native turn registration.
fn collect_active_tasks(app: &tauri::AppHandle) -> Vec<String> {
    collect_host_tasks(app, native_preview::Host::active_tasks)
}

fn collect_host_tasks(
    app: &tauri::AppHandle,
    preview_tasks: fn(&native_preview::Host) -> Vec<String>,
) -> Vec<String> {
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
    tasks.extend(preview_tasks(&preview));
    #[cfg(target_os = "macos")]
    if let Some(mac_acp) = app.try_state::<native_preview::mac_personal_acp::MacPersonalAcpHost>() {
        if mac_acp.has_active_or_unconfirmed(&core.data_root.join("mac-personal-acp")) {
            tasks.push("本机 ACP Agent 连接或退出待确认".into());
        }
    }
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

// A Human terminal blocks updates and changes to its own directory.
// It must not disable other projects or ordinary account preferences.
fn collect_update_tasks(app: &tauri::AppHandle) -> Vec<String> {
    let tasks = collect_host_tasks(app, native_preview::Host::update_tasks);
    #[cfg(target_os = "macos")]
    let tasks = {
        let mut tasks = tasks;
        if app.state::<local_resources::mcp_inspect::Host>().active()
            || local_resources::mcp_inspect::blocks_update(&app.state::<Core>().data_root)
        {
            tasks.push("本地 MCP 核对仍在进行，或上次退出未确认".into());
        }
        if let Some(blocker) = human_terminal::update_blocker(&app.state::<Core>()) {
            tasks.push(blocker.into());
        }
        tasks
    };
    tasks
}

fn updater_status_value(app: &tauri::AppHandle) -> Ipc<Value> {
    let mut value = serde_json::to_value(app.state::<Core>().updates.status())
        .map_err(|_| "无法读取更新状态".to_owned())?;
    let object = value
        .as_object_mut()
        .ok_or_else(|| "无法读取更新状态".to_owned())?;
    #[cfg(target_os = "macos")]
    if let Some(build) = option_env!("LIBRAVION_BUILD_NUMBER") {
        object.insert("currentBuild".into(), json!(build));
    }
    #[cfg(target_os = "macos")]
    if app.state::<local_resources::mcp_inspect::Host>().active() {
        object.insert("mcpInspection".into(), json!("active"));
    } else if local_resources::mcp_inspect::blocks_update(&app.state::<Core>().data_root) {
        object.insert("mcpInspection".into(), json!("unsettled"));
    }
    let tasks = collect_update_tasks(app);
    if tasks.iter().any(|s| s == native_preview::PREVIEW_CHECK_PENDING) {
        object.insert("retryPreviewStatus".into(), json!(true));
    }
    object.insert("activeTasks".into(), json!(tasks));
    Ok(value)
}

#[tauri::command]
fn updater_status(app: tauri::AppHandle) -> Ipc<Value> {
    updater_status_value(&app)
}

#[tauri::command]
fn updater_set_channel(app: tauri::AppHandle, channel: String) -> Ipc<Value> {
    #[cfg(target_os = "macos")]
    mac_desktop::installed_only()?;
    let channel = updates::Channel::parse(&channel)?;
    app.state::<Core>().updates.set_channel(channel)?;
    updater_status_value(&app)
}

#[tauri::command]
async fn updater_check(app: tauri::AppHandle, channel: String) -> Ipc<updates::CheckResult> {
    #[cfg(target_os = "macos")]
    mac_desktop::installed_only()?;
    let channel = updates::Channel::parse(&channel)?;
    let service = app.state::<Core>().updates.clone();
    Ok(service.check_update(&app, channel).await)
}

fn blocked_update(active: Vec<String>) -> Value {
    json!({
        "status": "blocked_by_active_tasks",
        "activeTasks": active,
        "message": "安装前状态已变化，更新已暂停。请核对当前状态后重试。"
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
    #[cfg(target_os = "macos")]
    let cached = if updates::personal_build() {
        if info.channel != updates::Channel::Personal { return Err("个人版只接受本地更新。".into()); }
        let source = service.clone();
        let pin = info.clone();
        let file = tauri::async_runtime::spawn_blocking(move || source.local_bytes(&pin))
            .await.map_err(|_| "读取个人更新中断".to_owned())??;
        let _ = events.send(json!({ "phase": "verifying" }));
        update.verify(&file).map_err(|_| "个人包签名或版本不匹配，请重新检查。".to_owned())?;
        Some(file)
    } else { None };
    #[cfg(not(target_os = "macos"))]
    let cached: Option<Vec<u8>> = None;
    let bytes = if let Some(file) = cached { file } else {
        update.download(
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
        .map_err(|_| "下载中断或更新包未通过签名校验。当前应用未更改，请检查网络后重新检查更新。".to_string())?
    };
    updates::verify_downloaded_bytes(&bytes, &info.sha256).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    mac_update_bundle::verify_for_kind(
        &bytes,
        &info.version,
        update.raw_json["platforms"]["darwin-aarch64"]["build"].as_u64(),
        &info.commit,
        &updates::configured_pubkey(),
        kind,
    )?;

    // The hold has blocked new operations since before the download. Probe
    // once more immediately before replacing anything, in case an external
    // runtime started outside the command admission path.
    let active = collect_update_tasks(app);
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
    // Copying the workspace can take time. Keep a newly busy or detached
    // database out of the pending transition, even after snapshot publication.
    let active = collect_update_tasks(app);
    if !active.is_empty() {
        return Ok(blocked_update(active));
    }
    updates::mark_update_pending(service, kind, &from, &info.version, &snapshot)
        .map_err(|e| format!("保存更新恢复状态失败，已取消更新：{e}"))?;
    let _ = events.send(json!({ "phase": "installing", "version": info.version }));
    match update.install(&bytes) {
        Ok(()) => {
            let _ = events.send(json!({ "phase": "restarting", "version": info.version }));
            service.installed_for_restart()?;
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
    expected: updates::ExpectedPackage,
    events: Channel<Value>,
) -> Ipc<Value> {
    #[cfg(target_os = "macos")]
    mac_desktop::installed_only()?;
    let channel = updates::Channel::parse(&channel)?;
    let service = app.state::<Core>().updates.clone();
    let active = collect_update_tasks(&app);
    if !active.is_empty() {
        return Ok(blocked_update(active));
    }
    let hold = service.acquire_update_hold().map_err(|e| e)?;
    let active = collect_update_tasks(&app);
    if !active.is_empty() {
        drop(hold);
        return Ok(blocked_update(active));
    }
    let (update, info) = match service.candidate_for(channel, &version, &expected) {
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
    #[cfg(target_os = "macos")]
    mac_desktop::installed_only()?;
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
    let active = collect_update_tasks(&app);
    if !active.is_empty() {
        return Ok(blocked_update(active));
    }
    let hold = service.acquire_update_hold().map_err(|e| e)?;
    let active = collect_update_tasks(&app);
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
    restore_preview: impl FnOnce(),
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
        restore_preview();
        return false;
    }
    if !auth_host.close() {
        restore_preview();
        return false;
    }
    clear_google();
    true
}

fn close_workspace(window: &impl tauri::Manager<tauri::Wry>) -> bool {
    let dsh = window.state::<dsh_live::Host>();
    let preview = window.state::<native_preview::Host>();
    let core = window.state::<Core>();
    let auth = window.state::<agent_auth::Host>();
    let hold = match core.updates.begin_close(&core.db) {
        Ok(Some(hold)) => hold,
        Ok(None) => return true,
        Err(()) => return false,
    };
    #[cfg(target_os = "macos")]
    let terminal = window.state::<human_terminal::Host>();
    #[cfg(target_os = "macos")]
    let inspections = window.state::<local_resources::mcp_inspect::Host>();
    #[cfg(target_os = "macos")]
    {
        if !inspections.begin_close() { return false; }
        if !terminal.begin_close(&core) {
            inspections.resume();
            return false;
        }
    }
    let closed = coordinate_window_close(
        || dsh.close(),
        || preview.close(),
        || preview.resume_after_refused_close(),
        || match core.registry.try_lock() {
            Ok(mut registry) => registry.close("window").is_ok(),
            Err(_) => false,
        },
        &auth,
        || google_identity::clear_on_close(window),
    );
    #[cfg(target_os = "macos")]
    if !closed {
        terminal.resume();
        inspections.resume();
    }
    if closed {
        hold.commit();
    }
    closed
}

#[cfg(all(target_os = "macos", test))]
mod mac_chat;

#[cfg(all(not(debug_assertions), not(test), any(b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe)))]
compile_error!("Fixture and probe builds are not release targets");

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
    #[cfg(target_os = "macos")]
    match mac_desktop::prepare() {
        Ok(true) => {}
        Ok(false) => return,
        Err(err) => {
            mac_desktop::startup_error(&err.to_string());
            std::process::exit(1);
        }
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
        .invoke_handler(guarded_handler(tauri::generate_handler![
            #[cfg(target_os = "macos")]
            studio::launch_console,
            #[cfg(target_os = "macos")]
            studio::console_control,
            #[cfg(target_os = "macos")]
            studio::browser_control,
            #[cfg(target_os = "macos")]
            studio::document_request,
            #[cfg(target_os = "macos")]
            studio::cloud_request,
            #[cfg(target_os = "macos")]
            mac_settings::open_preferences,
            #[cfg(target_os = "macos")]
            mac_settings::preferences_action,
            #[cfg(target_os = "macos")]
            mac_settings::sync_preferences_theme,
            #[cfg(target_os = "macos")]
            mac_settings::drag_workbench,
            #[cfg(target_os = "macos")]
            mac_environment::status::check_client,
            #[cfg(target_os = "macos")]
            mac_environment::onboarding::agent_onboarding_status,
            #[cfg(target_os = "macos")]
            native_preview::mac_personal_acp::mac_agent_runtime_status,
            #[cfg(target_os = "macos")]
            native_preview::mac_personal_acp::enable_mac_agent_runtime,
            #[cfg(target_os = "macos")]
            native_preview::mac_personal_acp::disable_mac_agent_runtime,
            // The main native_preview Host is the sole production ACP dispatch.
            #[cfg(target_os = "macos")]
            local_resources::mcp_inspect::inspect_local_mcp,
            #[cfg(target_os = "macos")]
            local_resources::mcp_inspect::reconcile_local_mcp,
            #[cfg(target_os = "macos")]
            mac_environment::choose_local_cli,
            #[cfg(target_os = "macos")]
            mac_environment::reveal_codex_installer,
            #[cfg(target_os = "macos")]
            local_resources::local_resources_snapshot,
            #[cfg(target_os = "macos")]
            local_resources::local_resource_request,
            #[cfg(target_os = "macos")]
            local_resources::reveal_local_resource,
            #[cfg(target_os = "macos")]
            human_terminal::human_terminal_request,
            project_context::project_context_request,
            project_git::project_git_request,
            workflow::workflow_request,
            workflow::interlock::workflow_safety,
            workspace,
            pick_folder_path,
            bind_project_folder_path,
            pick_project_folder,
            read_project_folder,
            unbind_project_folder,
            read_project_github_mcp,
            set_project_github_repository,
            set_project_github_mcp_enabled,
            github_mcp_call,
            provider_driver::provider_request,
            provider_driver::provider_stream,
            continuity,
            scheduler,
            harness_capabilities,
            engineering::engineering,
            desktop_environment,
            request_mac_chat,
            #[cfg(target_os = "macos")]
            google_identity::desktop_client::google_client_preferences,
            google_identity::google_identity_status,
            google_identity::google_identity_start,
            google_identity::google_identity_clear,
            updater_status,
            updater_set_channel,
            updater_check,
            updater_install,
            updater_rollback,
            tier1a_ipc::tier1a_host_status,
            tier1a_ipc::tier1a_record_disclosure,
            tier1a_ipc::tier1a_recover_reboot
        ]))
        .setup(|app| {
            #[cfg(target_os = "macos")]
            mac_desktop::install_menu(app)?;
            let exe = std::env::current_exe()?;
            let home = exe
                .parent()
                .ok_or(std::io::Error::other("missing executable directory"))?;
            let data = app_data::resolve_from_env(home).map_err(std::io::Error::other)?;
            let base = data.workspace_dir.clone();
            std::fs::create_dir_all(&base)
                .map_err(|e| std::io::Error::other(format!("workspace directory: {e}")))?;
            let updates =
                updates::Service::load(&data, updates::running_version()).map_err(std::io::Error::other)?;
            let db_path = base.join("workspace.sqlite3");
            let (store, _) = updates::open_workspace_with_recovery(&updates, &db_path)
                .map_err(std::io::Error::other)?;
            let _ = updates.cleanup_stale_staging(
                std::time::Duration::from_secs(24 * 3600),
                std::time::SystemTime::now(),
            );
            #[cfg(target_os = "macos")]
            mac_desktop::restore_selection(&store.0).map_err(std::io::Error::other)?;
            let registry = std::sync::Arc::new(Mutex::new(Registry::discover()));
            let watcher = std::sync::Arc::downgrade(&registry);
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_millis(500));
                let Some(r) = watcher.upgrade() else { break };
                if let Ok(mut r) = r.try_lock() {
                    let _ = r.maintain(std::time::Instant::now());
                };
            });
            app.manage(Mutex::new(agent_adapter::governance::Planner::default()));
            app.manage(engineering::Workbench::default());
            #[cfg(target_os = "macos")]
            app.manage(studio::Consoles::default());
            #[cfg(target_os = "macos")]
            app.manage(human_terminal::Host::default());
            #[cfg(target_os = "macos")]
            app.manage(local_resources::mcp_inspect::Host::default());
            #[cfg(target_os = "macos")]
            app.manage(native_preview::mac_personal_acp::MacPersonalAcpHost::new());
            #[cfg(target_os = "macos")]
            let profile = app.state::<google_identity::Host>().restore_desktop_client(
                &store.0, base.join("google-identity.keychain"),
            );
            app.manage(Core {
                control: Default::default(),
                db: Mutex::new(store),
                registry,
                cwd: base.join("runtime"),
                data_root: data.data_root.clone(),
                updates: updates.clone(),
            });
            #[cfg(windows)]
            app.manage(dsh_live::Host::new(base.join("dsh-live")));
            #[cfg(not(windows))]
            app.manage(updates.live.clone());
            app.manage(native_preview::Host::new(base.join("native-preview")).with_auth_host(auth_for_preview));
            app.manage(tier1a_ipc::Tier1aSurfaceState::from_data_root(&data.data_root));
            #[cfg(not(target_os = "macos"))]
            let profile = base.join("google-identity.dpapi");
            app.state::<google_identity::Host>().attach_store(profile);
            let data_dir = data.webview_data_dir.clone();
            let window_builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()));
            #[cfg(target_os = "macos")]
            let window_builder = window_builder
                // On macOS a custom filesystem path does not isolate WebKit's
                // default data store. A scratch run must not touch personal UI state.
                .incognito(mac_desktop::temporary_webview())
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(14.0, 16.0))
                .initialization_script("Object.defineProperty(window,'__LIBRAVION_MAC__',{value:true})");
            #[cfg(target_os = "macos")]
            let window_builder = if mac_desktop::image_preview() {
                window_builder.initialization_script(
                    "Object.defineProperty(window,'__LIBRAVION_IMAGE_PREVIEW__',{value:true})",
                )
            } else {
                window_builder
            };
            window_builder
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
                if window.label() != "main" {
                    return;
                }
                if !close_workspace(window) {
                    api.prevent_close();
                    #[cfg(target_os = "macos")]
                    mac_desktop::close_refused();
                } else {
                    #[cfg(target_os = "macos")]
                    for (key, browser) in window.webview_windows() {
                        if key.starts_with("reading-") { let _ = browser.destroy(); }
                    }
                    #[cfg(target_os = "macos")]
                    if let Some(prefs) = window.get_webview_window(mac_settings::LABEL) {
                        let _ = prefs.destroy();
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Libravion desktop host failed to start")
        .run(|_app, _event| {
            // Dock / system termination may bypass the window's CloseRequested.
            // Once the OS is terminating this is a best-effort cleanup only.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::ExitRequested { api, .. } = &_event {
                if let Some(window) = _app.get_webview_window("main") {
                    if !close_workspace(&window) {
                        api.prevent_exit();
                        if window.is_visible().unwrap_or(false) {
                            mac_desktop::close_refused();
                        }
                    }
                } else if let Some(host) = _app.try_state::<local_resources::mcp_inspect::Host>() {
                    if !host.begin_close() { api.prevent_exit(); }
                }
            }
            #[cfg(target_os = "macos")]
            if matches!(_event, tauri::RunEvent::Exit) {
                if let Some(host) = _app.try_state::<local_resources::mcp_inspect::Host>() {
                    let _ = host.begin_close();
                }
                if let Some(terminal) = _app.try_state::<human_terminal::Host>() {
                    terminal.shutdown();
                }
                if let Some(mac_acp) = _app.try_state::<native_preview::mac_personal_acp::MacPersonalAcpHost>() {
                    let root = _app.state::<Core>().data_root.join("mac-personal-acp");
                    mac_acp.shutdown_all(&root);
                }
                if let Some(window) = _app.get_webview_window("main") {
                    let _ = close_workspace(&window);
                }
                mac_desktop::finish_preview();
            }
        });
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

    fn isolated_core() -> Core {
        Core {
            db: Mutex::new(Store::open(std::path::Path::new(":memory:")).unwrap()),
            updates: updates::test_service(),
            control: Default::default(),
            registry: std::sync::Arc::new(Mutex::new(Registry {
                codex: None,
                connection: None,
                catalog_epoch: 1,
                #[cfg(target_os = "macos")]
                mac_pin: None,
                #[cfg(target_os = "macos")]
                mac_generation: 0,
            })),
            cwd: Default::default(),
            data_root: Default::default(),
        }
    }

    #[test]
    fn update_hold_excludes_ordinary_workspace_edits() {
        let core = isolated_core();
        let hold = core.updates.acquire_update_hold().unwrap();
        let edit = || core.db()?.edit(Edit::Project { name: "paper".into() }).map_err(|e| e.to_string());
        assert!(edit().is_err());
        drop(hold);
        assert!(edit().is_ok());
        assert_eq!(core.db().unwrap().snapshot().unwrap()["projects"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn shutdown_is_atomic_with_admission_and_reversible_on_refusal() {
        let core = isolated_core();
        let close = || core.updates.begin_close(&core.db);
        let task = core.updates.begin_agent_operation().unwrap();
        assert!(close().is_err());
        drop(task);
        let update = core.updates.acquire_update_hold().unwrap();
        assert!(close().is_err());
        assert!(core.updates.installed_for_restart().is_err());
        drop(update);
        // A late edit cannot overlap the last write or latch the UI shut.
        let edit = core.db().unwrap();
        assert!(close().is_err());
        edit.0.execute_batch("BEGIN IMMEDIATE").unwrap();
        drop(edit);
        assert!(close().is_err());
        core.db().unwrap().0.execute_batch("ROLLBACK").unwrap();

        let first = close().unwrap().unwrap();
        assert!(core.db().is_err());
        assert!(core.updates.begin_agent_operation().is_err());
        assert!(core.updates.acquire_update_hold().is_err());
        assert!(close().is_err());
        drop(first);
        assert!(core.db().is_ok());
        assert!(core.updates.begin_agent_operation().is_ok());
        close().unwrap().unwrap().commit();
        assert!(close().unwrap().is_none());
        assert!(core.db().is_err());
        assert!(core.updates.begin_agent_operation().is_err());
    }

    #[test]
    fn refused_window_close_restores_preview_admission_without_restarting() {
        let auth = agent_auth::Host::new(false, false);
        let root = app_data::fixture_dir("preview-retry");
        let preview = native_preview::Host::new(root.clone());
        let closed = || preview.handle_ipc(native_preview::Request::Status {}, |_| {}).unwrap()["closed"].clone();
        assert!(!coordinate_window_close(|| true, || preview.close(), || preview.resume_after_refused_close(), || false, &auth, || panic!()));
        assert_eq!(closed(), false);
        assert!(!auth.is_closed());
        assert!(coordinate_window_close(|| true, || preview.close(), || preview.resume_after_refused_close(), || true, &auth, || {}));
        assert_eq!(closed(), true);
        assert!(auth.is_closed());
        drop(preview);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn window_close_refused_by_other_runtime_leaves_agent_auth_host_usable_and_retryable() {
        let auth = agent_auth::Host::new(false, false);
        let mut google_cleared = false;

        // DSH refuses close -> auth host stays open and usable.
        assert!(!coordinate_window_close(|| false, || true, || {}, || true, &auth, || google_cleared = true));
        assert!(!auth.is_closed());
        assert!(!google_cleared);
        assert!(auth.handle(agent_auth::Request::Status {}).is_ok());

        // Preview refuses close -> auth host stays open and usable.
        assert!(!coordinate_window_close(|| true, || false, || {}, || true, &auth, || google_cleared = true));
        assert!(!auth.is_closed());
        assert!(!google_cleared);

        // Registry refuses close -> auth host stays open and usable.
        assert!(!coordinate_window_close(|| true, || true, || {}, || false, &auth, || google_cleared = true));
        assert!(!auth.is_closed());
        assert!(!google_cleared);
        assert!(auth.handle(agent_auth::Request::Status {}).is_ok());

        // Retry succeeds once every runtime confirms shutdown.
        assert!(coordinate_window_close(|| true, || true, || {}, || true, &auth, || google_cleared = true));
        assert!(auth.is_closed());
        assert!(google_cleared);
    }
}

#[cfg(test)]
#[test]
fn secondary_window_cannot_invoke_host_operations() {
    for cmd in ["workspace", "workflow_request", "workflow_safety", "human_terminal_request", "provider_request", "provider_stream", "request_mac_chat", "updater_check", "google_identity_status", "google_client_preferences", "project_context_request", "local_resources_snapshot", "reveal_local_resource", "choose_local_cli", "check_client", "reveal_codex_installer", "open_preferences", "sync_preferences_theme", "drag_workbench"] {
        assert!(!command_allowed("settings", cmd));
        assert!(!command_allowed("other", cmd));
        assert!(command_allowed("main", cmd));
    }
    assert!(!command_allowed("main", "preferences_action"));
    assert!(!command_allowed("other", "preferences_action"));
    assert_eq!(command_allowed("settings", "preferences_action"), cfg!(target_os = "macos"));
}
