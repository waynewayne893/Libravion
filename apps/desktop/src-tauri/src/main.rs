#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};

pub mod agent_adapter;
mod b1_controller;
mod b1_controller_support;
pub mod continuity;
pub mod dsh_native;
mod dsh_live;
mod events;
mod harness;
mod native;
#[cfg(windows)]
mod process_host;
mod runtime;
mod stop;
mod store;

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
}
impl Core {
    fn db(&self) -> Ipc<std::sync::MutexGuard<'_, Store>> {
        self.db.lock().map_err(|_| "工作区已锁定".to_owned())
    }
}
#[tauri::command]
fn workspace(core: State<'_, Core>, edit: Option<Edit>) -> Ipc<Value> {
    let mut db = core.db()?;
    match edit {
        Some(action) => db.edit(action),
        None => db.snapshot(),
    }
    .map_err(|e| e.to_string())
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
        "executable": r.codex,
        "warning": status.warning,
        "blocked": status.blocked
    }))
}

#[tauri::command]
async fn connect(app: tauri::AppHandle, events: Channel<Value>) -> Ipc<native::Catalog> {
    tauri::async_runtime::spawn_blocking(move || {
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
) -> Ipc<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<Core>();
        core.guard()?;
        core.execute(runtime::Request {
            session,
            runtime_id,
            catalog_epoch,
            request_id,
            model,
            effort,
            prompt,
        })
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "发送状态未知，请核对会话")?
}

impl Core {
    fn guard(&self) -> Ipc<()> {
        harness::admit_live(harness::Profile::ChatOnly).map_err(|e| e.to_string())?;
        let access = native::access_status();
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
    tauri::async_runtime::spawn_blocking(move || {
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
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<dsh_live::Host>().handle(request, |event| { let _ = events.send(event); })
    }).await.map_err(|_| "DSH 宿主中断，请检查持久化记录")?
}

#[tauri::command]
fn dsh_native_status() -> Ipc<Value> {
    Ok(dsh_native::status_value())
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

// This single-page application has no remote views or deep links.
fn is_entry(url: &Url) -> bool {
    matches!(
        url.as_str(),
        "https://tauri.localhost/" | "https://tauri.localhost/index.html"
    )
}

fn main() {
    // The B-1 measurement controller and the shared gate check are explicit
    // entry points of this binary. They never open the desktop window.
    let args: Vec<String> = std::env::args().collect();
    if let Some(index) = args.iter().position(|a| a == "--b1-controller") {
        let config_path = args.get(index + 1).cloned().unwrap_or_default();
        let raw = std::fs::read_to_string(&config_path).unwrap_or_default();
        let value: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
        let outcome = crate::b1_controller::ControllerConfig::from_value(&value)
            .and_then(|config| crate::b1_controller::run(&config));
        match outcome {
            Ok(report) => println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default()),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
        return;
    }
    if let Some(index) = args.iter().position(|a| a == "--b1-gate-check") {
        let report_path = args.get(index + 1).cloned().unwrap_or_default();
        let workspace = args.get(index + 2).cloned().unwrap_or_default();
        let sessions = args.get(index + 3).cloned().unwrap_or_default();
        let raw = std::fs::read_to_string(&report_path).unwrap_or_default();
        let value: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({}));
        let errors = crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(
            &value, &workspace, &sessions,
        )
        .err()
        .unwrap_or_default();
        let ok = errors.is_empty();
        let verdict = json!({"gate_pass": ok, "errors": errors});
        let _ = std::fs::write(
            report_path.replace(".json", ".gate.json"),
            serde_json::to_vec_pretty(&verdict).unwrap_or_default(),
        );
        std::process::exit(if ok { 0 } else { 1 });
    }
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            workspace,
            adapter,
            connect,
            send_text,
            disconnect,
            reconcile,
            continuity,
            scheduler,
            harness_capabilities,
            cancel_turn,
            dsh_live_request,
            dsh_native_status,
            dsh_native_snapshot,
            dsh_native_fixture_seed,
            dsh_native_fixture_send,
            dsh_native_fixture_set_config
        ])
        .setup(|app| {
            let exe = std::env::current_exe()?;
            let home = exe
                .parent()
                .ok_or(std::io::Error::other("missing executable directory"))?;
            let base = home.join("workspace-v1");
            std::fs::create_dir_all(&base)
                .map_err(|e| std::io::Error::other(format!("workspace directory: {e}")))?;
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
            app.manage(Core {
                control: Default::default(),
                db: Mutex::new(
                    Store::open(&base.join("workspace.sqlite3")).map_err(std::io::Error::other)?,
                ),
                registry,
                cwd: base.join("runtime"),
            });
            // DSH fixture corruption is local to the DSH panel. It must not abort
            // setup before the main window (or the Codex workspace) is created.
            let dsh_host = dsh_native::DshNativeHost::open_for_app(base.join("dsh-native-chat.json"));
            app.manage(Mutex::new(dsh_host));
            app.manage(dsh_live::Host::new(base.join("dsh-live")));
            let data_dir = home.join("webview2-data");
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
                if !window.state::<dsh_live::Host>().close() {
                    api.prevent_close();
                    return;
                }
                let core = window.state::<Core>();
                match core.registry.try_lock() {
                    Ok(mut registry) => {
                        if registry.close("window").is_err() {
                            api.prevent_close()
                        }
                    }
                    Err(_) => api.prevent_close(),
                };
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
        for path in ["/", "/index.html"] {
            assert!(is_entry(
                &Url::parse(&format!("https://tauri.localhost{path}")).unwrap()
            ));
        }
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
        ] {
            assert!(!is_entry(&Url::parse(url).unwrap()), "{url}");
        }
    }
}
