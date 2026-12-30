// Keep untrusted pages out of the primary WebviewWindow. Adding child webviews
// to "main" breaks Tauri's WebviewWindow IPC extraction and close handling.
mod playwright;
mod policy;
mod session;
mod synthetic;
mod tools;
mod types;

pub(crate) use policy::ipc_label_allowed;
pub(crate) use types::{
    BrowserBinding, BrowserControl, BrowserSnapshot, BrowserToolRequest, BrowserToolResult,
};

use super::*;
use session::BrowserHost;
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tools::{dispatch, AllowConfirm, Confirmer};
use types::BrowserToolName as ToolName;

fn allowed(u: &Url) -> bool {
    policy::production_url_allowed(u.as_str())
}

fn host() -> &'static Mutex<BrowserHost> {
    static HOST: OnceLock<Mutex<BrowserHost>> = OnceLock::new();
    HOST.get_or_init(|| Mutex::new(BrowserHost::default()))
}

fn lock_host() -> Ipc<std::sync::MutexGuard<'static, BrowserHost>> {
    host().lock().map_err(|_| "浏览器状态不可用".into())
}

struct NativeConfirm<'a> {
    window: &'a WebviewWindow,
}
impl Confirmer for NativeConfirm<'_> {
    fn confirm(&mut self, _title: &str, body: &str) -> bool {
        crate::human_terminal::confirm(self.window, "确认浏览器操作", body.to_owned(), "确认执行")
            .is_ok()
    }
}

fn control_flag(id: u32) -> std::sync::Arc<std::sync::atomic::AtomicU8> {
    static FLAGS: OnceLock<Mutex<HashMap<u32, std::sync::Arc<std::sync::atomic::AtomicU8>>>> =
        OnceLock::new();
    let mut flags = FLAGS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    flags
        .entry(id)
        .or_insert_with(|| std::sync::Arc::new(std::sync::atomic::AtomicU8::new(0)))
        .clone()
}

fn set_control_flag(id: u32, value: u8) {
    control_flag(id).store(value, std::sync::atomic::Ordering::SeqCst);
}

fn control_flag_code(id: u32, tool: ToolName) -> Option<&'static str> {
    match control_flag(id).load(std::sync::atomic::Ordering::SeqCst) {
        1 if !matches!(tool, ToolName::Pause | ToolName::Resume) => Some("paused"),
        2 if matches!(tool, ToolName::Click | ToolName::Input | ToolName::Navigate) => {
            Some("human_control")
        }
        _ => None,
    }
}

#[tauri::command]
pub(crate) async fn browser_control(
    window: WebviewWindow,
    id: u32,
    action: String,
    url: Option<String>,
    session: Option<String>,
    page: Option<String>,
    generation: Option<u64>,
    epoch: Option<u64>,
    tool: Option<String>,
    selector: Option<String>,
    text: Option<String>,
) -> Ipc<String> {
    crate::only_main_window(&window)?;
    if !ipc_label_allowed(window.label()) {
        return Err("此操作仅在主窗口可用".into());
    }
    let core = window.state::<Core>();
    available(&core)?;
    let key = format!("reading-{id}");
    let existing = window.get_webview_window(&key);
    let error = |_: tauri::Error| "无法操作浏览器窗口".to_owned();

    if action == "status" {
        let mut host = lock_host()?;
        let binding = host
            .get(id)
            .unwrap_or_else(|| host.bind(id, session.as_deref()));
        return Ok(serde_json::to_string(&binding).map_err(|_| "无法读取浏览器状态")?);
    }
    if action == "pause" {
        set_control_flag(id, 1);
        let mut host = lock_host()?;
        if host.get(id).is_none() {
            host.bind(id, session.as_deref());
        }
        let binding = host.pause(id).ok_or("此页面已关闭，请重新打开")?;
        return Ok(serde_json::to_string(&binding).map_err(|_| "无法暂停浏览器")?);
    }
    if action == "resume" {
        let mut host = lock_host()?;
        let binding = host.resume(id).map_err(|code| match code {
            "not_paused" => "当前不需要恢复".to_owned(),
            _ => "此页面已关闭，请重新打开".to_owned(),
        })?;
        set_control_flag(id, 0);
        return Ok(serde_json::to_string(&binding).map_err(|_| "无法恢复浏览器")?);
    }
    if action == "tool" {
        return run_tool(
            &window,
            id,
            session,
            page,
            generation,
            epoch,
            tool,
            selector,
            text,
            url,
        );
    }

    let page_view = if action == "open" {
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
        lock_host()?.close(id);
        return Ok(String::new());
    } else {
        return Err("此页面已关闭，请重新打开".into());
    };
    match action.as_str() {
        "back" => page_view.eval("history.back()").map_err(error)?,
        "forward" => page_view.eval("history.forward()").map_err(error)?,
        "refresh" => page_view.reload().map_err(error)?,
        "close" => {
            page_view.destroy().map_err(error)?;
            lock_host()?.close(id);
            return Ok(String::new());
        }
        "link" => {
            let mut u = page_view.url().map_err(error)?;
            if !allowed(&u) {
                return Err("页面尚未就绪".into());
            }
            u.set_query(None);
            u.set_fragment(None);
            return Ok(u.into());
        }
        "open" => {
            let mut host = lock_host()?;
            host.bind(id, session.as_deref());
            host.rotate_page(id);
        }
        "focus" => {
            set_control_flag(id, 2);
            let mut host = lock_host()?;
            if host.get(id).is_none() {
                host.bind(id, session.as_deref());
            }
            host.takeover(id);
        }
        _ => return Err("未知浏览器操作".into()),
    }
    page_view.show().map_err(error)?;
    page_view.set_focus().map_err(error)?;
    Ok(String::new())
}

