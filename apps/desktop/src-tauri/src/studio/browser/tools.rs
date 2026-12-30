//! Bound tool dispatch: session/page checks, pause, Human takeover, confirm.
use super::policy::{confirm_prompt, deny_code, safe_input, safe_selector};
use super::session::BrowserHost;
use super::synthetic::SyntheticDriver;
use super::types::{
    BrowserControl, BrowserPermission, BrowserSnapshot, BrowserToolName, BrowserToolRequest,
    BrowserToolResult,
};

pub trait Confirmer {
    fn confirm(&mut self, title: &str, body: &str) -> bool;
}

#[cfg(test)]
pub struct AllowConfirm;
#[cfg(test)]
impl Confirmer for AllowConfirm {
    fn confirm(&mut self, _title: &str, _body: &str) -> bool {
        true
    }
}

pub struct DenyConfirm;
impl Confirmer for DenyConfirm {
    fn confirm(&mut self, _title: &str, _body: &str) -> bool {
        false
    }
}

pub fn dispatch_synthetic(
    host: &mut BrowserHost,
    pages: &mut std::collections::HashMap<u32, SyntheticDriver>,
    request: &BrowserToolRequest,
    confirmer: &mut dyn Confirmer,
    driver_name: &str,
) -> BrowserToolResult {
    dispatch(host, request, confirmer, driver_name, |tool, req| {
        let page = pages
            .get_mut(&req.panel_id)
            .ok_or_else(|| "page_closed".to_string())?;
        match tool {
            BrowserToolName::Read => Ok(page.snapshot()),
            BrowserToolName::Click => page.click(req.selector.as_deref().unwrap_or("")),
            BrowserToolName::Input => page.input(
                req.selector.as_deref().unwrap_or(""),
                req.text.as_deref().unwrap_or(""),
            ),
            BrowserToolName::Navigate => page.navigate(req.url.as_deref().unwrap_or("")),
            BrowserToolName::Pause | BrowserToolName::Resume => Ok(page.snapshot()),
        }
    })
}

