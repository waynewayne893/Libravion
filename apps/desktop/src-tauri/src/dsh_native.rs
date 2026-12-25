//! M5-C offline DSH native Chat-only state and fixture.
//!
//! No live DSH process or provider is started here. Live IPC lives in dsh_live. Persistence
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
        if self.sessions.iter().any(|session| !session.fixture) {
            return Err("cannot seed synthetic fixtures into a store containing non-fixture sessions".into());
        }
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
        let index = self.sessions.iter().position(|session| session.id == session_id)
            .ok_or("dsh fixture session not found")?;
        if !self.sessions[index].fixture {
            return Err("only an explicitly labelled fixture session may be used in this build".into());
        }
        let next_request = self.next_request.checked_add(1).ok_or("fixture request sequence exhausted")?;
        let request = format!("dsh-fixture-req-{}", self.next_request);
        let model = self.sessions[index].selected_model.clone().unwrap_or_else(|| "unknown".into());
        let effort = self.sessions[index].selected_effort.clone().unwrap_or_else(|| "unknown".into());
        let user = DshChatMessage {
            id: format!("{request}-user"), request_id: Some(request.clone()), role: "user".into(), text: text.to_string(),
            state: "fixture-sent".into(), stop_reason: None, stop_confirmed: false, text_chunks: 1, usage_updates: Vec::new(), permission_requested: false, note: None,
        };
        let assistant = DshChatMessage {
            id: format!("{request}-assistant"), request_id: Some(request), role: "assistant".into(),
            text: format!("[OFFLINE FIXTURE / 非真实 Provider] 已收到合成文本（{} 字符）。当前选择：{} · 思考 {}。", text.chars().count(), model, effort),
            state: "fixture-reply".into(), stop_reason: Some("end_turn".into()), stop_confirmed: false, text_chunks: 1,
            usage_updates: vec![AcpUsageUpdate { used: 275, size: 1048576 }], permission_requested: false,
            note: Some("fixture — no live DSH process; end_turn is display-only, not a stop proof".into()),
        };
        self.sessions[index].messages.push(user);
        self.sessions[index].messages.push(assistant);
        self.next_request = next_request;
        Ok(())
    }

    pub fn fixture_set_config(&mut self, session_id: &str, config_id: &str, value: &str) -> Result<(), String> {
        let catalog = fixture_catalog();
        let is_model = catalog.model_config_id.as_deref() == Some(config_id);
        let is_effort = catalog.effort_config_id.as_deref() == Some(config_id);
        if !is_model && !is_effort { return Err("unknown config option id".into()); }
        if is_model && !catalog.model_value_allowed(value) { return Err("model value not in discovered fixture options".into()); }
        if is_effort && !catalog.effort_value_allowed(value) { return Err("effort value not in discovered fixture options".into()); }
        let index = self.sessions.iter().position(|session| session.id == session_id)
            .ok_or("dsh fixture session not found")?;
        if !self.sessions[index].fixture {
            return Err("only an explicitly labelled fixture session may be used in this build".into());
        }
        if is_model {
            self.sessions[index].selected_model = Some(value.to_string());
        } else {
            self.sessions[index].selected_effort = Some(value.to_string());
        }
        Ok(())
    }
}

