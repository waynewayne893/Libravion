//! A second, local-only view. No workspace, credentials or provider host in this
//! webview. Even a forged IPC invocation is rejected before command dispatch.
use crate::{is_entry, Ipc};
use tauri::{webview::NewWindowResponse, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub(crate) const LABEL: &str = "settings";

pub(crate) fn open(app: &AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window(LABEL) {
        w.unminimize()?;
        w.show()?;
        return w.set_focus();
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Libravion 设置")
        .incognito(crate::mac_desktop::temporary_webview())
        .inner_size(704., 536.)
        .min_inner_size(516., 438.)
        .center()
        .maximizable(false)
        .devtools(false)
        .disable_drag_drop_handler()
        .use_https_scheme(true)
        .initialization_script(
            "Object.defineProperty(window,'__LIBRAVION_SETTINGS__',{value:true})",
        )
        .on_navigation(is_entry)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build()?;
    Ok(())
}

// Act only on fixed, non-privileged view transitions. Do not pass renderer
// strings to eval, and never synthesize account, approval or provider actions.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Destination {
    Agents,
    Quota,
    Resources,
    Diagnostics,
    Updates,
    Identity,
    Close,
    ReadTheme,
    SendWithEnter,
    SendWithCommand,
    StartupStatus,
    DisableStartup,
    ThemeLight,
    ThemeDark,
    ThemeSystem,
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Theme {
    Light,
    Dark,
    System,
}

impl Theme {
    fn notification(self) -> &'static str {
        match self {
            Self::Light => {
                "window.dispatchEvent(new CustomEvent('libravion:theme',{detail:'light'}))"
            }
            Self::Dark => {
                "window.dispatchEvent(new CustomEvent('libravion:theme',{detail:'dark'}))"
            }
            Self::System => {
                "window.dispatchEvent(new CustomEvent('libravion:theme',{detail:'system'}))"
            }
        }
    }
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum SendKey {
    Enter,
    Modifier,
}

impl SendKey {
    fn notification(self) -> &'static str {
        match self {
            Self::Enter => {
                "window.dispatchEvent(new CustomEvent('libravion:send-key',{detail:'enter'}))"
            }
            Self::Modifier => {
                "window.dispatchEvent(new CustomEvent('libravion:send-key',{detail:'modifier'}))"
            }
        }
    }
}

// A WebKit store can isolate windows. Only the chosen modes travel between
// them. A missing or closed preferences window needs no notification.
#[tauri::command]
pub(crate) fn sync_preferences_theme(
    window: tauri::WebviewWindow,
    theme: Theme,
    send_key: Option<SendKey>,
) -> Ipc<()> {
    crate::only_main_window(&window)?;
    if let Some(settings) = window.get_webview_window(LABEL) {
        settings
            .eval(theme.notification())
            .map_err(|_| "设置窗口不可用")?;
        if let Some(key) = send_key {
            settings
                .eval(key.notification())
                .map_err(|_| "设置窗口不可用")?;
        }
    }
    Ok(())
}

pub(crate) fn navigate(app: &AppHandle, to: Destination) -> Ipc<()> {
    let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
    let script = match to {
        Destination::Agents => "window.dispatchEvent(new Event('libravion:open-agent-settings'))",
        Destination::Quota => "window.dispatchEvent(new Event('libravion:open-quota'))",
        Destination::Resources => "window.dispatchEvent(new Event('libravion:open-resources'))",
        Destination::Diagnostics => "window.dispatchEvent(new Event('libravion:open-diagnostics'))",
        Destination::Updates => "window.dispatchEvent(new Event('libravion:open-updates'))",
        Destination::Identity => "window.dispatchEvent(new Event('libravion:open-identity'))",
        Destination::Close => "",
        Destination::SendWithCommand => SendKey::Modifier.notification(),
        Destination::SendWithEnter => SendKey::Enter.notification(),
        Destination::StartupStatus | Destination::DisableStartup => {
            return Err("仅用于设置窗口".into())
        }
        Destination::ReadTheme => "window.dispatchEvent(new Event('libravion:read-theme'))",
        Destination::ThemeLight => Theme::Light.notification(),
        Destination::ThemeDark => Theme::Dark.notification(),
        Destination::ThemeSystem => Theme::System.notification(),
    };
    if !script.is_empty() {
        main.eval(script).map_err(|_| "无法切换，请重试")?;
    }
    if !matches!(
        to,
        Destination::ReadTheme
            | Destination::SendWithEnter
            | Destination::SendWithCommand
            | Destination::ThemeLight
            | Destination::ThemeDark
            | Destination::ThemeSystem
    ) {
        main.unminimize().map_err(|_| "无法还原主窗口")?;
        if let Some(w) = app.get_webview_window(LABEL) {
            w.hide().map_err(|_| "无法收起设置窗口")?;
        }
        main.set_focus().map_err(|_| "无法切到主窗口")?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn preferences_action(
    window: tauri::WebviewWindow,
    destination: Destination,
) -> Ipc<Option<bool>> {
    if window.label() != LABEL {
        return Err("仅用于设置窗口".into());
    }
    let available =
        crate::mac_desktop::root().is_some() && !crate::mac_desktop::temporary_webview();
    match destination {
        Destination::StartupStatus => {}
        Destination::DisableStartup => {
            if !available {
                return Err("本次启动不支持连接偏好".into());
            }
            if !crate::mac_desktop::next_launch() {
                return Ok(Some(false));
            }
            let (reply, answer) = std::sync::mpsc::sync_channel(1);
            window
                .run_on_main_thread(move || {
                    let _ = reply.send(crate::mac_desktop::preference(false).is_ok());
                })
                .map_err(|_| "无法确认设置")?;
            if !answer.recv().unwrap_or(false) {
                return Err("无法更新启动设置".into());
            }
            if let Some(main) = window.get_webview_window("main") {
                let _ = main.eval("window.dispatchEvent(new Event('libravion:mac-preference'))");
            }
        }
        other => {
            navigate(window.app_handle(), other)?;
            if !matches!(other, Destination::ReadTheme) {
                return Ok(None);
            }
        }
    }
    // No account metadata, path or host capabilities cross this boundary.
    Ok(available.then(crate::mac_desktop::next_launch))
}

#[tauri::command]
pub(crate) async fn open_preferences(window: tauri::WebviewWindow) -> Ipc<()> {
    crate::only_main_window(&window)?;
    open(window.app_handle()).map_err(|_| "暂时无法打开设置窗口".into())
}

#[tauri::command]
pub(crate) fn drag_workbench(window: tauri::WebviewWindow) -> Ipc<()> {
    crate::only_main_window(&window)?;
    window
        .start_dragging()
        .map_err(|_| "无法移动当前窗口".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_navigation_accepts_only_explicit_view_transitions() {
        for target in [
            "agents",
            "identity",
            "quota",
            "resources",
            "diagnostics",
            "updates",
            "close",
            "readTheme",
            "sendWithCommand",
            "sendWithEnter",
            "startupStatus",
            "disableStartup",
            "themeSystem",
            "themeDark",
            "themeLight",
        ] {
            assert!(serde_json::from_value::<Destination>(serde_json::json!(target)).is_ok());
        }
        for target in [
            "connect",
            "enableStartup",
            "send_text",
            "login",
            "updater_install",
            "workspace",
            "javascript:",
            "request_mac_chat",
        ] {
            assert!(serde_json::from_value::<Destination>(serde_json::json!(target)).is_err());
        }
    }
}
