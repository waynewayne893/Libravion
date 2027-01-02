//! Read-only 4-state onboarding status projection for macOS local Agents.
//! Never launches a CLI, probes credentials, or fabricates authentication.
use serde::Serialize;
use serde_json::{json, Value};
use tauri::Manager;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgentOnboardingStatus {
    pub agent: &'static str,
    pub installed: bool,
    pub authenticated: Option<bool>,
    pub protocol_compatible: Option<bool>,
    pub connected: bool,
    pub rebind_required: bool,
    pub version: Option<String>,
    /// "install" | "rebind" | "authorize" | "login" | "connect" | "ready" | "recover_exit"
    pub next_action: &'static str,
    pub detail: String,
}

#[derive(Clone, Debug, Default)]
pub(super) struct OnboardingInputs<'a> {
    pub agent: &'static str,
    pub installed: bool,
    pub version: Option<String>,
    pub binding_state: &'a str,
    pub opt_in_enabled: bool,
    pub authenticated: Option<bool>,
    pub protocol_compatible: Option<bool>,
    pub connected: bool,
    pub exit_unconfirmed: bool,
}

pub(super) fn derive_status(input: OnboardingInputs<'_>) -> AgentOnboardingStatus {
    let rebind_required = input.installed && input.binding_state == "changed";
    let (next_action, detail) = if input.exit_unconfirmed {
        ("recover_exit", "上次进程退出未确认，请先核对退出状态后再连接。".to_owned())
    } else if !input.installed {
        ("install", "尚未检测到本机安装，请通过官方入口安装后重新检测。".to_owned())
    } else if rebind_required {
        ("rebind", "检测到程序版本或摘要已变化，请重新核验绑定并确认运行授权。".to_owned())
    } else if !input.opt_in_enabled {
        ("authorize", "已检测到本机程序，请在账户中心确认运行授权。".to_owned())
    } else if input.authenticated == Some(false) {
        ("login", "尚未完成官方账户登录，请先在官方客户端或登录入口完成认证。".to_owned())
    } else if input.protocol_compatible == Some(false) {
        ("rebind", "当前程序未通过协议兼容性核验，请更新或重新绑定官方版本。".to_owned())
    } else if input.connected {
        ("ready", "已连接并就绪，可直接开始会话。".to_owned())
    } else {
        ("connect", "已授权且环境就绪，点击连接即可启动会话。".to_owned())
    };
    AgentOnboardingStatus {
        agent: input.agent,
        installed: input.installed,
        authenticated: input.authenticated,
        protocol_compatible: input.protocol_compatible,
        connected: input.connected,
        rebind_required,
        version: input.version,
        next_action,
        detail,
    }
}

#[tauri::command]
pub(crate) async fn agent_onboarding_status(window: tauri::WebviewWindow) -> crate::Ipc<Value> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let core = window.state::<crate::Core>();
        let env = super::snapshot(Some(&core));
        let host = window.state::<crate::native_preview::Host>();
        let preview = host
            .handle_checked(&core, crate::native_preview::Request::Status {}, |_| {})
            .unwrap_or(Value::Null);
        let agents = ["antigravity", "codex", "dsh", "minimax-code", "cursor-agent"];
        let mut items = Vec::with_capacity(agents.len());
        for key in agents {
            let env_row = env["agents"]
                .as_array()
                .and_then(|rows| rows.iter().find(|r| r["id"] == key));
            let installed = env_row.is_some_and(|r| r["installed"] == true);
            let version = env_row
                .and_then(|r| r["version"].as_str())
                .map(str::to_owned);
            let binding_state = if key == "antigravity" {
                super::antigravity::report(Some(&core)).0
            } else {
                "unbound"
            };
            let preview_row = &preview["agents"][key];
            let connected = preview_row["connected"] == true;
            let exit_unconfirmed = preview_row["blocked"] == true
                && preview_row["reason"]
                    .as_str()
                    .is_some_and(|s| s.contains("退出"));
            let authenticated = match preview_row["authState"].as_str() {
                Some("verified") => Some(true),
                Some("needsLogin") => Some(false),
                _ => None,
            };
            let opt_in_enabled = crate::native_preview::PreviewAgent::from_key(key)
                .is_some_and(|a| host.has_verified_mac_personal_opt_in(a));
            items.push(derive_status(OnboardingInputs {
                agent: key,
                installed,
                version,
                binding_state,
                opt_in_enabled,
                authenticated,
                protocol_compatible: if connected { Some(true) } else { None },
                connected,
                exit_unconfirmed,
            }));
        }
        Ok::<Value, String>(json!({ "agents": items }))
    })
    .await
    .map_err(|_| "Onboarding 状态读取未完成".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derives_all_seven_onboarding_next_actions() {
        let base = OnboardingInputs {
            agent: "antigravity",
            installed: true,
            version: Some("1.6.7".into()),
            binding_state: "bound",
            opt_in_enabled: true,
            authenticated: Some(true),
            protocol_compatible: Some(true),
            connected: true,
            exit_unconfirmed: false,
        };
        assert_eq!(derive_status(base.clone()).next_action, "ready");
        assert_eq!(derive_status(OnboardingInputs { connected: false, ..base.clone() }).next_action, "connect");
        assert_eq!(derive_status(OnboardingInputs { authenticated: Some(false), connected: false, ..base.clone() }).next_action, "login");
        assert_eq!(derive_status(OnboardingInputs { opt_in_enabled: false, connected: false, ..base.clone() }).next_action, "authorize");
        assert_eq!(derive_status(OnboardingInputs { binding_state: "changed", connected: false, ..base.clone() }).next_action, "rebind");
        assert!(derive_status(OnboardingInputs { binding_state: "changed", connected: false, ..base.clone() }).rebind_required);
        assert_eq!(derive_status(OnboardingInputs { installed: false, connected: false, ..base.clone() }).next_action, "install");
        assert_eq!(derive_status(OnboardingInputs { exit_unconfirmed: true, ..base }).next_action, "recover_exit");
    }
}