pub struct DshNativeHost {
    path: PathBuf,
    pub store: DshChatStore,
    unavailable_reason: Option<String>,
    #[cfg(test)]
    persist_hook: Option<Box<dyn Fn(&std::path::Path, &DshChatStore) -> Result<(), crate::native_preview::PersistError> + Send + Sync>>,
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
        Ok(Self {
            path,
            store,
            unavailable_reason: None,
            #[cfg(test)]
            persist_hook: None,
        })
    }

    /// Application-startup entry point: a corrupt, unsupported or unreadable
    /// fixture only disables the DSH panel. The original file is left untouched
    /// and the main window / Codex workspace can still start normally.
    pub fn open_for_app(path: impl Into<PathBuf>) -> Self {
        let path = path.into();
        match Self::open(&path) {
            Ok(host) => host,
            Err(reason) => Self {
                path,
                store: DshChatStore::default(),
                unavailable_reason: Some(reason),
                #[cfg(test)]
                persist_hook: None,
            },
        }
    }

    pub fn is_available(&self) -> bool { self.unavailable_reason.is_none() }
    pub fn unavailable_reason(&self) -> Option<&str> { self.unavailable_reason.as_deref() }

    fn require_available(&self) -> Result<(), String> {
        match &self.unavailable_reason {
            Some(reason) => Err(format!("DSH native fixture is unavailable; original data retained: {reason}")),
            None => Ok(()),
        }
    }

    fn persist_store_with<W, R, D>(
        path: &std::path::Path,
        store: &DshChatStore,
        write_and_sync: W,
        rename_fn: R,
        dir_sync_fn: D,
    ) -> Result<(), crate::native_preview::PersistError>
    where
        W: FnOnce(&std::path::Path, &[u8]) -> std::io::Result<()>,
        R: FnOnce(&std::path::Path, &std::path::Path) -> std::io::Result<()>,
        D: FnOnce(&std::path::Path) -> std::io::Result<()>,
    {
        use crate::native_preview::PersistError;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| PersistError::PreRename(e.to_string()))?;
        }
        let tmp = path.with_extension("json.tmp");
        let bytes = serde_json::to_vec_pretty(store).map_err(|e| PersistError::PreRename(e.to_string()))?;
        if let Err(error) = write_and_sync(&tmp, &bytes) {
            let _ = std::fs::remove_file(&tmp);
            return Err(PersistError::PreRename(error.to_string()));
        }
        if let Err(error) = rename_fn(&tmp, path) {
            let _ = std::fs::remove_file(&tmp);
            return Err(PersistError::PreRename(error.to_string()));
        }
        dir_sync_fn(path)
            .map_err(|e| PersistError::PostRenameDirSync(format!("sync dsh store directory: {e}")))?;
        Ok(())
    }

    fn persist_store(path: &std::path::Path, store: &DshChatStore) -> Result<(), crate::native_preview::PersistError> {
        use std::io::Write;
        Self::persist_store_with(
            path,
            store,
            |tmp, bytes| {
                let mut file = std::fs::File::create(tmp)?;
                file.write_all(bytes)?;
                file.sync_all()?;
                Ok(())
            },
            |tmp, dest| std::fs::rename(tmp, dest),
            crate::native_preview::sync_parent_dir,
        )
    }

    fn commit_store(&mut self, next: DshChatStore) -> Result<(), String> {
        let res = {
            #[cfg(test)]
            if let Some(hook) = &self.persist_hook {
                hook(&self.path, &next)
            } else {
                Self::persist_store(&self.path, &next)
            }
            #[cfg(not(test))]
            Self::persist_store(&self.path, &next)
        };
        match res {
            Ok(()) => {
                self.store = next;
                Ok(())
            }
            Err(crate::native_preview::PersistError::PreRename(error)) => Err(error),
            Err(crate::native_preview::PersistError::PostRenameDirSync(error)) => {
                // Disk already holds `next`: keep memory consistent and fail
                // closed against further writes until reopened/verified.
                self.store = next;
                let msg = format!("DSH store replaced on disk but directory sync failed: {error}");
                self.unavailable_reason = Some(msg.clone());
                Err(msg)
            }
        }
    }

    pub fn seed_fixture(&mut self) -> Result<bool, String> {
        self.require_available()?;
        let mut next = self.store.clone();
        let changed = next.seed_fixture()?;
        if changed {
            self.commit_store(next)?;
        }
        Ok(changed)
    }

    pub fn fixture_send(&mut self, session_id: &str, prompt: &str) -> Result<(), String> {
        self.require_available()?;
        let mut next = self.store.clone();
        next.fixture_send(session_id, prompt)?;
        self.commit_store(next)
    }

    pub fn fixture_set_config(&mut self, session_id: &str, config_id: &str, value: &str) -> Result<(), String> {
        self.require_available()?;
        let mut next = self.store.clone();
        next.fixture_set_config(session_id, config_id, value)?;
        self.commit_store(next)
    }

    pub fn snapshot(&self) -> Value {
        json!({
            "schema": 1,
            "sessions": self.store.sessions,
            "fixtureCatalog": fixture_catalog(),
            "fixtureAvailable": self.unavailable_reason.is_none(),
            "unavailableReason": self.unavailable_reason,
            "productionLiveAdmitted": false,
        })
    }
}

