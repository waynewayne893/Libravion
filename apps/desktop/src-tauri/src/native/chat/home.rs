//! Exclusive CODEX_HOME, resource path isolation, and minimal spawn environment.
//! Never inherits Desktop ~/.codex, API keys, external tokens, or third-party routes.
use super::trust;
use crate::Result;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, DirBuilder, OpenOptions},
    io::{Read, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Component, Path, PathBuf},
};

/// Exact rust-v0.179.0 feature flags verified against core/config.schema.json.
/// Note: `skills` and `memory` do not exist as feature keys in 0.179.0; use
/// `skip_host_skill_discovery`, `skill_mcp_dependency_install`, `skill_search`,
/// `host_skills_read`, `memories`, and `memory_tool` instead.
///
/// `multi_agent` is deliberately absent: in 0.179.0 it is deprecated and any
/// explicit user-level boolean makes the loader emit a startup `configWarning`.
/// We instead pin `multi_agent_v2 = false` and `[agents] enabled = false` below,
/// which the 0.179.0 resolver applies to both V1 and V2 subagent selection.
pub(super) const LOCKED_DISABLED_FEATURES: &[&str] = &[
    "hooks",
    "codex_hooks",
    "plugin_hooks",
    "shell_tool",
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
    "memory_tool",
    "host_skills_read",
    "skill_search",
    "skill_mcp_dependency_install",
];

/// Feature flags in 0.179.0 that must be `true` to request suppression of host
/// skill discovery. App-server's registered host provider can still require
/// discovery in 0.179.0, so bundled skills are independently disabled below.
pub(super) const LOCKED_ENABLED_FEATURES: &[&str] = &["skip_host_skill_discovery"];

/// Environment keys explicitly allowed when spawning the isolated provider process.
pub(super) const ALLOWED_SPAWN_ENV_KEYS: &[&str] = &[
    "CODEX_HOME",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "PATH",
];

/// Explicit forbidden environment keys/prefixes (defense-in-depth alongside whitelist).
const FORBIDDEN_ENV_KEYS: &[&str] = &[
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
    "RUST_LOG",
];

#[derive(Clone, Debug)]
pub(super) struct ExclusiveHome {
    pub codex_home: PathBuf,
    pub sqlite_home: PathBuf,
    pub log_dir: PathBuf,
    pub tmp_dir: PathBuf,
    pub config_path: PathBuf,
    pub config_sha256: String,
    desktop_homes: Vec<PathBuf>,
}

fn ensure_private_dir(path: &Path) -> Result<()> {
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return Err("目录路径必须为非空绝对路径".into());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("目录路径不得包含父目录跳转".into());
    }
    match DirBuilder::new().mode(0o700).create(path) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    trust::private_dir(path)?;
    if path.canonicalize()?.as_os_str() != path.as_os_str() {
        return Err("目录路径包含符号链接或未规范化".into());
    }
    Ok(())
}

fn paths_overlap(a: &Path, b: &Path) -> bool {
    a == b || a.starts_with(b) || b.starts_with(a)
}

pub(super) fn default_desktop_homes() -> Vec<PathBuf> {
    let mut out = vec![PathBuf::from("/Applications/ChatGPT.app")];
    if let Some(home) = std::env::var_os("HOME").filter(|s| !s.is_empty()) {
        let h = PathBuf::from(home);
        if h.is_absolute() {
            out.push(h.join(".codex"));
            out.push(h.join("Desktop/ChatGPT.app"));
            let app_support = h.join("Library/Application Support");
            for name in [
                "Codex",
                "OpenAI",
                "com.openai.codex",
                "com.openai.codex.installer",
                "ChatGPT",
            ] {
                out.push(app_support.join(name));
            }
        }
    }
    out
}

fn all_forbidden_targets(extra_desktop_home: Option<&Path>) -> Vec<PathBuf> {
    let mut targets = default_desktop_homes();
    if let Some(extra) = extra_desktop_home {
        targets.push(extra.to_path_buf());
    }
    // Also include canonicalized variants when they exist on disk without reading contents.
    let mut expanded = Vec::with_capacity(targets.len() * 2);
    for t in targets {
        if let Ok(canon) = t.canonicalize() {
            if canon != t {
                expanded.push(canon);
            }
        }
        expanded.push(t);
    }
    expanded
}

/// Publicly testable validator for an explicit, isolated `CODEX_HOME` directory.
/// Rejects empty, relative, symlinked, Desktop-overlapping, wrong-mode, or ACL paths.
pub(super) fn validate_path(path: &Path, desktop_home: Option<&Path>) -> Result<PathBuf> {
    if path.as_os_str().is_empty() {
        return Err("CODEX_HOME 不得为空".into());
    }
    if !path.is_absolute() {
        return Err("CODEX_HOME 必须为绝对路径".into());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("CODEX_HOME 不得包含 .. 路径段".into());
    }
    let meta = fs::symlink_metadata(path).map_err(|_| "CODEX_HOME 不存在或不可访问")?;
    if meta.file_type().is_symlink() {
        return Err("CODEX_HOME 不得为符号链接".into());
    }
    if !meta.is_dir() {
        return Err("CODEX_HOME 必须为目录".into());
    }
    let canonical = path.canonicalize().map_err(|_| "CODEX_HOME 无法规范化")?;
    if canonical.as_os_str() != path.as_os_str() {
        return Err("CODEX_HOME 路径包含符号链接或非规范路径".into());
    }
    trust::private_dir(&canonical)?;
    for forbidden in all_forbidden_targets(desktop_home) {
        if paths_overlap(&canonical, &forbidden) {
            return Err("CODEX_HOME 与现有 Desktop Home 或应用路径冲突".into());
        }
    }
    Ok(canonical)
}

