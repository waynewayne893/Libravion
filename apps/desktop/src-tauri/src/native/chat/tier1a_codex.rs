//! Codex-specific Tier 1A adapter (macOS).
//!
//! Strictly separated from frozen chat-only `native/chat/policy.rs` and
//! `native/chat/home.rs`, which remain **byte-identical** (`shell_tool = false`,
//! `approval_policy = "never"`). Reuses existing `trust::private_dir`,
//! `trust::inspect`, and `home::ALLOWED_SPAWN_ENV_KEYS` with zero duplication.
//!
//! Key alignment with `openai/codex@rust-v0.179.0`:
//! - Enables ONLY `shell_tool = true` with `approval_policy = "untrusted"` and
//!   `approvalsReviewer = "user"` (matching Windows `native.rs:1200-1206`).
//! - Removes the two silent dead keys found in §5 of
//!   `PROVIDER-R2-OFFICIAL-0179-HELPER-BEHAVIOUR.md` (`codex_hooks`, `memory_tool`).
//! - Explicitly disables `external_agent_memory_import = false` and all
//!   high-risk session/plugin/code-mode surfaces.

use super::{
    home::ALLOWED_SPAWN_ENV_KEYS,
    trust,
};
use crate::native::tier1a_runtime::{assert_disjoint_domain, sha256_file, sha256_hex};
use crate::Result;
use serde_json::{json, Value};
use std::{
    fs::{self, DirBuilder, OpenOptions},
    io::Write,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

pub(crate) const TIER1A_ARGV: &[&str] = &["app-server", "--stdio", "--strict-config"];

/// Exact `rust-v0.179.0` feature keys disabled in Tier 1A personal mode.
/// Deliberately omits dead keys `codex_hooks` and `memory_tool`.
pub(crate) const TIER1A_DISABLED_FEATURES: &[&str] = &[
    "hooks",
    "plugin_hooks",
    "unified_exec",
    "unified_exec_tty",
    "apps",
    "plugins",
    "plugin_discovery_prefetch",
    "remote_plugin",
    "computer_use",
    "image_generation",
    "browser_use",
    "in_app_browser",
    "in_app_updates",
    "view_image",
    "sleep_tool",
    "shell_snapshot",
    "multi_agent_v2",
    "standalone_web_search",
    "code_mode",
    "code_mode_only",
    "code_mode_host",
    "code_mode_prewarm",
    "apply_patch_freeform",
    "memories",
    "host_skills_read",
    "skill_search",
    "skill_mcp_dependency_install",
    "external_agent_memory_import",
];

pub(crate) const TIER1A_ENABLED_FEATURES: &[&str] = &[
    "shell_tool",
    "skip_host_skill_discovery",
];

const FORBIDDEN_SPAWN_ENV_KEYS: &[&str] = &[
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "CODEX_ACCESS_TOKEN",
    "OPENAI_ORGANIZATION",
    "OPENAI_PROJECT",
    "OPENAI_BASE_URL",
    "CODEX_SQLITE_HOME",
    "CODEX_THREAD_ID",
    "CODEX_SESSION_ID",
    "CODEX_APP_TOOLS_PIPE_PATH",
    "CODEX_MCP_PARENT_PID",
    "CODEX_MCP_PARENT_BINDING",
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "no_proxy",
];

pub(crate) fn render_tier1a_config() -> String {
    let mut out = String::new();
    out.push_str("approval_policy = \"untrusted\"\n");
    out.push_str("sandbox_mode = \"read-only\"\n");
    out.push_str("cli_auth_credentials_store = \"keyring\"\n");
    out.push_str("model_provider = \"openai\"\n");
    out.push_str("project_doc_max_bytes = 0\n");
    out.push_str("web_search = \"disabled\"\n");
    out.push_str("notify = []\n");
    out.push_str("\n[agents]\n");
    out.push_str("enabled = false\n");
    out.push_str("\n[mcp_servers]\n");
    out.push_str("\n[features]\n");
    for key in TIER1A_ENABLED_FEATURES {
        out.push_str(&format!("{key} = true\n"));
    }
    for key in TIER1A_DISABLED_FEATURES {
        out.push_str(&format!("{key} = false\n"));
    }
    out
}

pub(crate) struct Tier1aCodexHome {
    pub domain_root: PathBuf,
    pub codex_home: PathBuf,
    pub config_path: PathBuf,
    pub config_sha256: String,
    forbidden_chat_only_root: Option<PathBuf>,
}

impl Tier1aCodexHome {
    pub(crate) fn prepare(
        domain_root: &Path,
        forbidden_chat_only_root: Option<&Path>,
    ) -> Result<Self> {
        match DirBuilder::new().mode(0o700).create(domain_root) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
        trust::private_dir(domain_root)?;
        assert_disjoint_domain(domain_root, forbidden_chat_only_root)?;

        let codex_home = domain_root.join("codex-home");
        match DirBuilder::new().mode(0o700).create(&codex_home) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
        trust::private_dir(&codex_home)?;

        let rendered = render_tier1a_config();
        let expected_sha = sha256_hex(rendered.as_bytes());
        let config_path = codex_home.join("config.toml");
        if config_path.exists() {
            let existing = sha256_file(&config_path)?;
            if existing != expected_sha {
                return Err("Tier 1A config.toml 摘要漂移，拒绝复用".into());
            }
        } else {
            let mut file = OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o600)
                .open(&config_path)?;
            file.write_all(rendered.as_bytes())?;
            file.sync_all()?;
        }

        Ok(Self {
            domain_root: domain_root.to_path_buf(),
            codex_home,
            config_path,
            config_sha256: expected_sha,
            forbidden_chat_only_root: forbidden_chat_only_root.map(Path::to_path_buf),
        })
    }

    pub(crate) fn recheck(&self) -> Result<()> {
        trust::private_dir(&self.domain_root)?;
        trust::private_dir(&self.codex_home)?;
        assert_disjoint_domain(&self.domain_root, self.forbidden_chat_only_root.as_deref())?;
        let actual = sha256_file(&self.config_path)?;
        if actual != self.config_sha256 {
            return Err("Tier 1A config.toml 摘要已变化".into());
        }
        Ok(())
    }

    /// Build a strictly whitelisted spawn environment reusing `home::ALLOWED_SPAWN_ENV_KEYS`.
    pub(crate) fn build_spawn_env(&self, tmpdir: &Path) -> Result<Vec<(String, String)>> {
        self.recheck()?;
        let mut env = Vec::new();
        for &key in ALLOWED_SPAWN_ENV_KEYS {
            let val = match key {
                "CODEX_HOME" => self.codex_home.to_string_lossy().into_owned(),
                "TMPDIR" => tmpdir.to_string_lossy().into_owned(),
                "LANG" => std::env::var("LANG").unwrap_or_else(|_| "C.UTF-8".into()),
                "LC_ALL" => std::env::var("LC_ALL").unwrap_or_else(|_| "C.UTF-8".into()),
                "PATH" => "/usr/bin:/bin:/usr/sbin:/sbin".into(),
                _ => continue,
            };
            env.push((key.to_owned(), val));
        }
        validate_spawn_env(&env, &self.codex_home)?;
        Ok(env)
    }
}