pub fn status_value() -> Value {
    status_value_for_probe(DshInstallProbe::probe_installed())
}

fn status_value_for_probe(probe: DshInstallProbe) -> Value {
    let adapter = DshNativeAdapter::new(dsh_chat_identity(), probe.clone(), Some(fixture_catalog()));
    json!({
        "probe": probe,
        "evidenceVersion": ACP_EVIDENCE_VERSION,
        "liveAdmitted": false,
        "liveBlockedReason": if probe.live_evidence_ready() { "Phase B approval and measured effective configuration required" } else { "version drift or missing DSH evidence blocks live admission" },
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
        let matched_status = status_value_for_probe(matched.clone());
        assert_eq!(matched_status["liveAdmitted"], json!(false), "evidence match must still not admit live");
        assert_eq!(matched_status["productionLiveAdmitted"], Value::Null);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn f01_discovery_success_never_implies_live_admission() {
        let matched = DshInstallProbe {
            cli_path: Some("fixture-cli".into()), executable_path: Some("fixture-exe".into()),
            package_version: Some(ACP_EVIDENCE_VERSION.into()), evidence_version: ACP_EVIDENCE_VERSION.into(),
            version_matches_evidence: true, installed: true, read_method: Some("asar".into()),
            state: "evidence_version_match".into(), detail: "synthetic evidence match".into(),
        };
        let status = status_value_for_probe(matched);
        assert_eq!(status["liveAdmitted"], json!(false));
        assert_eq!(status["fixtureOnly"], json!(true));
        assert_ne!(status["adapterCapabilities"]["operations"]["model_discovery"]["admission"], json!("ALLOWED"));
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
        let valid = full_r2_gate_summary();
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

    fn full_r2_gate_summary() -> Value {
        json!({
            "path": "synthetic/config-gate.isolated.json",
            "row_count": 106,
            "missing_required_rows": [],
            "required_disabled_ok": 32,
            "required_disabled_total": 32,
            "active_tool_provider_rows": [],
            "active_mcp_rows": [],
            "acp_config": "deepseek-account",
            "acp_model": "deepseek-flash",
            "session_log_enabled": false,
            "telemetry_disabled": true,
            "llm_retry_disabled": true,
            "compaction_disabled": true,
            "approval_policy": "never",
            "sandbox_mode": "read-only",
            "sandbox_workspaceRoot": "C:/work",
            "permission_defaultPreset": "chat-only",
            "permission_chat_only": {"sandbox":"read-only","approval":"never"},
            "session_root": "C:/sessions",
            "errors": [],
            "gate_pass": true
        })
    }

    #[test]
    fn f06_counterexample_gate_must_reject_false_disable_details() {
        let valid = full_r2_gate_summary();
        assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&valid, "C:/work", "C:/sessions").is_ok());
        for field in ["telemetry_disabled", "llm_retry_disabled", "compaction_disabled"] {
            let mut gate = valid.clone();
            gate[field] = json!(false);
            assert!(
                crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&gate, "C:/work", "C:/sessions").is_err(),
                "gate summary pass must not hide false {field}"
            );
        }
    }

    #[test]
    fn f06_gate_rejects_each_missing_field_wrong_type_and_contradiction() {
        let valid = full_r2_gate_summary();
        assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&valid, "C:/work", "C:/sessions").is_ok());
        let keys = [
            "path", "row_count", "missing_required_rows", "required_disabled_ok", "required_disabled_total",
            "active_tool_provider_rows", "active_mcp_rows", "acp_config", "acp_model", "session_log_enabled",
            "telemetry_disabled", "llm_retry_disabled", "compaction_disabled", "approval_policy", "sandbox_mode",
            "sandbox_workspaceRoot", "permission_defaultPreset", "permission_chat_only", "session_root", "errors", "gate_pass",
        ];
        for key in keys {
            let mut missing = valid.clone();
            missing.as_object_mut().unwrap().remove(key);
            assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&missing, "C:/work", "C:/sessions").is_err(), "missing field must reject: {key}");
            let mut wrong_type = valid.clone();
            wrong_type[key] = json!(["wrong-type"]);
            assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&wrong_type, "C:/work", "C:/sessions").is_err(), "wrong type must reject: {key}");
        }
        let contradictions: Vec<(&str, Value)> = vec![
            ("gate_pass", json!(false)),
            ("errors", json!(["contradiction"])),
            ("missing_required_rows", json!(["llm-retry"])),
            ("active_tool_provider_rows", json!(["tool-bash"])),
            ("active_mcp_rows", json!(["mcp-client"])),
            ("required_disabled_total", json!(31)),
            ("required_disabled_ok", json!(31)),
            ("row_count", json!(31)),
            ("session_log_enabled", json!(true)),
            ("telemetry_disabled", json!(false)),
            ("llm_retry_disabled", json!(false)),
            ("compaction_disabled", json!(false)),
            ("approval_policy", json!("ask")),
            ("sandbox_mode", json!("workspace-write")),
            ("sandbox_workspaceRoot", json!("C:/other")),
            ("permission_defaultPreset", json!("workspace-write")),
            ("permission_chat_only", json!({"sandbox":"workspace-write","approval":"never"})),
            ("permission_chat_only", json!({"sandbox":"read-only","approval":"ask"})),
            ("session_root", json!("C:/other-sessions")),
            ("acp_config", json!("")),
            ("acp_model", json!("")),
            ("path", json!("")),
        ];
        for (key, value) in contradictions {
            let mut gate = valid.clone();
            gate[key] = value;
            assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&gate, "C:/work", "C:/sessions").is_err(), "contradiction must reject: {key}");
        }
    }

    #[test]
    fn f06_actual_r2_gate_summary_is_complete_positive() {
        let gate: Value = serde_json::from_str(include_str!("../tests/r2-config-gate.isolated.json")).unwrap();
        let workspace = gate["sandbox_workspaceRoot"].as_str().unwrap();
        let sessions = gate["session_root"].as_str().unwrap();
        assert_eq!(gate["gate_pass"], json!(true));
        assert!(crate::agent_adapter::dsh_acp::evaluate_effective_chat_gate(&gate, workspace, sessions).is_ok());
    }

    fn force_tmp_collision(path: &std::path::Path) -> PathBuf {
        let tmp = path.with_extension("json.tmp");
        fs::create_dir(&tmp).unwrap();
        tmp
    }

    #[test]
    fn f07_counterexample_failed_send_persist_leaves_no_message_or_request_counter_change() {
        let root = temp_dir("f07-send");
        let path = root.join("dsh-native-chat.json");
        let mut host = DshNativeHost::open(&path).unwrap();
        host.seed_fixture().unwrap();
        let before_messages = host.store.sessions[0].messages.len();
        let before_next = host.store.next_request;
        let before_file = fs::read(&path).unwrap();
        let tmp = force_tmp_collision(&path);
        let err = host.fixture_send("dsh-fixture-tab-1", "must not remain in memory when save fails").unwrap_err();
        assert!(!err.is_empty());
        assert_eq!(host.store.sessions[0].messages.len(), before_messages, "failed save must not retain extra messages");
        assert_eq!(host.store.next_request, before_next, "failed save must not consume a request id");
        assert_eq!(fs::read(&path).unwrap(), before_file, "failed save must preserve the original file bytes");
        let _ = fs::remove_dir(&tmp);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn f07_counterexample_failed_config_persist_leaves_no_selection_change() {
        let root = temp_dir("f07-config");
        let path = root.join("dsh-native-chat.json");
        let mut host = DshNativeHost::open(&path).unwrap();
        host.seed_fixture().unwrap();
        let before_model = host.store.sessions[0].selected_model.clone();
        let before_effort = host.store.sessions[0].selected_effort.clone();
        let before_file = fs::read(&path).unwrap();
        let target_model = "[\"deepseek-account\",\"deepseek-v4-pro\"]";
        let tmp = force_tmp_collision(&path);
        let err = host.fixture_set_config("dsh-fixture-tab-1", "model", target_model).unwrap_err();
        assert!(!err.is_empty());
        assert_eq!(host.store.sessions[0].selected_model, before_model, "failed save must not keep new model selection");
        assert_eq!(host.store.sessions[0].selected_effort, before_effort);
        assert_eq!(fs::read(&path).unwrap(), before_file);
        let _ = fs::remove_dir(&tmp);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn f07_counterexample_failed_seed_persist_leaves_store_empty() {
        let root = temp_dir("f07-seed");
        let path = root.join("dsh-native-chat.json");
        let mut host = DshNativeHost::open(&path).unwrap();
        let tmp = force_tmp_collision(&path);
        let err = host.seed_fixture().unwrap_err();
        assert!(!err.is_empty());
        assert!(host.store.sessions.is_empty(), "failed seed save must not retain fixture sessions in memory");
        assert!(!path.exists(), "failed seed save must not create the state file");
        let _ = fs::remove_dir(&tmp);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn f07_corrupt_unsupported_and_unreadable_fixture_only_disables_dsh_locally() {
        for (name, bytes) in [
            ("corrupt", Some(b"{not-json".to_vec())),
            ("unsupported", Some(br#"{"schema":99,"nextRequest":1,"sessions":[]}"#.to_vec())),
            ("unreadable", None),
        ] {
            let root = temp_dir(&format!("f07-isolated-{name}"));
            let path = root.join("dsh-native-chat.json");
            if let Some(bytes) = &bytes {
                fs::write(&path, bytes).unwrap();
            } else {
                fs::create_dir(&path).unwrap();
            }
            assert!(DshNativeHost::open(&path).is_err(), "strict open should report {name}");
            let mut host = DshNativeHost::open_for_app(&path);
            assert!(!host.is_available(), "{name} fixture must make only DSH unavailable");
            assert!(host.unavailable_reason().is_some());
            let snap = host.snapshot();
            assert_eq!(snap["fixtureAvailable"], json!(false));
            assert_eq!(snap["sessions"], json!([]));
            assert_eq!(snap["productionLiveAdmitted"], json!(false));
            assert!(snap["unavailableReason"].as_str().is_some_and(|value| !value.is_empty()));
            assert!(host.seed_fixture().is_err());
            assert!(host.fixture_send("dsh-fixture-tab-1", "no mutation").is_err());
            assert!(host.fixture_set_config("dsh-fixture-tab-1", "model", "[\"deepseek-account\",\"deepseek-v4-pro\"]").is_err());
            if let Some(bytes) = &bytes {
                assert_eq!(&fs::read(&path).unwrap(), bytes, "corrupt/unsupported original bytes must be preserved");
            } else {
                assert!(path.is_dir(), "unreadable original object must be preserved");
            }
            let _ = fs::remove_dir_all(root);
        }
    }

    #[test]
    fn f07_non_fixture_records_are_refused_by_synthetic_operations() {
        let root = temp_dir("f07-nonfixture");
        let path = root.join("dsh-native-chat.json");
        let mut host = DshNativeHost::open(&path).unwrap();
        host.seed_fixture().unwrap();
        let mut tampered = host.store.clone();
        tampered.sessions[0].fixture = false;
        fs::write(&path, serde_json::to_vec(&tampered).unwrap()).unwrap();
        let before_file = fs::read(&path).unwrap();
        let mut host = DshNativeHost::open(&path).unwrap();
        let before_messages = host.store.sessions[0].messages.len();
        let before_next = host.store.next_request;
        let before_model = host.store.sessions[0].selected_model.clone();
        assert!(host.fixture_send("dsh-fixture-tab-1", "should be refused").is_err());
        assert!(host.fixture_set_config("dsh-fixture-tab-1", "model", "[\"deepseek-account\",\"deepseek-v4-pro\"]").is_err());
        assert!(host.seed_fixture().is_err());
        assert_eq!(host.store.sessions[0].messages.len(), before_messages);
        assert_eq!(host.store.next_request, before_next);
        assert_eq!(host.store.sessions[0].selected_model, before_model);
        assert_eq!(fs::read(&path).unwrap(), before_file);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ws03a_r3_dsh_persist_store_phases_and_caller_consistency() {
        use crate::native_preview::PersistError;
        let root = temp_dir("ws03a-r3-dsh-dir-sync");
        let path = root.join("dsh-native-chat.json");

        // 1. Direct helper test with distinct bytes.
        let mut host = DshNativeHost::open(&path).unwrap();
        host.seed_fixture().unwrap();
        let before_bytes = fs::read(&path).unwrap();
        let mut next = host.store.clone();
        next.fixture_send("dsh-fixture-tab-1", "distinct-post-rename").unwrap();
        let err = DshNativeHost::persist_store_with(
            &path,
            &next,
            |t, b| fs::write(t, b),
            |t, d| fs::rename(t, d),
            |_| Err(std::io::Error::other("injected dsh dir sync fault")),
        )
        .unwrap_err();
        assert!(matches!(err, PersistError::PostRenameDirSync(_)), "{err:?}");
        let after_bytes = fs::read(&path).unwrap();
        assert_ne!(before_bytes, after_bytes);
        assert_eq!(DshNativeHost::open(&path).unwrap().store.sessions[0].messages.len(), next.sessions[0].messages.len());

        // 2. Caller test: PreRename preserves memory & disk and stays available.
        let mut host = DshNativeHost::open(&path).unwrap();
        let before_len = host.store.sessions[0].messages.len();
        let before_file = fs::read(&path).unwrap();
        host.persist_hook = Some(Box::new(|_, _| Err(PersistError::PreRename("pre-rename boom".into()))));
        let err = host.fixture_send("dsh-fixture-tab-1", "should-rollback").unwrap_err();
        assert!(err.contains("pre-rename boom"), "{err}");
        assert!(host.is_available());
        assert_eq!(host.store.sessions[0].messages.len(), before_len);
        assert_eq!(fs::read(&path).unwrap(), before_file);

        // 3. Caller test: PostRenameDirSync adopts new state matching disk,
        //    marks host unavailable (fail-closed), and restart matches memory.
        host.persist_hook = Some(Box::new(|p, s| {
            DshNativeHost::persist_store_with(
                p,
                s,
                |t, b| fs::write(t, b),
                |t, d| fs::rename(t, d),
                |_| Err(std::io::Error::other("dir sync boom")),
            )
        }));
        let err = host.fixture_send("dsh-fixture-tab-1", "post-rename-prompt").unwrap_err();
        assert!(err.contains("directory sync failed"), "{err}");
        assert!(!host.is_available());
        assert_eq!(host.store.sessions[0].messages.len(), before_len + 2);
        let reloaded = DshNativeHost::open_for_app(&path);
        assert!(reloaded.is_available());
        assert_eq!(reloaded.store.sessions[0].messages.len(), before_len + 2);
        assert_eq!(
            reloaded.store.sessions[0].messages.last().map(|m| m.text.as_str()),
            host.store.sessions[0].messages.last().map(|m| m.text.as_str()),
        );
        // Further write on quarantined host fails closed.
        assert!(host.fixture_send("dsh-fixture-tab-1", "blocked").is_err());

        let _ = fs::remove_dir_all(root);
    }
}
