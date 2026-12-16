//! M5-C offline DSH native Chat-only state and fixture.
//!
//! No live DSH process or provider is started here. The only callable product
//! path in this round is an explicitly labelled synthetic fixture. Persistence
//! is a separate JSON document, so the SQLite v7 schema is untouched.

use crate::agent_adapter::dsh_acp::{AcpConfigCatalog, AcpUsageUpdate, DshInstallProbe, DshNativeAdapter, ACP_EVIDENCE_VERSION};
use crate::agent_adapter::contract::UnifiedAdapter;
use crate::agent_adapter::{AdapterIdentity, AdapterId, AgentId, ProviderId};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;

pub const DSH_CHAT_SCHEMA: u32 = 1;
const FIXTURE_CONFIG_JSON: &str = include_str!("dsh_native_fixture_config.json");

pub fn fixture_catalog() -> AcpConfigCatalog {
    let value: Value = serde_json::from_str(FIXTURE_CONFIG_JSON).expect("static DSH fixture configOptions JSON");
    AcpConfigCatalog::from_config_options(&value).expect("static DSH fixture configOptions shape")
}

pub fn dsh_chat_identity() -> AdapterIdentity {
    AdapterIdentity::new(
        ProviderId::new("deepseek-harness").expect("static provider id"),
        AgentId::new("dsh-native-acp").expect("static agent id"),
        AdapterId::new("dsh-acp-chat-only").expect("static adapter id"),
        format!("m5c-{ACP_EVIDENCE_VERSION}"),
    )
    .expect("static adapter identity")
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DshChatMessage {
    pub id: String,
    pub request_id: Option<String>,
    /// user | assistant | system
    pub role: String,
    pub text: String,
    /// fixture-only | fixture-sent | fixture-reply; never a live proof
    pub state: String,
    pub stop_reason: Option<String>,
    pub stop_confirmed: bool,
    pub text_chunks: usize,
    pub usage_updates: Vec<AcpUsageUpdate>,
    pub permission_requested: bool,
    pub note: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DshChatSession {
    pub id: String,
    pub runtime_id: String,
    pub native_session_id: Option<String>,
    pub title: String,
    pub agent_kind: String,
    pub fixture: bool,
    pub cwd: Option<String>,
    pub selected_model: Option<String>,
    pub selected_effort: Option<String>,
    pub messages: Vec<DshChatMessage>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DshChatStore {
    pub schema: u32,
    pub next_request: u64,
    pub sessions: Vec<DshChatSession>,
}

impl Default for DshChatStore {
    fn default() -> Self { Self { schema: DSH_CHAT_SCHEMA, next_request: 1, sessions: Vec::new() } }
}

impl DshChatStore {
    pub fn seed_fixture(&mut self) -> Result<bool, String> {
        if !self.sessions.is_empty() { return Ok(false); }
        let catalog = fixture_catalog();
        let model = catalog.current_model.clone();
        let effort = catalog.current_effort.clone();
        let note = DshChatMessage {
            id: "dsh-fixture-msg-1".into(),
            request_id: None,
            role: "system".into(),
            text: "离线合成 fixture：仅用于 M5-C UI 集成验证，不连接 DSH 进程、不调用 Provider。".into(),
            state: "fixture-only".into(),
            stop_reason: None,
            text_chunks: 0,
            usage_updates: Vec::new(),
            permission_requested: false,
            stop_confirmed: false,
            note: Some("fixture — not a real ACP session".into()),
        };
        self.sessions.push(DshChatSession {
            id: "dsh-fixture-tab-1".into(),
            runtime_id: "dsh-fixture-runtime-1".into(),
            native_session_id: Some("fixture-native-session-1".into()),
            title: "DSH Native · 合成 fixture".into(),
            agent_kind: "dsh-native-acp".into(),
            fixture: true,
            cwd: Some("fixture://workspace/dsh-chat".into()),
            selected_model: model.clone(),
            selected_effort: effort.clone(),
            messages: vec![note],
        });
        self.sessions.push(DshChatSession {
            id: "dsh-fixture-tab-2".into(),
            runtime_id: "dsh-fixture-runtime-2".into(),
            native_session_id: None,
            title: "DSH Native · 新 fixture tab".into(),
            agent_kind: "dsh-native-acp".into(),
            fixture: true,
            cwd: Some("fixture://workspace/dsh-chat".into()),
            selected_model: model,
            selected_effort: effort,
            messages: Vec::new(),
        });
        self.next_request = 1;
        Ok(true)
    }

    pub fn fixture_send(&mut self, session_id: &str, prompt: &str) -> Result<(), String> {
        let text = prompt.trim();
        if text.is_empty() || text.len() > 10000 { return Err("fixture prompt must be 1..=10000 bytes".into()); }
        let request = format!("dsh-fixture-req-{}", self.next_request);
        self.next_request += 1;
        let session = self.sessions.iter_mut().find(|s| s.id == session_id).ok_or("dsh fixture session not found")?;
        if !session.fixture { return Err("only an explicitly labelled fixture session may be used in this build".into()); }
        let model = session.selected_model.clone().unwrap_or_else(|| "unknown".into());
        let effort = session.selected_effort.clone().unwrap_or_else(|| "unknown".into());
        session.messages.push(DshChatMessage {
            id: format!("{request}-user"), request_id: Some(request.clone()), role: "user".into(), text: text.to_string(),
            state: "fixture-sent".into(), stop_reason: None, stop_confirmed: false, text_chunks: 1, usage_updates: Vec::new(), permission_requested: false, note: None,
        });
        session.messages.push(DshChatMessage {
            id: format!("{request}-assistant"), request_id: Some(request), role: "assistant".into(),
            text: format!("[OFFLINE FIXTURE / 非真实 Provider] 已收到合成文本（{} 字符）。当前选择：{} · 思考 {}。", text.chars().count(), model, effort),
            state: "fixture-reply".into(), stop_reason: Some("end_turn".into()), stop_confirmed: false, text_chunks: 1,
            usage_updates: vec![AcpUsageUpdate { used: 275, size: 1048576 }], permission_requested: false,
            note: Some("fixture — no live DSH process; end_turn is display-only, not a stop proof".into()),
        });
        Ok(())
    }

    pub fn fixture_set_config(&mut self, session_id: &str, config_id: &str, value: &str) -> Result<(), String> {
        let catalog = fixture_catalog();
        if catalog.model_config_id.as_deref() != Some(config_id) && catalog.effort_config_id.as_deref() != Some(config_id) {
            return Err("unknown config option id".into());
        }
        let session = self.sessions.iter_mut().find(|s| s.id == session_id).ok_or("dsh fixture session not found")?;
        if !session.fixture { return Err("only an explicitly labelled fixture session may be used in this build".into()); }
        if catalog.model_config_id.as_deref() == Some(config_id) {
            if !catalog.model_value_allowed(value) { return Err("model value not in discovered fixture options".into()); }
            session.selected_model = Some(value.to_string());
        } else {
            if !catalog.effort_value_allowed(value) { return Err("effort value not in discovered fixture options".into()); }
            session.selected_effort = Some(value.to_string());
        }
        Ok(())
    }
}

pub struct DshNativeHost {
    path: PathBuf,
    pub store: DshChatStore,
}

impl DshNativeHost {
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, String> {
        let path = path.into();
        let store = match std::fs::read(&path) {
            Ok(bytes) => {
                let value: DshChatStore = serde_json::from_slice(&bytes).map_err(|e| format!("invalid DSH native chat state: {e}"))?;
                if value.schema != DSH_CHAT_SCHEMA { return Err(format!("unsupported DSH native chat schema {}", value.schema)); }
                value
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => DshChatStore::default(),
            Err(e) => return Err(format!("cannot read DSH native chat state: {e}")),
        };
        Ok(Self { path, store })
    }

    fn persist(&self) -> Result<(), String> {
        if let Some(parent) = self.path.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        let tmp = self.path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(&self.store).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|e| e.to_string())
    }

    pub fn seed_fixture(&mut self) -> Result<bool, String> {
        let changed = self.store.seed_fixture()?;
        if changed { self.persist()?; }
        Ok(changed)
    }
    pub fn fixture_send(&mut self, session_id: &str, prompt: &str) -> Result<(), String> {
        self.store.fixture_send(session_id, prompt)?;
        self.persist()
    }
    pub fn fixture_set_config(&mut self, session_id: &str, config_id: &str, value: &str) -> Result<(), String> {
        self.store.fixture_set_config(session_id, config_id, value)?;
        self.persist()
    }

    pub fn snapshot(&self) -> Value {
        json!({
            "schema": 1,
            "sessions": self.store.sessions,
            "fixtureCatalog": fixture_catalog(),
            "productionLiveAdmitted": false,
        })
    }
}

pub fn status_value() -> Value {
    let probe = DshInstallProbe::probe_installed();
    let adapter = DshNativeAdapter::new(dsh_chat_identity(), probe.clone(), Some(fixture_catalog()));
    json!({
        "probe": probe,
        "evidenceVersion": ACP_EVIDENCE_VERSION,
        "liveAdmitted": false,
        "liveBlockedReason": if probe.live_evidence_ready() { "M5-C is offline-only; live admission remains pending" } else { "version drift or missing DSH evidence blocks live admission" },
        "adapterCapabilities": adapter.capabilities(),
        "fixtureCatalog": fixture_catalog(),
        "fixtureOnly": true,
    })
}

#[allow(dead_code)]
pub fn ensure_fixture(host: &mut DshNativeHost) -> Result<Value, String> {
    host.seed_fixture()?;
    Ok(host.snapshot())
}

/// True only when the installed path/version check matches verified evidence and
/// a measured effective-config gate would allow a Chat-only launch. The product
/// remains blocked regardless in this offline M5-C attempt (no live admission).
pub fn live_path_could_be_admitted(probe: &DshInstallProbe, gate_ok: bool) -> bool {
    probe.live_evidence_ready() && gate_ok
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(1);
    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("libravion-m5c-{}-{}-{name}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn fixture_catalog_is_the_verified_r2_configuration_shape() {
        let catalog = fixture_catalog();
        assert_eq!(catalog.models.len(), 4);
        assert_eq!(catalog.efforts.len(), 4);
        assert_eq!(catalog.model_config_id.as_deref(), Some("model"));
        assert_eq!(catalog.effort_config_id.as_deref(), Some("reasoning_effort"));
        assert!(catalog.model_value_allowed("[\"deepseek-account\",\"deepseek-v4-pro\"]"));
        assert!(catalog.effort_value_allowed("low"));
        assert!(!catalog.model_value_allowed("implicit-default"));
    }

    #[test]
    fn install_probe_separates_evidence_match_from_version_drift() {
        let root = temp_dir("probe");
        let cli = root.join("node_modules").join("@deepseek-ai").join("dsh-desktop-host").join("lib");
        fs::create_dir_all(&cli).unwrap();
        fs::write(cli.join("cli.js"), "// fixture").unwrap();
        fs::write(root.join("desktop-runtime.json"), r#"{"release":{"version":"0.3.0-rc.2"}}"#).unwrap();
        let matched = DshInstallProbe::probe_root(&root);
        assert_eq!(matched.state, "evidence_version_match");
        assert!(matched.live_evidence_ready());
        fs::write(root.join("desktop-runtime.json"), r#"{"release":{"version":"0.3.0-rc.3"}}"#).unwrap();
        let drift = DshInstallProbe::probe_root(&root);
        assert_eq!(drift.state, "version_drift");
        assert!(drift.package_version.as_deref() == Some("0.3.0-rc.3"));
        assert!(!drift.live_evidence_ready());
        assert!(!live_path_could_be_admitted(&drift, true));
        assert!(live_path_could_be_admitted(&matched, true));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn chat_only_overlay_names_each_required_disabled_provider_once() {
        let overlay = crate::agent_adapter::dsh_acp::chat_only_overlay(
            "C:/isolated/work", "C:/isolated/sessions", "C:/ref/credentials", "deepseek-account", "deepseek-flash",
        );
        assert_eq!(crate::agent_adapter::dsh_acp::CHAT_ONLY_REQUIRED_DISABLED.len(), 32);
        for id in crate::agent_adapter::dsh_acp::CHAT_ONLY_REQUIRED_DISABLED {
            assert_eq!(overlay.matches(&format!("- id: {id}\n")).count(), 1, "overlay row {id}");
        }
        assert!(overlay.contains("approval: never"));
        assert!(overlay.contains("defaultPreset: chat-only"));
        assert!(overlay.contains("mode: read-only"));
        assert!(overlay.contains("enabled: false"));
        assert!(overlay.contains("danger-full-access:"));
    }

    #[test]
    fn measured_effective_chat_gate_must_pass_all_conditions() {
        let valid = json!({
            "row_count": 106,
            "gate_pass": true,
            "missing_required_rows": [],
            "required_disabled_total": 32,
            "required_disabled_ok": 32,
            "active_tool_provider_rows": [],
            "active_mcp_rows": [],
            "errors": [],
            "session_log_enabled": false,
            "approval_policy": "never",
            "sandbox_mode": "read-only",
            "sandbox_workspaceRoot": "C:/work",
            "permission_defaultPreset": "chat-only",
            "permission_chat_only": {"sandbox":"read-only","approval":"never"},
            "session_root": "C:/sessions"
        });
        assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&valid, "C:/work", "C:/sessions").is_ok());
        let mut active = valid.clone(); active["active_tool_provider_rows"] = json!(["tool-bash"]);
        assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&active, "C:/work", "C:/sessions").is_err());
        let mut wrong_root = valid.clone(); wrong_root["sandbox_workspaceRoot"] = json!("C:/other");
        assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&wrong_root, "C:/work", "C:/sessions").is_err());
        let mut log_on = valid; log_on["session_log_enabled"] = json!(true);
        assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&log_on, "C:/work", "C:/sessions").is_err());
    }

    #[test]
    fn fixture_chat_persists_selection_and_messages_across_host_restart() {
        let root = temp_dir("chatstore");
        let path = root.join("dsh-native-chat.json");
        let mut host = DshNativeHost::open(&path).unwrap();
        assert!(host.seed_fixture().unwrap());
        assert_eq!(host.store.sessions.len(), 2);
        let selected = "[\"deepseek-account\",\"deepseek-v4-pro\"]";
        host.fixture_set_config("dsh-fixture-tab-1", "model", selected).unwrap();
        host.fixture_set_config("dsh-fixture-tab-1", "reasoning_effort", "low").unwrap();
        assert!(host.fixture_set_config("dsh-fixture-tab-1", "model", "not-advertised").is_err());
        host.fixture_send("dsh-fixture-tab-1", "hello fixture").unwrap();
        let reply = host.store.sessions[0].messages.last().unwrap();
        assert_eq!(reply.role, "assistant");
        assert!(reply.text.contains("OFFLINE FIXTURE"));
        assert!(reply.note.as_deref().unwrap_or("").contains("fixture"));
        assert!(!reply.stop_confirmed);
        drop(host);
        let reopened = DshNativeHost::open(&path).unwrap();
        assert_eq!(reopened.store.sessions.len(), 2);
        assert_eq!(reopened.store.sessions[0].selected_model.as_deref(), Some(selected));
        assert_eq!(reopened.store.sessions[0].selected_effort.as_deref(), Some("low"));
        assert!(reopened.store.sessions[0].messages.len() >= 3);
        fs::remove_dir_all(root).unwrap();
    }
}