pub(crate) fn validate_spawn_env(env: &[(String, String)], expected_home: &Path) -> Result<()> {
    let mut saw_home = false;
    for (k, v) in env {
        if FORBIDDEN_SPAWN_ENV_KEYS.contains(&k.as_str()) {
            return Err(format!("禁止传入环境变量: {k}").into());
        }
        if !ALLOWED_SPAWN_ENV_KEYS.contains(&k.as_str()) {
            return Err(format!("环境变量不在白名单内: {k}").into());
        }
        if k == "CODEX_HOME" {
            if v != expected_home.to_string_lossy().as_ref() {
                return Err("CODEX_HOME 与隔离 Tier 1A 域不一致".into());
            }
            saw_home = true;
        }
    }
    if !saw_home {
        return Err("缺少 CODEX_HOME 环境变量".into());
    }
    Ok(())
}

/// RPC whitelist for the isolated `b4_tier1a_probe` session (no login/OAuth).
pub(crate) fn allow_tier1a_probe_rpc(method: &str) -> Result<()> {
    match method {
        "initialize"
        | "config/read"
        | "configRequirements/read"
        | "account/read"
        | "account/rateLimits/read"
        | "thread/start"
        | "turn/start"
        | "turn/interrupt" => Ok(()),
        _ => Err(format!("Tier 1A 探针 RPC 未授权: {method}").into()),
    }
}

/// Thread parameters aligned with Windows `native.rs:1200-1206` engineering mode.
pub(crate) fn build_tier1a_thread_start_params(model: &str, cwd: &Path) -> Value {
    json!({
        "model": model,
        "modelProvider": "openai",
        "allowProviderModelFallback": false,
        "sandbox": "read-only",
        "approvalPolicy": "untrusted",
        "approvalsReviewer": "user",
        "ephemeral": true,
        "cwd": cwd.to_string_lossy(),
        "developerInstructions": "Use native command execution only within the bound workspace. Always wait for explicit user approval. Never access external paths, agents, hooks, plugins, or network."
    })
}

