// Keep untrusted pages out of the primary WebviewWindow. Adding child webviews
// to "main" breaks Tauri's WebviewWindow IPC extraction and close handling.
use super::*;
use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};

fn allowed(u: &Url) -> bool {
    u.scheme() == "https"
        && u.username().is_empty()
        && u.password().is_none()
        && u.host_str()
            .is_some_and(|h| !h.ends_with(".localhost") && h != "localhost")
}
#[tauri::command]
pub(crate) async fn browser_control(
    window: WebviewWindow,
    id: u32,
    action: String,
    url: Option<String>,
) -> Ipc<String> {
    crate::only_main_window(&window)?;
    let core = window.state::<Core>();
    available(&core)?;
    let key = format!("reading-{id}");
    let existing = window.get_webview_window(&key);
    let error = |_: tauri::Error| "无法操作浏览器窗口".to_owned();
    let page = if action == "open" {
        let u = url
            .filter(|s| s.len() <= 4096)
            .and_then(|s| Url::parse(&s).ok())
            .filter(allowed)
            .ok_or("请输入有效的 HTTPS 网址")?;
        if let Some(view) = existing {
            view.navigate(u).map_err(error)?;
            view
        } else {
            if window.webview_windows().len() >= 14 {
                return Err("请先关闭部分浏览器标签页".into());
            }
            WebviewWindowBuilder::new(window.app_handle(), key, WebviewUrl::External(u))
                .title("Libravion · 浏览器")
                .inner_size(1010., 740.)
                .incognito(true)
                .devtools(false)
                .disable_drag_drop_handler()
                .on_navigation(allowed)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, _| false)
                .build()
                .map_err(error)?
        }
    } else if let Some(view) = existing {
        view
    } else if action == "close" {
        return Ok(String::new());
    } else {
        return Err("此页面已关闭，请重新打开".into());
    };
    match action.as_str() {
        "back" => page.eval("history.back()").map_err(error)?,
        "forward" => page.eval("history.forward()").map_err(error)?,
        "refresh" => page.reload().map_err(error)?,
        "close" => {
            page.destroy().map_err(error)?;
            return Ok(String::new());
        }
        "link" => {
            let mut u = page.url().map_err(error)?;
            if !allowed(&u) {
                return Err("页面尚未就绪".into());
            }
            u.set_query(None);
            u.set_fragment(None);
            return Ok(u.into());
        }
        "open" | "focus" => {}
        _ => return Err("未知浏览器操作".into()),
    }
    page.show().map_err(error)?;
    page.set_focus().map_err(error)?;
    Ok(String::new())
}
#[test]
fn browsing_never_opens_workspace_schemes() {
    for raw in [
        "tauri://localhost",
        "https://tauri.localhost",
        "file:///etc/hosts",
        "javascript:alert(0)",
        "https://me:secret@example.com",
    ] {
        assert!(!allowed(&Url::parse(raw).unwrap()))
    }
    assert!(allowed(&Url::parse("https://github.com").unwrap()))
}
