#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};

mod native;
mod store;

use native::Registry;
use serde_json::{json, Value};
use std::sync::Mutex;
use store::{Edit, Store};
use tauri::{ipc::Channel, Manager, State};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
type Ipc<T> = std::result::Result<T, String>;
struct Core {
    db: Mutex<Store>,
    registry: Mutex<Registry>,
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
async fn connect(app: tauri::AppHandle) -> Ipc<native::Catalog> {
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<Core>();
        let mut r = core.registry.try_lock().map_err(|_| "Codex 正忙")?;
        r.connect(&core.cwd).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "连接中断")?
}

#[tauri::command]
async fn send_text(
    app: tauri::AppHandle,
    session: i64,
    catalog_epoch: u64,
    model: String,
    effort: Option<String>,
    prompt: String,
    stream: Channel<String>,
) -> Ipc<()> {
    tauri::async_runtime::spawn_blocking(move || {
        if prompt.trim().is_empty() {
            return Err("消息内容为空，未发送".to_owned());
        }
        let core = app.state::<Core>();
        let mut r = core.registry.try_lock().map_err(|_| "Codex 正忙")?;
        let mut server = r.take_connection(catalog_epoch).map_err(|e| e.to_string())?;
        let existing = core.db()?.thread(session).map_err(|e| e.to_string())?;
        let prepared = server
            .prepare(existing.as_deref(), &model, effort.as_deref())
            .map_err(|e| e.to_string())?;
        let id = core
            .db()?
            .begin(
                session,
                &prepared.thread_id,
                &model,
                prepared.requested_effort.as_deref(),
                prepared.effective_effort.as_deref(),
                &prompt,
            )
            .map_err(|e| e.to_string())?;
        match server.turn(
            &prepared.thread_id,
            prepared.requested_effort.as_deref(),
            prompt.trim(),
            |delta| {
                let _ = stream.send(delta.to_owned());
            },
        ) {
            Ok((turn, reply)) => {
                core.db()?
                    .finish(id, Some((&turn, &reply)))
                    .map_err(|e| e.to_string())?;
                Ok(())
            }
            Err(e) => {
                core.db()?.finish(id, None).map_err(|e| e.to_string())?;
                Err(e.to_string())
            }
        }
    })
    .await
    .map_err(|_| "发送状态未知，请核对会话")?
}

// This single-page application has no remote views or deep links.
fn is_entry(url: &Url) -> bool {
    matches!(
        url.as_str(),
        "https://tauri.localhost/" | "https://tauri.localhost/index.html"
    )
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            workspace, adapter, connect, send_text
        ])
        .setup(|app| {
            let exe = std::env::current_exe()?;
            let home = exe
                .parent()
                .ok_or(std::io::Error::other("missing executable directory"))?;
            let base = home.join("workspace-v1");
            std::fs::create_dir_all(&base)
                .map_err(|e| std::io::Error::other(format!("workspace directory: {e}")))?;
            app.manage(Core {
                db: Mutex::new(
                    Store::open(&base.join("workspace.sqlite3")).map_err(std::io::Error::other)?,
                ),
                registry: Mutex::new(Registry::discover()),
                cwd: base.join("runtime"),
            });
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