fn toml_string(path: &Path) -> Result<String> {
    let s = path.to_str().ok_or("路径包含非 UTF-8 字符")?;
    let escaped = s.replace('\\', "\\\\").replace('"', "\\\"");
    Ok(format!("\"{escaped}\""))
}

pub(super) fn render_locked_config(sqlite_home: &Path, log_dir: &Path) -> Result<String> {
    let mut out = String::new();
    out.push_str("# Managed by Libravion macOS isolated chat runtime (policy 2)\n");
    out.push_str("model_provider = \"openai\"\n");
    out.push_str("forced_login_method = \"chatgpt\"\n");
    out.push_str("cli_auth_credentials_store = \"keyring\"\n");
    out.push_str("sandbox_mode = \"read-only\"\n");
    out.push_str("approval_policy = \"never\"\n");
    out.push_str("web_search = \"disabled\"\n");
    out.push_str("project_doc_max_bytes = 0\n");
    out.push_str(&format!("sqlite_home = {}\n", toml_string(sqlite_home)?));
    out.push_str(&format!("log_dir = {}\n", toml_string(log_dir)?));
    out.push_str("notify = []\n");
    out.push_str("mcp_servers = {}\n\n");
    out.push_str("[agents]\n");
    out.push_str("enabled = false\n\n");
    // 0.179.0 installs embedded system skills at HostSkillsService creation
    // whenever `skills.bundled.enabled` is unset (default true). Disable that
    // install/discovery gate and the automatic skill instruction block in the
    // managed profile; never rely on modifying or deleting vendor files.
    out.push_str("[skills]\n");
    out.push_str("include_instructions = false\n\n");
    out.push_str("[skills.bundled]\n");
    out.push_str("enabled = false\n\n");
    out.push_str("[features]\n");
    for key in LOCKED_DISABLED_FEATURES {
        out.push_str(&format!("{key} = false\n"));
    }
    for key in LOCKED_ENABLED_FEATURES {
        out.push_str(&format!("{key} = true\n"));
    }
    Ok(out)
}

fn write_or_verify_config(config_path: &Path, expected: &str) -> Result<String> {
    match fs::symlink_metadata(config_path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .custom_flags(0x20000000 | 4) // O_NOFOLLOW_ANY | O_NONBLOCK
                .open(config_path)?;
            file.write_all(expected.as_bytes())?;
            file.sync_all()?;
        }
        Ok(meta) => {
            if !meta.is_file() || meta.nlink() != 1 {
                return Err("CODEX_HOME config.toml 不是受控普通文件".into());
            }
            if meta.mode() & 0o077 != 0 {
                return Err("CODEX_HOME config.toml 权限过宽".into());
            }
            let mut file = OpenOptions::new()
                .read(true)
                .custom_flags(0x20000000 | 4)
                .open(config_path)?;
            let mut actual = String::new();
            file.read_to_string(&mut actual)?;
            if actual != expected {
                return Err("CODEX_HOME config.toml 与锁定策略不一致".into());
            }
        }
        Err(e) => return Err(e.into()),
    }
    let meta = fs::symlink_metadata(config_path)?;
    if !meta.is_file() || meta.nlink() != 1 || meta.mode() & 0o077 != 0 {
        return Err("CODEX_HOME config.toml 文件属性异常".into());
    }
    Ok(trust::hex(&Sha256::digest(expected.as_bytes())))
}

impl ExclusiveHome {
    pub fn prepare(base: &Path, extra_desktop_home: Option<&Path>) -> Result<Self> {
        crate::dsh_live::check_workspace(base)?;
        trust::private_dir(base)?;
        let base_canon = base.canonicalize()?;
        if base_canon.as_os_str() != base.as_os_str() {
            return Err("应用私有根目录必须为规范路径".into());
        }
        let codex_home = base_canon.join("codex-home");
        ensure_private_dir(&codex_home)?;
        let codex_home = validate_path(&codex_home, extra_desktop_home)?;
        let sqlite_home = codex_home.join("sqlite");
        let log_dir = codex_home.join("log");
        let tmp_dir = codex_home.join("tmp");
        ensure_private_dir(&sqlite_home)?;
        ensure_private_dir(&log_dir)?;
        ensure_private_dir(&tmp_dir)?;
        let config_path = codex_home.join("config.toml");
        let expected_config = render_locked_config(&sqlite_home, &log_dir)?;
        let config_sha256 = write_or_verify_config(&config_path, &expected_config)?;
        let mut desktop_homes = Vec::new();
        if let Some(d) = extra_desktop_home {
            desktop_homes.push(d.to_path_buf());
        }
        Ok(Self {
            codex_home,
            sqlite_home,
            log_dir,
            tmp_dir,
            config_path,
            config_sha256,
            desktop_homes,
        })
    }