fn run_tool(
    window: &WebviewWindow,
    id: u32,
    session: Option<String>,
    page: Option<String>,
    generation: Option<u64>,
    epoch: Option<u64>,
    tool: Option<String>,
    selector: Option<String>,
    text: Option<String>,
    url: Option<String>,
) -> Ipc<String> {
    let tool = parse_tool(tool.as_deref().unwrap_or(""))?;
    let probe = playwright::probe();
    let driver_name = probe.selected;
    let request = {
        let mut host = lock_host()?;
        let binding = host
            .get(id)
            .unwrap_or_else(|| host.bind(id, session.as_deref()));
        BrowserToolRequest {
            session_id: session.unwrap_or(binding.session_id),
            panel_id: id,
            page_id: page.unwrap_or(binding.page_id),
            generation: generation.unwrap_or(binding.generation),
            epoch: epoch.unwrap_or(binding.epoch),
            tool,
            selector,
            text,
            url,
        }
    };
    let view = window
        .get_webview_window(&format!("reading-{id}"))
        .ok_or("此页面已关闭，请重新打开")?;
    if let Some(code) = control_flag_code(id, tool) {
        let binding = lock_host()?
            .get(id)
            .unwrap_or_else(|| request_binding(&request));
        return Ok(serde_json::to_string(&failed_result(binding, tool, code, driver_name))
            .map_err(|_| "无法返回浏览器结果")?);
    }
    if tool.needs_confirm() {
        let mut confirmer = NativeConfirm { window };
        let detail = request
            .url
            .clone()
            .or(request.selector.clone())
            .unwrap_or_default();
        if !confirmer.confirm(
            "确认浏览器操作",
            &policy::confirm_prompt(tool, &detail),
        ) {
            let binding = lock_host()?
                .get(id)
                .unwrap_or_else(|| request_binding(&request));
            return Ok(
                serde_json::to_string(&failed_result(binding, tool, "confirm_cancelled", driver_name))
                    .map_err(|_| "无法返回浏览器结果")?,
            );
        }
        if let Some(code) = control_flag_code(id, tool) {
            let binding = lock_host()?
                .get(id)
                .unwrap_or_else(|| request_binding(&request));
            return Ok(serde_json::to_string(&failed_result(binding, tool, code, driver_name))
                .map_err(|_| "无法返回浏览器结果")?);
        }
    }
    let mut confirmer = AllowConfirm;
    let result = {
        let mut host = lock_host()?;
        dispatch(
            &mut host,
            &request,
            &mut confirmer,
            driver_name,
            |tool, req| {
                if let Some(code) = control_flag_code(id, tool) {
                    return Err(code.to_string());
                }
                execute_webview(&view, tool, req)
            },
        )
    };
    serde_json::to_string(&result).map_err(|_| "无法返回浏览器结果".into())
}