pub fn dispatch<F>(
    host: &mut BrowserHost,
    request: &BrowserToolRequest,
    confirmer: &mut dyn Confirmer,
    driver_name: &str,
    mut execute: F,
) -> BrowserToolResult
where
    F: FnMut(BrowserToolName, &BrowserToolRequest) -> Result<BrowserSnapshot, String>,
{
    let permission = request.tool.permission();
    let binding = match host.matches(
        request.panel_id,
        &request.session_id,
        &request.page_id,
        request.generation,
        request.epoch,
    ) {
        Ok(binding) => binding,
        Err(code) => {
            return fail(
                host.get(request.panel_id).unwrap_or_else(|| unbound(request)),
                permission,
                code,
                driver_name,
            )
        }
    };

    if let Some(code) = deny_code(binding.control, request.tool) {
        return fail(binding, permission, code, driver_name);
    }

    if matches!(request.tool, BrowserToolName::Click | BrowserToolName::Input)
        && !safe_selector(request.selector.as_deref().unwrap_or(""))
    {
        return fail(binding, permission, "invalid_selector", driver_name);
    }
    if request.tool == BrowserToolName::Input && !safe_input(request.text.as_deref().unwrap_or("")) {
        return fail(binding, permission, "invalid_input", driver_name);
    }

    if request.tool.needs_confirm() {
        let detail = match request.tool {
            BrowserToolName::Navigate => request.url.clone().unwrap_or_default(),
            BrowserToolName::Input => format!(
                "{} ← {}",
                request.selector.clone().unwrap_or_default(),
                request.text.clone().unwrap_or_default()
            ),
            _ => format!("点击 {}", request.selector.as_deref().unwrap_or_default()),
        };
        if !confirmer.confirm("确认浏览器操作", &confirm_prompt(request.tool, &detail)) {
            return fail(binding, permission, "confirm_cancelled", driver_name);
        }
        match host.matches(
            request.panel_id,
            &request.session_id,
            &request.page_id,
            request.generation,
            request.epoch,
        ) {
            Ok(current) => {
                if let Some(code) = deny_code(current.control, request.tool) {
                    return fail(current, permission, code, driver_name);
                }
            }
            Err(code) => {
                return fail(
                    host.get(request.panel_id).unwrap_or(binding),
                    permission,
                    code,
                    driver_name,
                )
            }
        }
    }

    match request.tool {
        BrowserToolName::Pause => {
            let binding = host.pause(request.panel_id).unwrap_or(binding);
            ok(binding, permission, None, driver_name)
        }
        BrowserToolName::Resume => match host.resume(request.panel_id) {
            Ok(binding) => ok(binding, permission, None, driver_name),
            Err(code) => fail(binding, permission, code, driver_name),
        },
        BrowserToolName::Navigate => match execute(request.tool, request) {
            Ok(snapshot) => {
                let binding = host.rotate_page(request.panel_id).unwrap_or(binding);
                ok(binding, permission, Some(snapshot), driver_name)
            }
            Err(code) => fail(binding, permission, &code, driver_name),
        },
        BrowserToolName::Click => {
            let before = execute(BrowserToolName::Read, request).ok().map(|s| s.url);
            match execute(request.tool, request) {
                Ok(snapshot) => {
                    let navigated = before.as_ref().is_some_and(|url| url != &snapshot.url)
                        || request.selector.as_deref() == Some("#next")
                        || request.selector.as_deref() == Some("#back");
                    let binding = if navigated {
                        host.rotate_page(request.panel_id).unwrap_or(binding)
                    } else {
                        host.get(request.panel_id).unwrap_or(binding)
                    };
                    ok(binding, permission, Some(snapshot), driver_name)
                }
                Err(code) => fail(binding, permission, &code, driver_name),
            }
        }
        _ => match execute(request.tool, request) {
            Ok(snapshot) => ok(
                host.get(request.panel_id).unwrap_or(binding),
                permission,
                Some(snapshot),
                driver_name,
            ),
            Err(code) => fail(binding, permission, &code, driver_name),
        },
    }
}

fn unbound(request: &BrowserToolRequest) -> super::types::BrowserBinding {
    super::types::BrowserBinding {
        session_id: request.session_id.clone(),
        panel_id: request.panel_id,
        page_id: request.page_id.clone(),
        generation: request.generation,
        epoch: request.epoch,
        control: BrowserControl::Agent,
    }
}

fn ok(
    binding: super::types::BrowserBinding,
    permission: BrowserPermission,
    snapshot: Option<BrowserSnapshot>,
    driver: &str,
) -> BrowserToolResult {
    BrowserToolResult {
        ok: true,
        binding,
        permission,
        code: None,
        message: None,
        snapshot,
        driver: driver.to_owned(),
    }
}

fn fail(
    binding: super::types::BrowserBinding,
    permission: BrowserPermission,
    code: &str,
    driver: &str,
) -> BrowserToolResult {
    BrowserToolResult {
        ok: false,
        binding,
        permission,
        code: Some(code.to_owned()),
        message: Some(message_for(code).to_owned()),
        snapshot: None,
        driver: driver.to_owned(),
    }
}

fn message_for(code: &str) -> &'static str {
    match code {
        "paused" => "浏览器已暂停，旧操作已停止",
        "human_control" => "Human 已接管，请显式恢复后再继续",
        "stale_page" => "页面已变化，旧操作已失效",
        "stale_session" => "会话不匹配，已拒绝该操作",
        "stale_operation" => "操作已过期，请使用当前页面绑定",
        "page_closed" => "此页面已关闭，请重新打开",
        "confirm_cancelled" => "未确认，操作已取消",
        "invalid_selector" => "只接受当前页的 #id 选择器",
        "invalid_input" => "输入内容不被接受",
        "navigation_blocked" => "目标地址未获准",
        "selector_missing" => "当前页没有该元素",
        "not_paused" => "当前不需要恢复",
        _ => "浏览器操作未完成",
    }
}
