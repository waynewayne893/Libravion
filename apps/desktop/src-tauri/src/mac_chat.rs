//! macOS registers no workspace, auth, provider, engineering or updater handlers.
use crate::{NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};
use serde_json::Value;

fn entry(url: &Url) -> bool {
    matches!(
        url.as_str(),
        "tauri://localhost/" | "tauri://localhost/index.html"
    )
}

fn dispatch(window: &str, command: &str) -> Result<Value, &'static str> {
    match (window, command) {
        ("main", "mac_chat_status") => Ok(crate::native::chat::status()),
        _ => Err("当前 macOS 聊天模式不允许此操作"),
    }
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(|invoke| {
            let label = invoke.message.webview().label().to_owned();
            match dispatch(&label, invoke.message.command()) {
                Ok(value) => invoke.resolver.resolve(value),
                Err(reason) => invoke.resolver.reject(reason),
            }
            true
        })
        .setup(|app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Libravion · Codex")
                .inner_size(900.0, 640.0)
                .devtools(false)
                .disable_drag_drop_handler()
                .on_navigation(entry)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, _| false)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Libravion chat host failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ipc_default_deny_even_from_main() {
        for command in [
            "connect",
            "send_text",
            "workspace",
            "agent_account_request",
            "agent_auth_request",
            "native_preview_request",
            "dsh_live_request",
            "dsh_native_fixture_send",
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
            assert!(dispatch("main", command).is_err(), "{command}");
        }
        assert!(dispatch("other", "mac_chat_status").is_err());
        let status = dispatch("main", "mac_chat_status").unwrap();
        assert_eq!(status["connected"], false);
        assert_eq!(status["providerAllowed"], false);
        assert!(entry(&Url::parse("tauri://localhost/index.html").unwrap()));
        assert!(!entry(
            &Url::parse("tauri://localhost.evil/index.html").unwrap()
        ));
    }
}