fn request_binding(request: &BrowserToolRequest) -> BrowserBinding {
    BrowserBinding {
        session_id: request.session_id.clone(),
        panel_id: request.panel_id,
        page_id: request.page_id.clone(),
        generation: request.generation,
        epoch: request.epoch,
        control: BrowserControl::Agent,
    }
}

fn failed_result(
    binding: BrowserBinding,
    tool: ToolName,
    code: &str,
    driver: &str,
) -> BrowserToolResult {
    BrowserToolResult {
        ok: false,
        binding,
        permission: tool.permission(),
        code: Some(code.to_owned()),
        message: Some(
            match code {
                "paused" => "浏览器已暂停，旧操作已停止",
                "human_control" => "Human 已接管，请显式恢复后再继续",
                _ => "浏览器操作未完成",
            }
            .into(),
        ),
        snapshot: None,
        driver: driver.to_owned(),
    }
}

fn parse_tool(raw: &str) -> Ipc<ToolName> {
    match raw {
        "read" => Ok(ToolName::Read),
        "click" => Ok(ToolName::Click),
        "input" => Ok(ToolName::Input),
        "navigate" => Ok(ToolName::Navigate),
        "pause" => Ok(ToolName::Pause),
        "resume" => Ok(ToolName::Resume),
        _ => Err("未知浏览器工具".into()),
    }
}

fn execute_webview(
    view: &WebviewWindow,
    tool: ToolName,
    req: &BrowserToolRequest,
) -> Result<BrowserSnapshot, String> {
    match tool {
        ToolName::Read => snapshot_view(view),
        ToolName::Click => {
            let selector = req.selector.as_deref().unwrap_or("");
            eval_json(
                view,
                &format!(
                    "(() => {{ const el = document.querySelector({selector:?}); if (!el) return {{ error: 'selector_missing' }}; el.click(); return {{ ok: true }}; }})()"
                ),
            )?;
            snapshot_view(view)
        }
        ToolName::Input => {
            let selector = req.selector.as_deref().unwrap_or("");
            let value = serde_json::to_string(req.text.as_deref().unwrap_or(""))
                .map_err(|_| "invalid_input".to_string())?;
            eval_json(
                view,
                &format!(
                    "(() => {{ const el = document.querySelector({selector:?}); if (!el) return {{ error: 'selector_missing' }}; el.focus(); el.value = {value}; el.dispatchEvent(new Event('input', {{ bubbles: true }})); return {{ ok: true }}; }})()"
                ),
            )?;
            snapshot_view(view)
        }
        ToolName::Navigate => {
            let raw = req.url.as_deref().unwrap_or("");
            let parsed = Url::parse(raw)
                .ok()
                .filter(allowed)
                .ok_or_else(|| "navigation_blocked".to_string())?;
            view.navigate(parsed)
                .map_err(|_| "无法操作浏览器窗口".to_string())?;
            snapshot_view(view)
        }
        ToolName::Pause | ToolName::Resume => snapshot_view(view),
    }
}

fn snapshot_view(view: &WebviewWindow) -> Result<BrowserSnapshot, String> {
    let raw = eval_json(
        view,
        r#"(() => {
          const nodes = [...document.querySelectorAll('a,button,input,textarea,select,[id]')].slice(0, 80);
          return {
            url: location.href,
            title: document.title,
            text: ((document.body && document.body.innerText) || '').slice(0, 8000),
            elements: nodes.map((el) => ({
              id: el.id || '',
              tag: el.tagName.toLowerCase(),
              text: String(el.innerText || '').slice(0, 200),
              value: 'value' in el ? String(el.value || '') : null,
              href: el.href || null
            }))
          };
        })()"#,
    )?;
    serde_json::from_str(&raw).map_err(|_| "页面尚未就绪".into())
}

