//! Permission, selector and navigation gates for bound browser tools.
use super::types::{BrowserPermission, BrowserToolName};
use url::Url;

pub fn ipc_label_allowed(label: &str) -> bool {
    label == "main"
}

pub fn safe_selector(selector: &str) -> bool {
    let bytes = selector.as_bytes();
    (2..=80).contains(&bytes.len())
        && bytes[0] == b'#'
        && bytes[1].is_ascii_alphabetic()
        && bytes[1..]
            .iter()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b':'))
}

pub fn safe_input(text: &str) -> bool {
    text.len() <= 2000 && !text.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
}

pub fn production_url_allowed(raw: &str) -> bool {
    Url::parse(raw).ok().is_some_and(|u| {
        u.scheme() == "https"
            && u.username().is_empty()
            && u.password().is_none()
            && u.as_str().len() <= 4096
            && u.host_str()
                .is_some_and(|h| !h.ends_with(".localhost") && h != "localhost")
    })
}

pub fn synthetic_url_allowed(raw: &str) -> bool {
    Url::parse(raw).ok().is_some_and(|u| {
        matches!(u.scheme(), "http" | "https")
            && u.username().is_empty()
            && u.password().is_none()
            && matches!(u.host_str(), Some("127.0.0.1" | "localhost"))
            && u.path().starts_with("/synthetic/")
    })
}

pub fn confirm_prompt(tool: BrowserToolName, detail: &str) -> String {
    match tool.permission() {
        BrowserPermission::Outbound => format!(
            "即将让当前会话中的隔离页面离开本页或向外访问。请核对该项操作后再确认。\n\n{detail}"
        ),
        BrowserPermission::SideEffect => {
            format!("即将对当前绑定页面执行有副作用的操作。请核对该项后再确认。\n\n{detail}")
        }
        _ => detail.to_owned(),
    }
}

pub fn deny_code(control: super::types::BrowserControl, tool: BrowserToolName) -> Option<&'static str> {
    use super::types::BrowserControl::*;
    match (control, tool) {
        (Paused, BrowserToolName::Pause | BrowserToolName::Resume) => None,
        (Paused, _) => Some("paused"),
        (Human, BrowserToolName::Read | BrowserToolName::Pause | BrowserToolName::Resume) => None,
        (Human, _) => Some("human_control"),
        (Agent, BrowserToolName::Resume) => Some("not_paused"),
        (Agent, _) => None,
    }
}
