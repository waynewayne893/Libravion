//! Session- and page-bound browser tool contracts delivered to the mainline.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BrowserControl {
    Agent,
    Paused,
    Human,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BrowserPermission {
    Observe,
    SideEffect,
    Outbound,
    Control,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BrowserToolName {
    Read,
    Click,
    Input,
    Navigate,
    Pause,
    Resume,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBinding {
    pub session_id: String,
    pub panel_id: u32,
    pub page_id: String,
    pub generation: u64,
    pub epoch: u64,
    pub control: BrowserControl,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserElement {
    pub id: String,
    pub tag: String,
    pub text: String,
    pub value: Option<String>,
    pub href: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSnapshot {
    pub url: String,
    pub title: String,
    pub text: String,
    pub elements: Vec<BrowserElement>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserToolRequest {
    pub session_id: String,
    pub panel_id: u32,
    pub page_id: String,
    pub generation: u64,
    pub epoch: u64,
    pub tool: BrowserToolName,
    #[serde(default)]
    pub selector: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserToolResult {
    pub ok: bool,
    pub binding: BrowserBinding,
    pub permission: BrowserPermission,
    pub code: Option<String>,
    pub message: Option<String>,
    pub snapshot: Option<BrowserSnapshot>,
    pub driver: String,
}

impl BrowserToolName {
    pub fn permission(self) -> BrowserPermission {
        match self {
            Self::Read => BrowserPermission::Observe,
            Self::Click | Self::Input => BrowserPermission::SideEffect,
            Self::Navigate => BrowserPermission::Outbound,
            Self::Pause | Self::Resume => BrowserPermission::Control,
        }
    }

    pub fn needs_confirm(self) -> bool {
        matches!(self.permission(), BrowserPermission::SideEffect | BrowserPermission::Outbound)
    }
}