fn eval_json(view: &WebviewWindow, js: &str) -> Result<String, String> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    view.eval_with_callback(js, move |value| {
        let _ = tx.send(value);
    })
    .map_err(|_| "无法操作浏览器窗口".to_string())?;
    let raw = rx
        .recv_timeout(Duration::from_secs(3))
        .map_err(|_| "页面尚未就绪".to_string())?;
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&raw) {
        if let Some(error) = value.get("error").and_then(|v| v.as_str()) {
            return Err(error.to_owned());
        }
        if value.get("url").is_some() {
            return Ok(raw);
        }
        if let Some(inner) = value.as_str() {
            return Ok(inner.to_owned());
        }
    }
    Ok(raw)
}

#[cfg(test)]
mod tests {
    use super::policy::{ipc_label_allowed, production_url_allowed, safe_selector};
    use super::session::BrowserHost;
    use super::synthetic::{fixture_catalog, SyntheticDriver, INDEX_HTML, NEXT_HTML};
    use super::tools::{dispatch_synthetic, AllowConfirm, DenyConfirm};
    use super::types::{BrowserControl, BrowserToolName, BrowserToolRequest};
    use super::*;
    use std::collections::HashMap;

    fn request(
        binding: &BrowserBinding,
        tool: BrowserToolName,
        selector: Option<&str>,
        text: Option<&str>,
        url: Option<&str>,
    ) -> BrowserToolRequest {
        BrowserToolRequest {
            session_id: binding.session_id.clone(),
            panel_id: binding.panel_id,
            page_id: binding.page_id.clone(),
            generation: binding.generation,
            epoch: binding.epoch,
            tool,
            selector: selector.map(str::to_owned),
            text: text.map(str::to_owned),
            url: url.map(str::to_owned),
        }
    }

    fn setup() -> (BrowserHost, HashMap<u32, SyntheticDriver>, BrowserBinding) {
        let mut host = BrowserHost::default();
        let binding = host.bind(7, Some("session-a"));
        let mut pages = HashMap::new();
        pages.insert(7, SyntheticDriver::open("http://127.0.0.1:9").unwrap());
        (host, pages, binding)
    }

    #[test]
    fn browsing_never_opens_workspace_schemes() {
        for raw in [
            "tauri://localhost",
            "https://tauri.localhost",
            "file:///etc/hosts",
            "javascript:alert(0)",
            "https://me:secret@example.com",
            "http://127.0.0.1/synthetic/index.html",
        ] {
            assert!(!allowed(&Url::parse(raw).unwrap()));
            assert!(!production_url_allowed(raw));
        }
        assert!(allowed(&Url::parse("https://github.com").unwrap()));
    }

    #[test]
    fn isolated_browser_windows_cannot_invoke_main_ipc() {
        assert!(ipc_label_allowed("main"));
        assert!(!ipc_label_allowed("reading-7"));
        assert!(!ipc_label_allowed("preferences"));
    }

    #[test]
    fn synthetic_fixture_pages_are_local_and_complete() {
        let catalog = fixture_catalog();
        assert!(INDEX_HTML.contains("id=\"go\""));
        assert!(INDEX_HTML.contains("id=\"name\""));
        assert!(NEXT_HTML.contains("合成第二页"));
        assert_eq!(catalog.len(), 2);
        assert!(safe_selector("#go"));
        assert!(!safe_selector("button"));
        assert!(!safe_selector("#go;alert(1)"));
    }