    pub fn recheck(&self) -> Result<()> {
        let extra = self.desktop_homes.first().map(PathBuf::as_path);
        let validated = validate_path(&self.codex_home, extra)?;
        if validated != self.codex_home {
            return Err("CODEX_HOME 规范路径发生漂移".into());
        }
        validate_path(&self.sqlite_home, extra)?;
        validate_path(&self.log_dir, extra)?;
        validate_path(&self.tmp_dir, extra)?;
        let expected_config = render_locked_config(&self.sqlite_home, &self.log_dir)?;
        let sha = write_or_verify_config(&self.config_path, &expected_config)?;
        if sha != self.config_sha256 {
            return Err("CODEX_HOME config.toml 摘要发生漂移".into());
        }
        Ok(())
    }

    /// Creates a dedicated, empty, non-project cwd under `<base>/runtime-<gen>/cwd`.
    pub fn prepare_empty_cwd(&self, base: &Path, gen: i64) -> Result<PathBuf> {
        let runtime_dir = base.join(format!("runtime-{gen}"));
        ensure_private_dir(&runtime_dir)?;
        let cwd = runtime_dir.join("cwd");
        ensure_private_dir(&cwd)?;
        if fs::read_dir(&cwd)?.next().is_some() {
            return Err("受控 cwd 目录非空".into());
        }
        // Confirm no .git or .codex markers inside cwd or runtime_dir.
        for marker in [".git", ".codex", "AGENTS.md", "codex.toml"] {
            if cwd.join(marker).exists() || runtime_dir.join(marker).exists() {
                return Err("受控 cwd 包含未授权项目标记".into());
            }
        }
        Ok(cwd)
    }

    pub fn build_spawn_env(&self, cwd: &Path) -> Result<Vec<(String, String)>> {
        self.recheck()?;
        let env = vec![
            (
                "CODEX_HOME".to_owned(),
                self.codex_home
                    .to_str()
                    .ok_or("CODEX_HOME 非 UTF-8")?
                    .to_owned(),
            ),
            (
                "TMPDIR".to_owned(),
                self.tmp_dir
                    .to_str()
                    .ok_or("TMPDIR 非 UTF-8")?
                    .to_owned(),
            ),
            ("LANG".to_owned(), "en_US.UTF-8".to_owned()),
            ("LC_ALL".to_owned(), "en_US.UTF-8".to_owned()),
            ("PATH".to_owned(), "/usr/bin:/bin".to_owned()),
        ];
        let extra = self.desktop_homes.first().map(PathBuf::as_path);
        validate_spawn_env(&env, &self.codex_home, extra)?;
        if !cwd.is_absolute() || cwd.canonicalize()?.as_os_str() != cwd.as_os_str() {
            return Err("受控 cwd 必须为规范绝对路径".into());
        }
        Ok(env)
    }
}

pub(super) fn is_forbidden_env_key(key: &str) -> bool {
    let upper = key.to_ascii_uppercase();
    FORBIDDEN_ENV_KEYS
        .iter()
        .any(|k| k.eq_ignore_ascii_case(key))
        || upper.starts_with("DYLD_")
        || upper.starts_with("LD_")
        || upper.contains("API_KEY")
        || upper.contains("ACCESS_TOKEN")
        || upper.contains("AUTH_TOKEN")
        || upper.contains("BEARER")
        || upper.contains("BASE_URL")
        || upper.contains("OAUTH")
        || upper.contains("SECRET")
}

/// Validates a proposed spawn environment against strict whitelist, forbidden key rules,
/// and canonical CODEX_HOME isolation.
pub(super) fn validate_spawn_env(
    env: &[(String, String)],
    expected_codex_home: &Path,
    extra_desktop_home: Option<&Path>,
) -> Result<()> {
    let mut seen_home = None;
    for (k, v) in env {
        if is_forbidden_env_key(k) {
            return Err(format!("禁止向子进程注入环境变量 {k}").into());
        }
        if !ALLOWED_SPAWN_ENV_KEYS.contains(&k.as_str()) {
            return Err(format!("环境变量 {k} 不在最小白名单中").into());
        }
        if k == "CODEX_HOME" {
            if seen_home.is_some() {
                return Err("CODEX_HOME 重复设置".into());
            }
            if v.trim().is_empty() {
                return Err("CODEX_HOME 不得为空".into());
            }
            let p = Path::new(v);
            let validated = validate_path(p, extra_desktop_home)?;
            if validated != expected_codex_home {
                return Err("CODEX_HOME 与已准入专属目录不一致".into());
            }
            seen_home = Some(validated);
        }
    }
    if seen_home.is_none() {
        return Err("缺少必需的 CODEX_HOME 环境变量".into());
    }
    Ok(())
}