/// Verify effective runtime config reported by `config/read` and `configRequirements/read`.
pub(crate) fn verify_tier1a_effective_config(config_read: &Value, req_read: &Value) -> Result<()> {
    let cfg = config_read
        .get("config")
        .unwrap_or(config_read);
    if cfg.get("approval_policy").and_then(Value::as_str) != Some("untrusted") {
        return Err("effective approval_policy 必须为 untrusted".into());
    }
    if cfg.get("cli_auth_credentials_store").and_then(Value::as_str) != Some("keyring") {
        return Err("cli_auth_credentials_store 必须为 keyring".into());
    }
    if cfg.get("model_provider").and_then(Value::as_str) != Some("openai") {
        return Err("model_provider 必须为 openai".into());
    }
    let agents_enabled = cfg
        .get("agents")
        .and_then(|a| a.get("enabled"))
        .and_then(Value::as_bool);
    if agents_enabled != Some(false) {
        return Err("[agents].enabled 必须为 false".into());
    }
    let features = cfg
        .get("features")
        .and_then(Value::as_object)
        .ok_or("config/read 缺少 features 对象")?;
    if features.get("shell_tool").and_then(Value::as_bool) != Some(true) {
        return Err("Tier 1A 要求 features.shell_tool = true".into());
    }
    for &disabled in TIER1A_DISABLED_FEATURES {
        if features.get(disabled).and_then(Value::as_bool) != Some(false) {
            return Err(format!("Tier 1A 要求 features.{disabled} = false").into());
        }
    }
    if features.contains_key("codex_hooks") || features.contains_key("memory_tool") {
        return Err("effective config 不应包含无效键 codex_hooks/memory_tool".into());
    }
    if let Some(layers) = config_read.get("layers").and_then(Value::as_array) {
        for layer in layers {
            let kind = layer
                .get("name")
                .and_then(|n| n.get("type"))
                .and_then(Value::as_str);
            if kind == Some("project") {
                return Err("检测到项目级 config 层覆盖，拒绝继续".into());
            }
        }
    }
    if let Some(hooks) = req_read
        .get("requirements")
        .and_then(|r| r.get("managedHooks"))
        .or_else(|| req_read.get("managedHooks"))
    {
        if !hooks.is_null() && hooks.as_object().is_some_and(|m| !m.is_empty()) {
            return Err("检测到 managedHooks 注入，拒绝继续".into());
        }
    }
    Ok(())
}

/// Remove a previously created directory safely in unit tests.
#[allow(dead_code)]
pub(crate) fn _remove_tmp(path: &Path) {
    let _ = fs::remove_dir_all(path);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = std::fs::canonicalize(std::env::temp_dir()).unwrap();
        let p = base.join(format!(
            "libravion-tier1a-codex-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&p).unwrap();
        let _ = fs::set_permissions(&p, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        p
    }

    #[test]
    fn tier1a_codex_config_enables_shell_tool_and_drops_dead_keys() {
        let rendered = render_tier1a_config();
        assert!(rendered.contains("approval_policy = \"untrusted\""));
        assert!(rendered.contains("cli_auth_credentials_store = \"keyring\""));
        assert!(rendered.contains("shell_tool = true"));
        assert!(rendered.contains("hooks = false"));
        assert!(rendered.contains("code_mode = false"));
        assert!(rendered.contains("code_mode_host = false"));
        assert!(rendered.contains("external_agent_memory_import = false"));
        assert!(!rendered.contains("codex_hooks"));
        assert!(!rendered.contains("memory_tool"));
    }

    #[test]
    fn tier1a_codex_home_isolates_domain_and_whitelists_env() {
        let root = unique_dir("home");
        let domain = root.join("tier1a-probe");
        let home = Tier1aCodexHome::prepare(&domain, None).unwrap();
        home.recheck().unwrap();
        let env = home.build_spawn_env(&root).unwrap();
        validate_spawn_env(&env, &home.codex_home).unwrap();
        let bad = vec![
            ("CODEX_HOME".into(), home.codex_home.to_string_lossy().into_owned()),
            ("OPENAI_API_KEY".into(), "secret".into()),
        ];
        assert!(validate_spawn_env(&bad, &home.codex_home).is_err());

        fs::write(&home.config_path, "approval_policy = \"never\"\n").unwrap();
        assert!(home.recheck().is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_effective_config_rejects_missing_disabled_or_project_layer() {
        let mut features = serde_json::Map::new();
        for &k in TIER1A_ENABLED_FEATURES {
            features.insert(k.into(), json!(true));
        }
        for &k in TIER1A_DISABLED_FEATURES {
            features.insert(k.into(), json!(false));
        }
        let good = json!({
            "config": {
                "approval_policy": "untrusted",
                "cli_auth_credentials_store": "keyring",
                "model_provider": "openai",
                "agents": { "enabled": false },
                "features": features,
            },
            "layers": [{ "name": { "type": "user" } }]
        });
        verify_tier1a_effective_config(&good, &json!({})).unwrap();

        let mut bad_proj = good.clone();
        bad_proj["layers"] = json!([{ "name": { "type": "project" } }]);
        assert!(verify_tier1a_effective_config(&bad_proj, &json!({})).is_err());

        let mut bad_hook = good.clone();
        bad_hook["config"]["features"]["hooks"] = json!(true);
        assert!(verify_tier1a_effective_config(&bad_hook, &json!({})).is_err());

        assert!(allow_tier1a_probe_rpc("account/login/start").is_err());
        assert!(allow_tier1a_probe_rpc("turn/interrupt").is_ok());
    }
}
