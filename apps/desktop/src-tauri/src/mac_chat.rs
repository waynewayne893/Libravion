//! macOS registers no workspace, auth, provider, engineering or updater handlers.
use crate::{NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};
use serde_json::Value;

fn entry(url: &Url) -> bool {
    matches!(
        url.as_str(),
        "tauri://localhost/" | "tauri://localhost/index.html"
    )
}

use crate::native::chat::product::{Action, Host};
use std::sync::Arc;

fn dispatch(host: &Host, window: &str, command: &str, body: Value) -> crate::Result<Value> {
    if window != "main" || command != "mac_chat" {
        return Err("当前 macOS 聊天模式不允许此操作".into());
    }
    host.handle(serde_json::from_value::<Action>(body)?)
}

pub fn run() {
    let host = Arc::new(Host::create().expect("chat ledger unavailable"));
    let commands = host.clone();
    let app = tauri::Builder::default()
        .invoke_handler(move |invoke| {
            let host = commands.clone();
            let label = invoke.message.webview().label().to_owned();
            let cmd = invoke.message.command().to_owned();
            let payload = match invoke.message.payload() {
                tauri::ipc::InvokeBody::Json(value) => value.clone(),
                _ => Value::Null,
            };
            #[cfg(b1_ui_fixture)]
            if cmd == "test_step" && label == "main" {
                let view = invoke.message.webview();
                let name = payload["label"].as_str().unwrap_or_default();
                eprintln!("DESKTOP {}", payload);
                if name == "close" {
                    let _ = view.window().close();
                } else if name.chars().all(|c| c.is_ascii_lowercase() || c == '-')
                    && name.len() < 40
                {
                    let filename =
                        std::path::PathBuf::from(std::env::var_os("LIBRAVION_B1_SANDBOX").unwrap())
                            .join(format!("{name}.png"));
                    let path = std::ffi::CString::new(filename.to_str().unwrap()).unwrap();
                    let _ = view.with_webview(move |web| {
                        extern "C" {
                            fn chat_snapshot(raw: *mut std::ffi::c_void, name: *const i8);
                        }
                        // WKWebView performs an asynchronous snapshot on its own UI thread.
                        unsafe { chat_snapshot(web.inner(), path.as_ptr()) }
                    });
                }
                invoke.resolver.resolve(());
                return true;
            }
            tauri::async_runtime::spawn_blocking(move || {
                match dispatch(&host, &label, &cmd, payload) {
                    Ok(value) => invoke.resolver.resolve(value),
                    Err(_) => invoke
                        .resolver
                        .reject("操作未获准或运行时不可用，请检查准入与会话状态"),
                }
            });
            true
        })
        .setup(|app| {
            let builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("Libravion · Codex")
                    .inner_size(1040.0, 700.0)
                    .min_inner_size(820.0, 560.0)
                    .devtools(false)
                    .disable_drag_drop_handler()
                    .on_navigation(entry)
                    .on_new_window(|_, _| NewWindowResponse::Deny)
                    .on_download(|_, _| false);
            #[cfg(b1_ui_fixture)]
            let builder = builder.initialization_script(include_str!("../tests/chat-desktop.js"));
            builder.build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Libravion chat host failed to start");
    app.run(move |_, event| {
        if matches!(
            event,
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
        ) {
            host.shutdown()
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ipc_default_deny_even_from_main() {
        let host = Host::default();
        for command in [
            "connect",
            "send_text",
            "workspace",
            "agent_account_request",
            "agent_auth_request",
            "native_preview_request",
            "dsh_live_request",
            "dsh_native_fixture_send",
            "provider_request",
            "provider_stream",
            "antigravity",
            "minimax",
            "cursor",
            "grok",
            "engineering",
            "pty",
            "scheduler",
            "github_mcp_call",
            "updater_check",
            "updater_install",
            "updater_rollback",
            "plugin:updater|install",
            "clear_unknown",
            "new_session",
            "unknown",
        ] {
            assert!(
                dispatch(&host, "main", command, Value::Null).is_err(),
                "{command}"
            );
        }
        assert!(dispatch(
            &host,
            "other",
            "mac_chat",
            serde_json::json!({"op":"status"})
        )
        .is_err());
        for op in [
            "connect",
            "send",
            "approve",
            "new",
            "pty",
            "updater",
            "engineering",
            "clearUnknown",
        ] {
            assert!(dispatch(&host, "main", "mac_chat", serde_json::json!({"op":op})).is_err());
        }
        assert!(dispatch(
            &host,
            "main",
            "mac_chat",
            serde_json::json!({"op":"connect","path":"/bin/sh"})
        )
        .is_err());
        let status = dispatch(
            &host,
            "main",
            "mac_chat",
            serde_json::json!({"op":"status"}),
        )
        .unwrap();
        assert_eq!(status["connected"], false);
        assert_eq!(status["providerAllowed"], false);
        assert!(entry(&Url::parse("tauri://localhost/index.html").unwrap()));
        assert!(!entry(
            &Url::parse("tauri://localhost.evil/index.html").unwrap()
        ));
    }
}