    #[test]
    fn bound_tools_read_click_input_and_navigate_local_pages() {
        let (mut host, mut pages, binding) = setup();
        let mut confirm = AllowConfirm;
        let read = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&binding, BrowserToolName::Read, None, None, None),
            &mut confirm,
            "synthetic",
        );
        assert!(read.ok);
        assert_eq!(read.snapshot.unwrap().title, "合成首页");

        let clicked = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&binding, BrowserToolName::Click, Some("#go"), None, None),
            &mut confirm,
            "synthetic",
        );
        assert!(clicked.ok);
        assert!(clicked.snapshot.unwrap().text.contains("clicked"));

        let typed = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(
                &binding,
                BrowserToolName::Input,
                Some("#name"),
                Some("合成输入"),
                None,
            ),
            &mut confirm,
            "synthetic",
        );
        assert!(typed.ok);
        assert!(typed.snapshot.unwrap().text.contains("合成输入"));

        let navigated = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(
                &binding,
                BrowserToolName::Navigate,
                None,
                None,
                Some("http://127.0.0.1:9/synthetic/next.html"),
            ),
            &mut confirm,
            "synthetic",
        );
        assert!(navigated.ok);
        assert_eq!(navigated.snapshot.unwrap().title, "合成第二页");
        assert_ne!(navigated.binding.page_id, binding.page_id);

        let stale = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&binding, BrowserToolName::Read, None, None, None),
            &mut confirm,
            "synthetic",
        );
        assert_eq!(stale.code.as_deref(), Some("stale_page"));
    }

    #[test]
    fn pause_is_immediate_and_blocks_inflight_epoch() {
        let (mut host, mut pages, binding) = setup();
        let paused = host.pause(7).unwrap();
        assert_eq!(paused.control, BrowserControl::Paused);
        let mut confirm = AllowConfirm;
        let blocked = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&binding, BrowserToolName::Click, Some("#go"), None, None),
            &mut confirm,
            "synthetic",
        );
        assert!(!blocked.ok);
        assert!(matches!(
            blocked.code.as_deref(),
            Some("paused" | "stale_operation")
        ));
        let current = host.get(7).unwrap();
        let still = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&current, BrowserToolName::Read, None, None, None),
            &mut confirm,
            "synthetic",
        );
        assert_eq!(still.code.as_deref(), Some("paused"));
    }

    #[test]
    fn human_takeover_blocks_old_operations_until_explicit_resume() {
        let (mut host, mut pages, binding) = setup();
        let human = host.takeover(7).unwrap();
        assert_eq!(human.control, BrowserControl::Human);
        let mut confirm = AllowConfirm;
        let old = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&binding, BrowserToolName::Input, Some("#name"), Some("x"), None),
            &mut confirm,
            "synthetic",
        );
        assert!(!old.ok);
        let current = host.get(7).unwrap();
        let blocked = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(
                &current,
                BrowserToolName::Click,
                Some("#go"),
                None,
                None,
            ),
            &mut confirm,
            "synthetic",
        );
        assert_eq!(blocked.code.as_deref(), Some("human_control"));
        let resumed = host.resume(7).unwrap();
        assert_eq!(resumed.control, BrowserControl::Agent);
        let stale_after_resume = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&current, BrowserToolName::Read, None, None, None),
            &mut confirm,
            "synthetic",
        );
        assert_eq!(stale_after_resume.code.as_deref(), Some("stale_operation"));
        let fresh = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&resumed, BrowserToolName::Read, None, None, None),
            &mut confirm,
            "synthetic",
        );
        assert!(fresh.ok);
    }

    #[test]
    fn side_effects_and_outbound_require_item_confirm() {
        let (mut host, mut pages, binding) = setup();
        let mut deny = DenyConfirm;
        let click = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&binding, BrowserToolName::Click, Some("#go"), None, None),
            &mut deny,
            "synthetic",
        );
        assert_eq!(click.code.as_deref(), Some("confirm_cancelled"));
        let navigate = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(
                &binding,
                BrowserToolName::Navigate,
                None,
                None,
                Some("http://127.0.0.1:9/synthetic/next.html"),
            ),
            &mut deny,
            "synthetic",
        );
        assert_eq!(navigate.code.as_deref(), Some("confirm_cancelled"));
        let mut allow = AllowConfirm;
        let read = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&binding, BrowserToolName::Read, None, None, None),
            &mut allow,
            "synthetic",
        );
        assert!(read.ok);
    }

    #[test]
    fn session_mismatch_is_rejected() {
        let (mut host, mut pages, mut binding) = setup();
        binding.session_id = "other-session".into();
        let mut confirm = AllowConfirm;
        let result = dispatch_synthetic(
            &mut host,
            &mut pages,
            &request(&binding, BrowserToolName::Read, None, None, None),
            &mut confirm,
            "synthetic",
        );
        assert_eq!(result.code.as_deref(), Some("stale_session"));
    }
}
