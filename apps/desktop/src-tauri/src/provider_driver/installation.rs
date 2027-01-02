//! External help pages only. Never accept a URL, executable, command or
//! installer from the WebView. Downloads and system changes remain with the
//! official installer and the user, outside the desktop host.
use super::{AppHandle, Core, Manager, Provider, Reply};
use serde_json::json;

pub(super) struct Guide(&'static str);

pub(super) fn guide(id: Provider) -> Option<Guide> {
    Some(Guide(match id {
        Provider::Codex => "https://developers.openai.com/codex/cli",
        Provider::Antigravity => "https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli",
        Provider::DeepSeekHarness => "https://www.deepseek.com/harness/",
        Provider::MiniMaxCode => "https://code.minimax.io/docs/cli/quick-start",
        Provider::GrokBuild => "https://cursor.com/cli",
        Provider::LegacyCursor | Provider::LegacyCursorAgent => return None,
    }))
}

pub(super) async fn open(app: AppHandle, guide: Guide) -> Reply {
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<Core>();
        let _hold = core.updates.begin_agent_operation().map_err(|_| json!("busy"))?;
        if crate::provider_stats::no_provider_mode() || core.control.requested().unwrap_or(true) {
            return Err(json!("restricted"));
        }
        if !crate::collect_active_tasks(&app).is_empty() {
            return Err(json!("busy"));
        }
        opened(guide).then(|| json!(true)).ok_or_else(|| json!("browser"))
    }).await.map_err(|_| json!("browser"))?
}

#[cfg(target_os = "macos")]
fn opened(guide: Guide) -> bool {
    use std::process::{Command, Stdio};
    Command::new("/usr/bin/open")
        .env_clear()
        .args(["--", guide.0])
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
        .status().is_ok_and(|s| s.success())
}

#[cfg(windows)]
fn opened(guide: Guide) -> bool {
    use windows::{core::{w, PCWSTR}, Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}};
    let wide: Vec<u16> = guide.0.encode_utf16().chain(Some(0)).collect();
    let result = unsafe {
        ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL)
    };
    result.0 as isize > 32
}

#[cfg(not(any(windows, target_os = "macos")))]
fn opened(_: Guide) -> bool { false }

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider_driver::{Request, Route};

    #[test]
    fn fixed_official_pages_only_for_canonical_ids_and_never_a_stream() {
        for (product, domain) in [
            ("codex", "developers.openai.com"), ("antigravity", "antigravity.google"),
            ("deepseek-harness", "www.deepseek.com"), ("minimax-code", "code.minimax.io"),
            ("grok-build", "cursor.com"),
        ] {
            let request = json!({"provider":product, "action":{"op":"openInstallGuide"}});
            let route = serde_json::from_value::<Request>(request.clone()).unwrap().route().unwrap();
            assert!(route.stream_owner().is_none());
            let Route::InstallGuide(url) = route else { panic!() };
            let parsed = url::Url::parse(url.0).unwrap();
            assert_eq!(parsed.scheme(), "https");
            assert_eq!(parsed.host_str(), Some(domain));
            assert!(parsed.username().is_empty() && parsed.fragment().is_none());
            for key in ["url", "program", "script", "path", "args"] {
                let mut injected = request.clone();
                injected["action"][key] = json!("anything");
                assert!(serde_json::from_value::<Request>(injected).is_err());
            }
        }
        for id in ["cursor", "cursor-agent", "other"] {
            let input = json!({"provider":id,"action":{"op":"openInstallGuide"}});
            assert!(serde_json::from_value::<Request>(input).ok().and_then(|r| r.route().ok()).is_none());
        }
    }
}
