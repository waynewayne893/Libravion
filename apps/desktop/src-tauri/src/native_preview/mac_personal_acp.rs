//! Least-privilege, per-agent opt-in macOS personal ACP runtime host.
//!
//! Default state is CLOSED: nothing runs until the user explicitly enables an
//! individual Agent via a cancel-first native confirmation dialog disclosing
//! the verified binary identity, billing/quota boundary, and Chat-Only tool
//! restriction. Reuses `MacObservedAcp` (Darwin pre-exec identity barrier +
//! `ObserveOnlySession`), the existing updater admission interlock, and
//! `local_resources::handoff` explicit resource projection.
//!
//! Never weakens `AUTH-B3`, `AUTH-B4-T1A`, `REVIEWED_HUMAN_PTY`, or the
//! existing `MAC_PREVIEW_CLOSED` contract on `native_preview::Host`.

pub(super) mod ownership;

use super::mac_observed_acp::MacObservedAcp;
use super::PreviewAgent;
use crate::agent_adapter::dsh_acp::{AcpClient, AcpTransport};
use crate::local_resources::handoff;
use crate::native::darwin_session::ObserveOnlySession;
use crate::{mac_desktop, mac_environment, provider_stats, Core, Ipc, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, WebviewWindow};

// Admission at the prompt boundary; connection and session metadata alone do not establish billing.
pub(super) fn prompt_billing_guard(agent: PreviewAgent) -> std::result::Result<(), String> {
    match agent {
        // Existing personal-mode consent and realtime quota proof still apply.
        PreviewAgent::Antigravity => Ok(()),
        PreviewAgent::Dsh => Err("DeepSeek Harness：未核实订阅计费，按量付费未获授权；消息未发送。".into()),
        PreviewAgent::MiniMaxCode => Err("MiniMax Code：隔离配置不代表订阅计费已核实；消息未发送。".into()),
        PreviewAgent::CursorAgent => Err("Grok Build（cursor-agent）：未核实订阅计费，按量付费未获授权；消息未发送。".into()),
    }
}

const OPT_IN_FILE: &str = ".mac-personal-acp-opt-in.json";
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(20);
const PROMPT_TIMEOUT: Duration = Duration::from_secs(120);
const MINIMAX_TIMEOUT: Duration = Duration::from_secs(600);
const QUOTA_TIMEOUT: Duration = Duration::from_secs(15);
const DSH_REQ: &str = r#"anchor apple generic and identifier "com.deepseek.dsh" and certificate leaf[subject.OU] = "NAN929V4UM""#;
const MINIMAX_RELEASE: &str = "0.9.2";
const CURSOR_RELEASE: &str = "2026.12.15-99da7c2";
const MINIMAX_TREE_SHA: &str = "3b97f498f0cfb97077bfb1bad1d1c2a87399e3c4f707dc4e2265efe0b567d88f";
const MINIMAX_NODE_SHA: &str = "83f766c7d54f39f0f8f99bf6ae4364c1db505399c2fb270155d3d975d2789c37";
const CURSOR_TREE_SHA: &str = "e827e8b23611ac5766db3cd7050c62e3ce9e82d7b0f5e903696ae3beaa2550d9";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OptInEntry {
    pub enabled: bool,
    /// `"isolated"` (sandboxed/empty profile) or `"personal"` (user explicitly authorized).
    pub mode: String,
    pub pinned_fingerprint: String,
    pub authorized_at: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct OptInLedger {
    schema: u32,
    agents: BTreeMap<String, OptInEntry>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn opt_in_path(data_root: &Path) -> PathBuf {
    data_root.join(OPT_IN_FILE)
}

fn read_opt_in(data_root: &Path) -> OptInLedger {
    let path = opt_in_path(data_root);
    let mut file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(&path)
    {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return OptInLedger {
            schema: 1,
            agents: BTreeMap::new(),
        },
        Err(_) => return OptInLedger::default(),
    };
    let Ok(meta) = file.metadata() else {
        return OptInLedger::default();
    };
    if !meta.is_file() || meta.len() > 65_536 || meta.mode() & 0o022 != 0 {
        return OptInLedger::default();
    }
    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() {
        return OptInLedger::default();
    }
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn write_opt_in(data_root: &Path, ledger: &OptInLedger) -> Result<()> {
    let path = opt_in_path(data_root);
    let tmp = data_root.join(format!("{OPT_IN_FILE}.tmp"));
    let bytes = serde_json::to_vec_pretty(ledger)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW_ANY)
        .open(&tmp)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, &path)?;
    super::sync_parent_dir(&path)?;
    Ok(())
}

impl OptInLedger {
    fn enabled_entry(&self, agent: PreviewAgent) -> Option<&OptInEntry> {
        if self.schema != 1 { return None; }
        self.agents.get(agent.key()).filter(|entry| {
            entry.enabled && matches!(entry.mode.as_str(), "personal" | "isolated")
        })
    }
}

pub(super) fn opted_in_entry(data_root: &Path, agent: PreviewAgent) -> Option<OptInEntry> {
    read_opt_in(data_root).enabled_entry(agent).cloned()
}

fn marker_path(root: &Path, agent: PreviewAgent) -> PathBuf {
    root.join(format!(".mac-acp-active-{}", agent.key()))
}

pub(super) fn marker_exists(root: &Path, agent: PreviewAgent) -> bool {
    ownership::blocked(root, agent)
}

#[cfg(test)]
pub(super) fn acquire_marker(root: &Path, agent: PreviewAgent) -> Result<File> {
    fs::create_dir_all(root)?;
    let path = marker_path(root, agent);
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(&path)
        .map_err(|_| format!("{} 上次退出未确认，已暂停重启与更新。", agent.label()))?;
    file.sync_all()?;
    super::sync_parent_dir(&path)?;
    Ok(file)
}

pub(super) fn release_marker(root: &Path, agent: PreviewAgent, claim: &ownership::Claim) -> bool {
    claim.finish(root, agent).is_ok()
}

fn sha256_file_hex(path: &Path) -> Result<String> {
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.mode() & 0o022 != 0 || meta.len() > 600_000_000 {
        return Err("程序文件类型或权限不安全".into());
    }
    let mut file = File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn sha256_tree_hex(root: &Path) -> Result<String> {
    if root.canonicalize()? != root {
        return Err("目录路径包含符号链接".into());
    }
    let mut dirs = vec![root.to_owned()];
    let mut files = Vec::new();
    let mut seen = 0usize;
    while let Some(dir) = dirs.pop() {
        if dir.metadata()?.mode() & 0o022 != 0 {
            return Err("程序目录权限不安全".into());
        }
        for child in dir.read_dir()? {
            seen += 1;
            if seen > 5000 {
                return Err("程序目录文件数超过上限".into());
            }
            let path = child?.path();
            let meta = path.symlink_metadata()?;
            // cursor-agent writes a transient PID file under `<version>/.running/`
            // while active; skip only that exact top-level runtime lock directory
            // so the immutable code tree remains hash-verified even while running.
            if dir == root
                && path.file_name().is_some_and(|n| n == ".running")
                && meta.is_dir()
            {
                continue;
            }
            if meta.is_dir() {
                dirs.push(path);
            } else if meta.is_file() {
                files.push(path);
            } else if !meta.is_symlink()
                || path.parent() != Some(root.join("node_modules/.bin").as_path())
                || !path.canonicalize()?.starts_with(root)
            {
                return Err("程序目录包含未授权链接".into());
            }
        }
    }
    files.sort_by(|a, b| {
        a.as_os_str()
            .as_encoded_bytes()
            .cmp(b.as_os_str().as_encoded_bytes())
    });
    let mut h = Sha256::new();
    for path in files {
        h.update(path.strip_prefix(root)?.as_os_str().as_encoded_bytes());
        h.update([0]);
        let hex = sha256_file_hex(&path)?;
        let raw: Vec<u8> = (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap_or(0))
            .collect();
        h.update(&raw);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn user_home() -> Result<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or_else(|| "无法定位用户主目录".into())
}

// Report only local, pinned release information. Never forward arbitrary
// command output, a path, or a peer's self-reported build to the client card.
pub(super) fn pinned_release(agent: PreviewAgent, digest: &str) -> Option<&'static str> {
    match agent {
        PreviewAgent::Antigravity => mac_environment::antigravity::version_for_digest(digest),
        PreviewAgent::MiniMaxCode if digest == MINIMAX_TREE_SHA => Some(MINIMAX_RELEASE),
        PreviewAgent::CursorAgent if digest == CURSOR_TREE_SHA => Some(CURSOR_RELEASE),
        _ => None, // DSH uses a signed app bundle. Its version is separate.
    }
}

fn minimax_root(home: &Path) -> PathBuf {
    home.join(".minimax-code/releases")
        .join(MINIMAX_RELEASE)
        .join("lib/node_modules/@minimax-ai/code")
}

pub(crate) fn cursor_root(home: &Path) -> PathBuf {
    home.join(".local/share/cursor-agent/versions").join(CURSOR_RELEASE)
}

/// Verify the exact installed runtime binary/tree and return `(fingerprint, display_path)`.
pub(crate) fn verify_runtime(agent: PreviewAgent) -> Result<(String, String)> {
    let home = user_home()?;
    match agent {
        PreviewAgent::Antigravity => {
            let exe = home.join(".local/bin/agy");
            #[cfg(not(test))]
            let verified = crate::native::chat::standalone_publisher_identity(
                &exe,
                mac_environment::antigravity::REQUIREMENT,
            );
            #[cfg(test)]
            let verified = crate::native::chat::standalone_publisher_identity_for_home_test(
                &exe,
                mac_environment::antigravity::REQUIREMENT,
                Some(&home),
            );
            let (hex, _pref_fingerprint) =
                verified.map_err(|e| format!("Antigravity 官方签名、路径或 ARM64 程序核验失败：{e}"))?;
            Ok((hex, exe.display().to_string()))
        }
        PreviewAgent::Dsh => {
            let app = Path::new("/Applications/DeepSeek Harness.app");
            let ok = app.canonicalize().is_ok_and(|p| p == app)
                && Command::new("/usr/bin/codesign")
                    .env_clear()
                    .args(["--verify", "--strict", "--deep", &format!("-R={DSH_REQ}")])
                    .arg(app)
                    .status()
                    .is_ok_and(|s| s.success());
            if !ok {
                return Err("DeepSeek Harness Apple 签名核验失败".into());
            }
            let cli = app.join("Contents/Resources/runtime/cli/bin/dsh");
            let hex = sha256_file_hex(&cli)?;
            Ok((hex, cli.display().to_string()))
        }
        PreviewAgent::MiniMaxCode => {
            let root = minimax_root(&home);
            let node = home.join(".local/share/fnm/node-versions/v24.24.0/installation/bin/node");
            if sha256_file_hex(&node)? != MINIMAX_NODE_SHA {
                return Err("fnm Node v24.24.0 摘要不匹配".into());
            }
            let tree = sha256_tree_hex(&root)?;
            if tree != MINIMAX_TREE_SHA {
                return Err("MiniMax Code 0.9.2 目录摘要不匹配".into());
            }
            Ok((tree, root.join("cli.js").display().to_string()))
        }
        PreviewAgent::CursorAgent => {
            let root = cursor_root(&home);
            let tree = sha256_tree_hex(&root)?;
            if tree != CURSOR_TREE_SHA {
                return Err("Grok Build 旧版命令行 2026.12.15 目录摘要不匹配".into());
            }
            Ok((tree, root.join("node").display().to_string()))
        }
    }
}

mod usage;
mod usage_process;
pub(crate) use usage::check_agy_quota_value;
pub(super) use usage::parse_agy_quota_view;

const QUOTA_IDENTITY: &str = "Antigravity 本机版本、授权或连接已变化，未采用额度结果。";

fn quota_identity(consent: &OptInEntry, digest: &str) -> bool {
    consent.enabled && consent.mode == "personal"
        && digest == consent.pinned_fingerprint
        && mac_environment::antigravity::is_valid_digest(digest)
}

pub(super) fn read_agy_quota_json(
    consent: &OptInEntry,
    consent_current: impl Fn() -> bool,
) -> Result<Value> {
    if provider_stats::no_provider_mode() || !consent_current() {
        return Err(QUOTA_IDENTITY.into());
    }
    let home = user_home()?;
    let exe = home.join(".local/bin/agy");
    let (digest, path) = verify_runtime(PreviewAgent::Antigravity).map_err(|_| QUOTA_IDENTITY)?;
    if !quota_identity(consent, &digest) || Path::new(&path) != exe || !consent_current() {
        return Err(QUOTA_IDENTITY.into());
    }
    // Display-only evidence for the host snapshot; never grants a connection
    // or a send. Recording it before the query means a timeout still leaves
    // the independently verified runtime identity visible.
    crate::native::quota::evidence::remember_runtime(
        "antigravity",
        crate::native::quota::evidence::RuntimeIdentity::verified(
            "antigravity",
            pinned_release(PreviewAgent::Antigravity, &digest).map(str::to_owned),
            Some(digest.clone()),
            "native_preview/verify_runtime",
        ),
    );
    let dir = tempfile::Builder::new()
        .prefix("lv-agy-quota-")
        .tempdir_in("/private/tmp")?;
    let still_authorized = || {
        sha256_file_hex(&exe).is_ok_and(|fp| quota_identity(consent, &fp)) && consent_current()
    };
    let raw = usage_process::query(&exe, &home, dir.path(), still_authorized)?;
    if !still_authorized() {
        return Err(QUOTA_IDENTITY.into());
    }
    serde_json::from_slice(&raw).map_err(|_| "无法核对 Antigravity 额度结果。".into())
}

pub(crate) const MINIMAX_ISOLATED_ARGS: [&str; 2] = ["--profile", "libravion-iso"];

pub(crate) fn check_minimax_login(data_root: &Path, isolated: bool) -> crate::Ipc<()> {
    if let Some(consent) = opted_in_entry(data_root, PreviewAgent::MiniMaxCode) {
        if !verify_runtime(PreviewAgent::MiniMaxCode)
            .is_ok_and(|(digest, _)| digest == consent.pinned_fingerprint)
        {
            return Err("程序版本已变化，请先在账户页重新核验 MiniMax Code。".into());
        }
        if isolated != (consent.mode == "isolated") {
            return Err("MiniMax Code 配置已变化，请从账户页重新选择登录方式。".into());
        }
    } else if isolated {
        return Err("请先在账户页启用隔离连接。".into());
    }
    Ok(())
}

pub(super) fn spawn_agent(
    agent: PreviewAgent,
    mode: &str,
    workspace: &Path,
    root: &Path,
) -> Result<(MacObservedAcp, String, ownership::Claim)> {
    if marker_exists(root, agent) { return Err(super::EXIT_UNKNOWN.into()); }
    let home = user_home()?;
    fs::create_dir_all(workspace)?;
    let mut env = vec![
        ("PATH".into(), "/usr/bin:/bin:/usr/sbin:/sbin".into()),
        ("LANG".into(), "en_US.UTF-8".into()),
        ("NO_COLOR".into(), "1".into()),
        ("CI".into(), "1".into()),
        ("TERM".into(), "dumb".into()),
        ("NO_OPEN_BROWSER".into(), "1".into()),
        ("TMPDIR".into(), workspace.display().to_string()),
    ];
    let (exe, args): (PathBuf, Vec<String>) = match agent {
        PreviewAgent::Antigravity => {
            env.push(("HOME".into(), home.display().to_string()));
            let mut a = vec![
                "acp".into(),
                "--stdio".into(),
                "--include-default-customizations=false".into(),
                "--disable-telemetry".into(),
            ];
            if mode == "isolated" {
                let gdir = workspace.join(".gemini-iso");
                fs::create_dir_all(&gdir)?;
                a.push("--gemini-dir".into());
                a.push(gdir.display().to_string());
                a.push("--app-data-dir".into());
                a.push("antigravity-acp".into());
            }
            (home.join(".local/bin/agy"), a)
        }
        PreviewAgent::Dsh => {
            let dsh_home = if mode == "personal" {
                home.join(".dsh")
            } else {
                let iso = workspace.join(".dsh-iso");
                fs::create_dir_all(&iso)?;
                iso
            };
            env.push((
                "HOME".into(),
                if mode == "personal" {
                    home.display().to_string()
                } else {
                    workspace.display().to_string()
                },
            ));
            env.push(("DSH_HOME".into(), dsh_home.display().to_string()));
            (
                PathBuf::from(
                    "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
                ),
                vec!["--profile".into(), "acp".into()],
            )
        }
        PreviewAgent::MiniMaxCode => {
            let node = home.join(".local/share/fnm/node-versions/v24.24.0/installation/bin/node");
            let cli = minimax_root(&home).join("cli.js");
            env.push(("HOME".into(), home.display().to_string()));
            let mut a = vec![cli.display().to_string()];
            if mode != "personal" {
                // `--profile libravion-iso` isolates state in `~/.minimax-libravion-iso`
                // and never touches or migrates `~/.minimax`.
                a.extend(MINIMAX_ISOLATED_ARGS.map(String::from));
            }
            a.push("acp".into());
            (node, a)
        }
        PreviewAgent::CursorAgent => {
            env.push(("HOME".into(), home.display().to_string()));
            let root = cursor_root(&home);
            (
                root.join("node"),
                vec![root.join("index.js").display().to_string(), "acp".into()],
            )
        }
    };
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    // Publish the process-bound record before the kernel barrier allows exec.
    let mut owner = None;
    let (session, stdin, stdout, stderr) =
        ObserveOnlySession::spawn_guarded(&exe, &arg_refs, &env, workspace, |child| {
            owner = Some(ownership::Claim::arm(root, agent, child)?);
            Ok(())
        })?;
    let observed = MacObservedAcp::attach(session, stdin, stdout, stderr);
    let runtime_id = format!("mac-{}-{}", agent.key(), observed.stream_id());
    Ok((observed, runtime_id, owner.ok_or(super::EXIT_UNKNOWN)?))
}

struct LiveConn {
    client: AcpClient<MacObservedAcp>,
    marker: ownership::Claim,
    runtime_id: String,
    consent: OptInEntry,
    agent_version: String,
    session_id: Option<String>,
    current_model: Option<String>,
    current_effort: Option<String>,
    supports_resume: bool,
    supports_close: bool,
    cwd: String,
    cancel_flag: Arc<AtomicBool>,
}

#[derive(Default)]
pub(crate) struct MacPersonalAcpHost {
    conns: Mutex<BTreeMap<String, LiveConn>>,
    active_turns: Mutex<BTreeMap<String, Arc<AtomicBool>>>,
}

impl MacPersonalAcpHost {
    pub(crate) fn new() -> Self {
        Self::default()
    }

    pub(crate) fn has_active_or_unconfirmed(&self, root: &Path) -> bool {
        if self.conns.lock().map(|m| !m.is_empty()).unwrap_or(true) {
            return true;
        }
        super::ALL_PREVIEW_AGENTS
            .iter()
            .any(|agent| marker_exists(root, *agent))
    }

    pub(crate) fn status(&self, data_root: &Path, acp_root: &Path) -> Value {
        let ledger = read_opt_in(data_root);
        let conns = self.conns.lock().ok();
        let mut agents = serde_json::Map::new();
        for agent in super::ALL_PREVIEW_AGENTS {
            let key = agent.key();
            let opt = ledger.enabled_entry(agent);
            let conn = conns.as_ref().and_then(|m| m.get(key));
            let unconfirmed = conn.is_none() && marker_exists(acp_root, agent);
            agents.insert(
                key.into(),
                json!({
                    "enabled": opt.is_some(),
                    "mode": opt.map(|e| e.mode.as_str()).unwrap_or("isolated"),
                    "authorizedAt": opt.map(|e| e.authorized_at),
                    "connected": conn.is_some(),
                    "runtimeId": conn.map(|c| c.runtime_id.as_str()),
                    "version": conn.map(|c| c.agent_version.as_str()),
                    "sessionId": conn.and_then(|c| c.session_id.as_deref()),
                    "model": conn.and_then(|c| c.current_model.as_deref()),
                    "effort": conn.and_then(|c| c.current_effort.as_deref()),
                    "supportsResume": conn.map(|c| c.supports_resume),
                    "supportsClose": conn.map(|c| c.supports_close),
                    "exitUnconfirmed": unconfirmed,
                    "sendBlockedReason": prompt_billing_guard(agent).err(),
                }),
            );
        }
        json!({ "agents": agents })
    }

    pub(crate) fn shutdown_all(&self, acp_root: &Path) {
        let Ok(mut conns) = self.conns.lock() else {
            return;
        };
        let keys: Vec<String> = conns.keys().cloned().collect();
        for key in keys {
            if let Some(mut conn) = conns.remove(&key) {
                conn.cancel_flag.store(true, Ordering::Release);
                if let (Some(sid), true) = (conn.session_id.take(), conn.supports_close) {
                    let _ = conn.client.close_session(&sid, Duration::from_secs(3));
                }
                let evidence = conn.client.transport_mut().close();
                if let Some(agent) = PreviewAgent::from_key(&key) {
                    if evidence.is_some_and(|ev| ev.may_release_personal_marker()) {
                        let _ = release_marker(acp_root, agent, &conn.marker);
                    }
                }
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum PersonalAction {
    Status {},
    Connect {
        agent: PreviewAgent,
    },
    Disconnect {
        agent: PreviewAgent,
    },
    New {
        agent: PreviewAgent,
    },
    Select {
        agent: PreviewAgent,
        #[serde(rename = "configId")]
        config_id: String,
        value: String,
    },
    Send {
        agent: PreviewAgent,
        text: String,
        #[serde(default)]
        resources: Vec<Value>,
    },
    Cancel {
        agent: PreviewAgent,
    },
    Resume {
        agent: PreviewAgent,
        #[serde(rename = "sessionId")]
        session_id: String,
    },
    Close {
        agent: PreviewAgent,
    },
}

fn confirm_native(window: &WebviewWindow, title: &'static str, body: String, ok_label: &'static str) -> Ipc<()> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let _ = tx.send(mac_desktop::dialog(title, &body, Some(ok_label)));
        })
        .map_err(|_| "无法打开系统确认对话框")?;
    if rx.recv().unwrap_or(false) {
        Ok(())
    } else {
        Err("用户已取消操作".into())
    }
}

#[tauri::command]
pub(crate) async fn mac_agent_runtime_status(window: WebviewWindow) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    let core = window.state::<Core>();
    let host = window.state::<MacPersonalAcpHost>();
    let acp_root = core.data_root.join("mac-personal-acp");
    window.state::<super::Host>().project_personal_status(host.status(&core.data_root, &acp_root))
}

#[tauri::command]
pub(crate) async fn enable_mac_agent_runtime(
    window: WebviewWindow,
    agent: PreviewAgent,
    personal_profile: bool,
) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || -> Ipc<Value> {
        let core = window.state::<Core>();
        if provider_stats::no_provider_mode() || core.control.requested().unwrap_or(true) {
            return Err("当前运行模式不允许启用本机 Agent".into());
        }
        let host = window.state::<super::Host>();
        let expected = host.while_mac_idle(agent, || Ok(opted_in_entry(&core.data_root, agent)))?;
        let (fingerprint, path_label) = verify_runtime(agent).map_err(|e| e.to_string())?;
        let mode = if personal_profile { "personal" } else { "isolated" };
        let release = pinned_release(agent, &fingerprint).unwrap_or(if agent == PreviewAgent::Antigravity {
            "Google 官方签名版"
        } else {
            "未知版本"
        });
        let disclosure = match agent {
            PreviewAgent::Antigravity => format!(
                "将启用 Antigravity {release} 本机 ACP 运行。\n路径：{path_label}\n摘要：{}\n模式：{}\n保护：发送前实时校验额度分组，0% 或受限分组硬拦截，禁止动用 AI credits；工具权限默认自动拒绝。",
                &fingerprint[..16],
                if personal_profile { "复用现有 Google 官方登录（禁用默认扩展与遥测）" } else { "完全隔离空目录" }
            ),
            PreviewAgent::Dsh => format!(
                "将启用 DeepSeek Harness 本机 ACP 运行。\n路径：{path_label}\n签名：com.deepseek.dsh / NAN929V4UM\n模式：{}\n计费提示：deepseek-official 为 API 计费，工具权限默认自动拒绝。",
                if personal_profile { "使用个人 ~/.dsh 配置" } else { "隔离临时 DSH_HOME" }
            ),
            PreviewAgent::MiniMaxCode => format!(
                "将启用 MiniMax Code 0.9.2 本机 ACP 运行。\n路径：{path_label}\n摘要：{}\n模式：{}\n保护：工具权限默认自动拒绝。",
                &fingerprint[..16],
                if personal_profile { "使用个人 ~/.minimax（可能触发本地库迁移）" } else { "隔离 --profile libravion-iso（不动 ~/.minimax）" }
            ),
            PreviewAgent::CursorAgent => format!(
                "将启用 Grok Build 旧版命令行协议核对（{release}）。\n路径：{path_label}\n摘要：{}\n提示：须先在官方 CLI 执行 cursor-agent login；当前仅核对连接，不支持发送或恢复、关闭远端会话，工具权限默认拒绝。",
                &fingerprint[..16]
            ),
        };
        confirm_native(&window, "授权启用本机 Agent 运行？", disclosure, "确认启用")?;
        let _hold = core.updates.begin_agent_operation()?;
        if provider_stats::no_provider_mode() || core.control.requested().unwrap_or(true)
            || !verify_runtime(agent).is_ok_and(|(current, _)| current == fingerprint)
        { return Err("本机程序或工作台状态已变化，未保存授权。".into()); }
        host.while_mac_idle(agent, || {
            if opted_in_entry(&core.data_root, agent) != expected {
                return Err("本机授权已经改变，请重新核对。".into());
            }
            let mut ledger = read_opt_in(&core.data_root);
            if ledger.schema != 1 { return Err("无法核对本机授权，已保留原记录。".into()); }
            ledger.agents.insert(
                agent.key().into(),
                OptInEntry {
                    enabled: true,
                    mode: mode.into(),
                    pinned_fingerprint: fingerprint,
                    authorized_at: now_secs(),
                },
            );
            write_opt_in(&core.data_root, &ledger).map_err(|e| e.to_string())?;
            Ok(())
        })?;
        let acp_root = core.data_root.join("mac-personal-acp");
        host.project_personal_status(window.state::<MacPersonalAcpHost>().status(&core.data_root, &acp_root))
    })
    .await
    .map_err(|_| "授权流程异常中断".to_string())?
}

#[tauri::command]
pub(crate) async fn disable_mac_agent_runtime(
    window: WebviewWindow,
    agent: PreviewAgent,
) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    let core = window.state::<Core>();
    let host = window.state::<MacPersonalAcpHost>();
    let acp_root = core.data_root.join("mac-personal-acp");
    let _hold = core.updates.begin_agent_operation()?;
    window.state::<super::Host>().while_mac_idle(agent, || {
        let mut ledger = read_opt_in(&core.data_root);
        if ledger.schema != 1 { return Err("无法核对本机授权，已保留原记录。".into()); }
        ledger.agents.remove(agent.key());
        write_opt_in(&core.data_root, &ledger).map_err(|e| e.to_string())
    })?;
    window.state::<super::Host>().project_personal_status(host.status(&core.data_root, &acp_root))
}

#[tauri::command]
pub(crate) async fn mac_personal_acp_request(
    app: AppHandle,
    window: WebviewWindow,
    action: PersonalAction,
) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    if let PersonalAction::Cancel { agent } = action {
        let host = window.state::<MacPersonalAcpHost>();
        if let Some(flag) = host
            .active_turns
            .lock()
            .ok()
            .and_then(|m| m.get(agent.key()).cloned())
        {
            flag.store(true, Ordering::Release);
            return Ok(json!({ "queued": true }));
        }
        return Err("没有正在进行的轮次可停止".into());
    }
    let core = app.state::<Core>();
    let hold = core.updates.begin_agent_operation()?;
    tauri::async_runtime::spawn_blocking(move || -> Ipc<Value> {
        let _hold = hold;
        let core = app.state::<Core>();
        let host = app.state::<MacPersonalAcpHost>();
        let acp_root = core.data_root.join("mac-personal-acp");
        match action {
            PersonalAction::Status {} => Ok(host.status(&core.data_root, &acp_root)),
            PersonalAction::Connect { agent } => {
                if provider_stats::no_provider_mode() || core.control.requested().unwrap_or(true) {
                    return Err("当前运行模式禁止启动本机 Agent".into());
                }
                let opt = opted_in_entry(&core.data_root, agent)
                    .ok_or("请先在「Agent 与账户」授权启用该本机 Agent。")?;
                let (fingerprint, _) = verify_runtime(agent).map_err(|e| e.to_string())?;
                if fingerprint != opt.pinned_fingerprint {
                    return Err("程序版本或摘要已变化，请重新核验并授权。".into());
                }
                let workspace = acp_root.join("workspaces").join(agent.key());
                let (observed, runtime_id, marker) = spawn_agent(agent, &opt.mode, &workspace, &acp_root)
                    .map_err(|e| e.to_string())?;
                let mut client = AcpClient::new_for_runtime(&runtime_id, observed);
                let hello = match client.initialize(HANDSHAKE_TIMEOUT) {
                    Ok(h) => h,
                    Err(e) => {
                        let ev = client.transport_mut().close();
                        if ev.is_some_and(|x| x.may_release_personal_marker()) {
                            let _ = release_marker(&acp_root, agent, &marker);
                        }
                        return Err(format!("ACP 握手失败：{}", super::protocol(e)));
                    }
                };
                let conn = LiveConn {
                    client,
                    marker,
                    runtime_id,
                    consent: opt,
                    agent_version: hello.agent_version,
                    session_id: None,
                    current_model: None,
                    current_effort: None,
                    supports_resume: hello.session_resume,
                    supports_close: hello.session_close,
                    cwd: workspace.display().to_string(),
                    cancel_flag: Arc::new(AtomicBool::new(false)),
                };
                host.conns
                    .lock()
                    .map_err(|_| "连接状态锁定")?
                    .insert(agent.key().into(), conn);
                Ok(host.status(&core.data_root, &acp_root))
            }
            PersonalAction::Disconnect { agent } => {
                let mut conns = host.conns.lock().map_err(|_| "连接状态锁定")?;
                if let Some(mut conn) = conns.remove(agent.key()) {
                    if let (Some(sid), true) = (conn.session_id.take(), conn.supports_close) {
                        let _ = conn.client.close_session(&sid, Duration::from_secs(3));
                    }
                    let ev = conn.client.transport_mut().close();
                    if !ev.is_some_and(|x| x.may_release_personal_marker())
                        || !release_marker(&acp_root, agent, &conn.marker)
                    {
                        return Err("进程组退出未确认或存在残留，已保留锁定防止重连或更新。".into());
                    }
                }
                drop(conns);
                Ok(host.status(&core.data_root, &acp_root))
            }
            PersonalAction::New { agent } => {
                let mut conns = host.conns.lock().map_err(|_| "连接状态锁定")?;
                let conn = conns
                    .get_mut(agent.key())
                    .ok_or("请先连接该本机 Agent")?;
                let sess = conn
                    .client
                    .new_session(&conn.cwd, HANDSHAKE_TIMEOUT)
                    .map_err(|e| format!("建立会话失败：{e}"))?;
                conn.session_id = Some(sess.session_id.clone());
                conn.current_model = sess.config.current_model.clone();
                conn.current_effort = sess.config.current_effort.clone();
                Ok(json!({
                    "sessionId": sess.session_id,
                    "config": sess.config,
                    "status": { "mode": conn.consent.mode, "version": conn.agent_version }
                }))
            }
            PersonalAction::Select {
                agent,
                config_id,
                value,
            } => {
                let mut conns = host.conns.lock().map_err(|_| "连接状态锁定")?;
                let conn = conns
                    .get_mut(agent.key())
                    .ok_or("请先连接该本机 Agent")?;
                let sid = conn.session_id.clone().ok_or("请先建立会话")?;
                let updated = conn
                    .client
                    .set_config_option(&sid, &config_id, &value, HANDSHAKE_TIMEOUT)
                    .map_err(|e| format!("切换选项失败：{e}"))?;
                conn.current_model = updated.current_model.clone();
                conn.current_effort = updated.current_effort.clone();
                Ok(json!({ "config": updated }))
            }
            PersonalAction::Send {
                agent,
                text,
                resources,
            } => {
                // Reject before resource access, turn registration or native submission.
                prompt_billing_guard(agent)?;
                if text.trim().is_empty() || text.len() > 64 * 1024 {
                    return Err("消息内容为空或超过上限".into());
                }
                let mut attached = String::new();
                if !resources.is_empty() {
                    let parsed: Vec<handoff::Choice> = serde_json::from_value(Value::Array(resources))
                        .map_err(|_| "资源参数无效")?;
                    let db = core.db()?;
                    let project_id: i64 = db
                        .0
                        .query_row("SELECT project FROM selection LIMIT 1", [], |r| r.get(0))
                        .map_err(|_| "请先选定项目后再附加本地资源")?;
                    drop(db);
                    handoff::confirm_read(&window, project_id, agent.key(), &parsed)?;
                    let db = core.db()?;
                    let (rendered, _proof) =
                        handoff::project(&db.0, project_id, agent.key(), &parsed).map_err(|e| e.to_string())?;
                    attached = rendered;
                }
                let mut conns = host.conns.lock().map_err(|_| "连接状态锁定")?;
                let conn = conns
                    .get_mut(agent.key())
                    .ok_or("请先连接该本机 Agent")?;
                let sid = conn.session_id.clone().ok_or("请先建立会话")?;
                if agent == PreviewAgent::Antigravity {
                    let model_id = conn.current_model.as_deref().unwrap_or("");
                    let usage = read_agy_quota_json(&conn.consent, || {
                        opted_in_entry(&core.data_root, agent).as_ref() == Some(&conn.consent)
                            && conn.client.transport().is_open()
                    }).map_err(|e| e.to_string())?;
                    check_agy_quota_value(&usage, model_id).map_err(|e| e.to_string())?;
                }
                let prompt = if attached.is_empty() {
                    text
                } else {
                    format!("{text}\n\n[用户已确认附加的本地资源]{attached}")
                };
                let cancel = Arc::new(AtomicBool::new(false));
                host.active_turns
                    .lock()
                    .map_err(|_| "活动状态锁定")?
                    .insert(agent.key().into(), cancel.clone());
                let timeout = if agent == PreviewAgent::MiniMaxCode {
                    MINIMAX_TIMEOUT
                } else {
                    PROMPT_TIMEOUT
                };
                let req_id = format!("mac-{}-{}", agent.key(), now_secs());
                let mut submitted = false;
                let res = conn.client.prompt_streaming(
                    &sid,
                    &req_id,
                    &prompt,
                    timeout,
                    &mut || Ok(()),
                    &mut submitted,
                    |_event| Ok(cancel.load(Ordering::Acquire)),
                );
                host.active_turns
                    .lock()
                    .ok()
                    .map(|mut m| m.remove(agent.key()));
                match res {
                    Ok(outcome) => Ok(json!({ "outcome": outcome })),
                    Err(e) => Err(format!("对话失败：{e}")),
                }
            }
            PersonalAction::Resume { agent, session_id } => {
                let mut conns = host.conns.lock().map_err(|_| "连接状态锁定")?;
                let conn = conns
                    .get_mut(agent.key())
                    .ok_or("请先连接该本机 Agent")?;
                if !conn.supports_resume {
                    return Err("此客户端 ACP 协议未声明 session/resume 能力".into());
                }
                let cfg = conn
                    .client
                    .resume_session(&session_id, &conn.cwd, HANDSHAKE_TIMEOUT)
                    .map_err(|e| format!("恢复会话失败：{e}"))?;
                conn.session_id = Some(session_id.clone());
                conn.current_model = cfg.current_model.clone();
                conn.current_effort = cfg.current_effort.clone();
                Ok(json!({ "sessionId": session_id, "config": cfg }))
            }
            PersonalAction::Close { agent } => {
                let mut conns = host.conns.lock().map_err(|_| "连接状态锁定")?;
                let conn = conns
                    .get_mut(agent.key())
                    .ok_or("请先连接该本机 Agent")?;
                if let Some(sid) = conn.session_id.as_ref() {
                    if conn.supports_close {
                        conn.client
                            .close_session(sid, HANDSHAKE_TIMEOUT)
                            .map_err(|e| format!("关闭会话失败：{e}"))?;
                    }
                    conn.session_id = None;
                }
                drop(conns);
                Ok(host.status(&core.data_root, &acp_root))
            }
            PersonalAction::Cancel { .. } => unreachable!(),
        }
    })
    .await
    .map_err(|_| "本机 Agent 请求执行异常".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_labels_belong_to_the_reported_product_and_verified_install_root() {
        let home = Path::new("/fixture");
        for (agent, digest, label, root) in [
            (PreviewAgent::CursorAgent, CURSOR_TREE_SHA, "2026.12.15-99da7c2", cursor_root(home)),
            (PreviewAgent::MiniMaxCode, MINIMAX_TREE_SHA, "0.9.2", minimax_root(home)),
        ] {
            assert!(root.iter().any(|part| part == label));
            for candidate in crate::native_preview::ALL_PREVIEW_AGENTS {
                assert_eq!(pinned_release(candidate, digest), (candidate == agent).then_some(label));
                assert_eq!(pinned_release(candidate, "mismatched"), None);
            }
        }
    }

    #[test]
    fn personal_prompt_billing_blocks_unverified_providers_before_send() {
        for agent in [PreviewAgent::Dsh, PreviewAgent::MiniMaxCode, PreviewAgent::CursorAgent] {
            let err = prompt_billing_guard(agent).expect_err("unverified billing must prevent submission");
            assert!(err.contains("计费") && err.contains("未发送"));
        }
        assert!(prompt_billing_guard(PreviewAgent::Antigravity).is_ok());
    }

    #[test]
    fn agy_quota_requires_the_same_personal_grant_even_for_another_trusted_release() {
        let pin = "13582618a5470511c1fdecfb77f725757076785defb807e6803a06413e43f926";
        let previous = "04122726aecd3b9da4511a490d336ef3357a3771a228763305dc5b279cf9d28e";
        let mut grant = OptInEntry {
            enabled: true, mode: "personal".into(), pinned_fingerprint: pin.into(), authorized_at: 1,
        };
        assert_eq!(pinned_release(PreviewAgent::Antigravity, previous), Some("1.6.3"));
        assert!(quota_identity(&grant, pin));
        assert!(!quota_identity(&grant, previous));
        assert!(read_agy_quota_json(&grant, || false).is_err());
        grant.enabled = false;
        assert!(!quota_identity(&grant, pin));
        grant.enabled = true;
        grant.mode = "isolated".into();
        assert!(!quota_identity(&grant, pin));
        grant.mode = "personal".into();
        grant.pinned_fingerprint = "unknown".into();
        assert!(!quota_identity(&grant, "unknown"));
    }

    #[test]
    fn agy_quota_guard_blocks_exhausted_disabled_and_unknown_groups() {
        let sample = json!({
            "status": "SUCCESS",
            "command": {
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "buckets": [
                                {"name": "Weekly Limit Remaining", "remaining_fraction": 0.84, "disabled": false},
                                {"name": "Five Hour Limit Remaining", "remaining_fraction": 0.93, "disabled": false}
                            ]
                        },
                        {
                            "name": "Claude and GPT models",
                            "buckets": [
                                {"name": "Weekly Limit Remaining", "remaining_fraction": 0.0, "disabled": false},
                                {"name": "Five Hour Limit Remaining", "remaining_fraction": 1.0, "disabled": true}
                            ]
                        }
                    ]
                }
            }
        });
        assert!(check_agy_quota_value(&sample, "gemini-4-hydrogen-low").is_ok());
        assert!(check_agy_quota_value(&sample, "claude-opus-5-5-high").is_err());
        assert!(check_agy_quota_value(&sample, "gpt-5-unknown").is_err());
        assert!(check_agy_quota_value(&sample, "mystery-model").is_err());
        assert!(check_agy_quota_value(&json!({"status": "ERROR"}), "gemini-4-neon").is_err());
    }

    #[test]
    fn malformed_quota_cannot_authorize_or_report_a_valid_balance() {
        let group = json!({"name":"Gemini Models","buckets":[{"disabled":false,"remaining_fraction":0.6}]});
        let input = |groups: Value| json!({"status":"SUCCESS","command":{"data":{"groups":groups}}});
        for field in [json!({"disabled":"false","remaining_fraction":0.7}),
            json!({"disabled":null,"remaining_fraction":0.3}), json!({"disabled":false,"remaining_fraction":1.2}),
            json!({"disabled":false,"remaining_fraction":-0.5})] {
            let mut sample = input(json!([group]));
            sample["command"]["data"]["groups"][0]["buckets"][0] = field;
            assert!(check_agy_quota_value(&sample, "gemini-4-neon").is_err());
            assert!(parse_agy_quota_view(&sample).unwrap()["buckets"][0]["remainingPercent"].is_null());
        }
        let mut omitted = input(json!([group]));
        omitted["command"]["data"]["groups"][0]["buckets"][0].as_object_mut().unwrap().remove("disabled");
        assert!(check_agy_quota_value(&omitted, "gemini-4-neon").is_ok());
        assert!(check_agy_quota_value(&input(json!([group, group])), "gemini-4-neon").is_err());
        assert_eq!(parse_agy_quota_view(&input(json!([]))).unwrap()["status"], "unavailable");
    }

    #[test]
    fn opt_in_ledger_defaults_closed_and_persists_atomically() {
        let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let initial = read_opt_in(dir.path());
        assert!(initial.agents.is_empty());
        let mut next = initial;
        next.schema = 1;
        next.agents.insert(
            "antigravity".into(),
            OptInEntry {
                enabled: true,
                mode: "personal".into(),
                pinned_fingerprint: "a".repeat(64),
                authorized_at: 123,
            },
        );
        write_opt_in(dir.path(), &next).unwrap();
        let reloaded = read_opt_in(dir.path());
        assert_eq!(reloaded.agents.get("antigravity").unwrap().mode, "personal");
    }

    #[test]
    fn runtime_status_uses_the_same_valid_preference_as_admission() {
        let data = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let host = MacPersonalAcpHost::new();
        let agent = PreviewAgent::Antigravity;
        for (schema, mode, enabled, accepted) in [
            (1, "personal", true, true),
            (1, "isolated", true, true),
            (1, "personal", false, false),
            (1, "unknown", true, false),
            (2, "personal", true, false),
        ] {
            let entry = OptInEntry {
                enabled,
                mode: mode.into(),
                pinned_fingerprint: "synthetic".into(),
                authorized_at: 17,
            };
            let agents = BTreeMap::from([(agent.key().to_owned(), entry)]);
            write_opt_in(data.path(), &OptInLedger { schema, agents }).unwrap();
            let status = host.status(data.path(), &data.path().join("mac-personal-acp"));
            let row = &status["agents"][agent.key()];
            assert_eq!(opted_in_entry(data.path(), agent).is_some(), accepted);
            assert_eq!(row["enabled"], accepted);
            assert_eq!(row["authorizedAt"].is_u64(), accepted);
            assert_eq!(row["connected"], false);
        }
    }

    #[test]
    fn legacy_direct_owner_marker_blocks_main_host_and_update() {
        use crate::native_preview::{Host, Request};
        let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let data = dir.path();
        let agent = PreviewAgent::CursorAgent;
        let marker = acquire_marker(&data.join("mac-personal-acp"), agent).unwrap();
        let host = Host::new(data.join("native-preview")).with_mac_opt_in_root(data.to_path_buf());
        let snap = host.handle(Request::Status {}, |_| {}).unwrap();
        assert_eq!(snap["agents"][agent.key()]["blocked"], true);
        assert_eq!(snap["agents"][agent.key()]["reason"], super::super::EXIT_UNKNOWN);
        assert!(!host.active_tasks().is_empty());
        assert!(host.handle(Request::Connect { agent }, |_| {}).is_err());
        assert!(marker_exists(&data.join("mac-personal-acp"), agent));
        drop(marker);
    }

    #[test]
    fn mac_preview_host_stays_closed_when_unopted_or_tampered() {
        use crate::native_preview::{Host, Request, ALL_PREVIEW_AGENTS, MAC_PREVIEW_CLOSED};
        let data = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let preview_root = data.path().join("native-preview");
        let host = Host::new(preview_root.clone()).with_mac_opt_in_root(data.path().to_path_buf());

        let snap = host.handle(Request::Status {}, |_| {}).unwrap();
        for agent in ALL_PREVIEW_AGENTS {
            assert_eq!(snap["agents"][agent.key()]["safeToStart"], false);
            assert_eq!(snap["agents"][agent.key()]["blocked"], true);
            assert_eq!(snap["agents"][agent.key()]["reason"], MAC_PREVIEW_CLOSED);
            let err = host
                .handle(Request::Connect { agent }, |_| {})
                .unwrap_err();
            assert!(err.contains(MAC_PREVIEW_CLOSED) || err.contains("macOS"));
        }

        // Write an opt-in entry with a deliberately wrong fingerprint: must fail closed.
        let mut ledger = OptInLedger {
            schema: 1,
            agents: BTreeMap::new(),
        };
        ledger.agents.insert(
            "antigravity".into(),
            OptInEntry {
                enabled: true,
                mode: "personal".into(),
                pinned_fingerprint: "0".repeat(64),
                authorized_at: 1,
            },
        );
        write_opt_in(data.path(), &ledger).unwrap();
        let tampered = host.handle(Request::Status {}, |_| {}).unwrap();
        assert_eq!(tampered["agents"]["antigravity"]["safeToStart"], false);
        assert_eq!(tampered["agents"]["antigravity"]["blocked"], true);
        assert!(host
            .handle(
                Request::Connect {
                    agent: PreviewAgent::Antigravity
                },
                |_| {}
            )
            .is_err());
    }

    #[test]
    fn agy_quota_view_reports_disabled_and_exhausted_groups_honestly() {
        let sample = json!({
            "status": "SUCCESS",
            "command": {
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "buckets": [
                                {"id": "wk", "name": "Weekly", "window": "week", "remaining_fraction": 0.84, "disabled": false}
                            ]
                        },
                        {
                            "name": "Claude and GPT models",
                            "buckets": [
                                {"id": "5h", "name": "Five Hour", "window": "5h", "remaining_fraction": 1.0, "disabled": true}
                            ]
                        }
                    ]
                }
            }
        });
        let view = parse_agy_quota_view(&sample).unwrap();
        assert_eq!(view["status"], "ok");
        assert_eq!(view["buckets"][0]["remainingPercent"].as_f64(), Some(84.0));
        assert_eq!(view["buckets"][1]["disabled"], true);
        // A disabled bucket has no usable reading. Zero is reserved for a
        // measured exhausted balance, never synthesized from disabled=true.
        assert_eq!(view["buckets"][1].get("remainingPercent"), Some(&Value::Null));
        assert_eq!(view["buckets"][1].get("usedPercent"), Some(&Value::Null));
        assert!(check_agy_quota_value(&sample, "claude-opus-5-5-high").is_err());
        assert!(view["detail"].as_str().unwrap().contains("Gemini Models"));
        assert!(view["detail"].as_str().unwrap().contains("已禁用"));
    }

    #[test]
    fn mac_personal_transport_filters_harmless_metadata_and_keeps_usage_update() {
        let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let cwd = dir.path().canonicalize().unwrap();
        let args = [
            "-c",
            concat!(
                "printf '%s\\n' ",
                r#"'{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"available_commands_update","availableCommands":[]}}}' "#,
                r#"'{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"usage_update","used":10,"size":100}}}' "#,
                r#"'{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"OK"}}}}'"#,
            ),
        ];
        let (session, stdin, stdout, stderr) =
            ObserveOnlySession::spawn_interactive(Path::new("/bin/sh"), &args, &[], &cwd).unwrap();
        let observed = MacObservedAcp::attach(session, stdin, stdout, stderr);
        let mut transport = super::super::PreviewTransport::MacPersonal {
            inner: Box::new(observed),
            filtered: true,
            expected_config_echo: None,
        };
        let first = transport.recv(Duration::from_secs(2)).unwrap();
        assert_eq!(
            first.pointer("/params/update/sessionUpdate").and_then(Value::as_str),
            Some("usage_update")
        );
        let second = transport.recv(Duration::from_secs(2)).unwrap();
        assert_eq!(
            second.pointer("/params/update/sessionUpdate").and_then(Value::as_str),
            Some("agent_message_chunk")
        );
        transport.shutdown();
        assert_eq!(transport.mac_personal_exit_confirmed(), Some(true));
    }

    #[test]
    fn mac_personal_before_control_drains_idle_metadata_and_rejects_unsolicited_chunks() {
        let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let cwd = dir.path().canonicalize().unwrap();
        let ok_args = [
            "-c",
            concat!(
                "printf '%s\\n' ",
                r#"'{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"available_commands_update","availableCommands":[]}}}' "#,
                r#"'{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"usage_update","used":0,"size":1048576}}}'; "#,
                "sleep 1",
            ),
        ];
        let (session, stdin, stdout, stderr) =
            ObserveOnlySession::spawn_interactive(Path::new("/bin/sh"), &ok_args, &[], &cwd).unwrap();
        let observed = MacObservedAcp::attach(session, stdin, stdout, stderr);
        let mut transport = super::super::PreviewTransport::MacPersonal {
            inner: Box::new(observed),
            filtered: true,
            expected_config_echo: None,
        };
        std::thread::sleep(Duration::from_millis(120));
        assert!(transport.before_control().is_ok());
        transport.shutdown();
        assert_eq!(transport.mac_personal_exit_confirmed(), Some(true));

        let bad_args = [
            "-c",
            concat!(
                "printf '%s\\n' ",
                r#"'{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"sneaky"}}}}'; "#,
                "sleep 1",
            ),
        ];
        let (session, stdin, stdout, stderr) =
            ObserveOnlySession::spawn_interactive(Path::new("/bin/sh"), &bad_args, &[], &cwd).unwrap();
        let observed = MacObservedAcp::attach(session, stdin, stdout, stderr);
        let mut bad_transport = super::super::PreviewTransport::MacPersonal {
            inner: Box::new(observed),
            filtered: true,
            expected_config_echo: None,
        };
        std::thread::sleep(Duration::from_millis(120));
        assert!(bad_transport.before_control().is_err());
        bad_transport.shutdown();
        assert_eq!(bad_transport.mac_personal_exit_confirmed(), Some(true));
    }

    #[test]
    fn mac_personal_consumes_single_exact_config_echo_and_rejects_drift_or_replay() {
        let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let cwd = dir.path().canonicalize().unwrap();
        let expected_options = json!([{"id":"model","currentValue":"gemini-4-hydrogen"}]);
        let echo_line = json!({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": "s1",
                "update": {
                    "sessionUpdate": "config_option_update",
                    "configOptions": expected_options
                }
            }
        });
        let drift_line = json!({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": "s1",
                "update": {
                    "sessionUpdate": "config_option_update",
                    "configOptions": [{"id":"model","currentValue":"claude-opus-5-5"}]
                }
            }
        });
        let spawn_sh = |script: String| {
            let (session, stdin, stdout, stderr) =
                ObserveOnlySession::spawn_interactive(Path::new("/bin/sh"), &["-c", &script], &[], &cwd).unwrap();
            super::super::PreviewTransport::MacPersonal {
                inner: Box::new(MacObservedAcp::attach(session, stdin, stdout, stderr)),
                filtered: true,
                expected_config_echo: None,
            }
        };

        // 1. Single exact-matching echo is consumed cleanly when armed.
        let mut ok_t = spawn_sh(format!("printf '%s\\n' '{}'; sleep 1", echo_line));
        ok_t.arm_mac_personal_config_echo("s1", expected_options.clone());
        std::thread::sleep(Duration::from_millis(120));
        assert!(ok_t.before_control().is_ok());
        ok_t.shutdown();
        assert_eq!(ok_t.mac_personal_exit_confirmed(), Some(true));

        // 2. Replayed second config_option_update after the first is rejected.
        let mut replay_t = spawn_sh(format!("printf '%s\\n%s\\n' '{}' '{}'; sleep 1", echo_line, echo_line));
        replay_t.arm_mac_personal_config_echo("s1", expected_options.clone());
        std::thread::sleep(Duration::from_millis(120));
        assert!(replay_t.before_control().is_err());
        replay_t.shutdown();
        assert_eq!(replay_t.mac_personal_exit_confirmed(), Some(true));

        // 3. Drifted config_option_update is rejected even when armed.
        let mut drift_t = spawn_sh(format!("printf '%s\\n' '{}'; sleep 1", drift_line));
        drift_t.arm_mac_personal_config_echo("s1", expected_options.clone());
        std::thread::sleep(Duration::from_millis(120));
        assert!(drift_t.before_control().is_err());
        drift_t.shutdown();
        assert_eq!(drift_t.mac_personal_exit_confirmed(), Some(true));

        // 4. Unarmed unsolicited config_option_update is rejected.
        let mut unarmed_t = spawn_sh(format!("printf '%s\\n' '{}'; sleep 1", echo_line));
        std::thread::sleep(Duration::from_millis(120));
        assert!(unarmed_t.before_control().is_err());
        unarmed_t.shutdown();
        assert_eq!(unarmed_t.mac_personal_exit_confirmed(), Some(true));
    }

    #[test]
    #[ignore = "live on-machine probe touching real local agent CLIs"]
    fn live_main_bridge_all_agents() {
        use crate::native_preview::{ExpectedSelection, Host, Request};
        let data = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let preview_root = data.path().join("native-preview");

        let mut ledger = OptInLedger {
            schema: 1,
            agents: BTreeMap::new(),
        };
        for agent in super::super::ALL_PREVIEW_AGENTS {
            let (fp, path) = verify_runtime(agent).unwrap_or_else(|e| panic!("verify {:?}: {e}", agent));
            println!("VERIFIED {:?}: fp={} path={path}", agent, &fp[..16]);
            ledger.agents.insert(
                agent.key().into(),
                OptInEntry {
                    enabled: true,
                    mode: if agent == PreviewAgent::Antigravity { "personal" } else { "isolated" }.into(),
                    pinned_fingerprint: fp,
                    authorized_at: now_secs(),
                },
            );
        }
        write_opt_in(data.path(), &ledger).unwrap();

        let host = Host::new(preview_root.clone())
            .with_no_provider(false)
            .with_mac_opt_in_root(data.path().to_path_buf());

        // 1. Antigravity: Connect -> Quota -> New -> Select(gemini) -> Send -> Disconnect -> Connect -> Resume -> Blocked Claude Send -> Disconnect
        let snap = host.handle(Request::Connect { agent: PreviewAgent::Antigravity }, |_| {}).expect("agy connect");
        assert_eq!(snap["agents"]["antigravity"]["connected"], true);
        let q = host.handle(Request::Quota { agent: PreviewAgent::Antigravity,
            expected_runtime: Some(snap["agents"]["antigravity"]["runtime"].as_str().unwrap().into())
        }, |_| {}).expect("agy quota");
        println!("AGY_QUOTA: {}", q["agents"]["antigravity"]["quota"]["detail"]);

        let created = host.handle(Request::New { agent: PreviewAgent::Antigravity }, |_| {}).expect("agy new");
        let agy_id = created["createdSessionId"].as_str().unwrap().to_string();
        let agy_cfg = created["sessions"].as_array().unwrap().iter()
            .find(|s| s["id"] == agy_id).unwrap()["config"].clone();
        let gemini_model = agy_cfg["models"].as_array().unwrap().iter()
            .find_map(|m| m["value"].as_str().filter(|v| v.starts_with("gemini-")))
            .expect("gemini model").to_string();
        let claude_model = agy_cfg["models"].as_array().unwrap().iter()
            .find_map(|m| m["value"].as_str().filter(|v| v.starts_with("claude-")))
            .map(str::to_string);
        let model_key = agy_cfg["modelConfigId"].as_str().unwrap_or("model").to_string();
        let selected = host.handle(Request::Select {
            agent: PreviewAgent::Antigravity,
            id: agy_id.clone(),
            key: model_key.clone(),
            value: gemini_model.clone(),
        }, |_| {}).expect("agy select gemini");
        let req_id = selected["agents"]["antigravity"]["next"].as_str().unwrap().to_string();
        let effort = selected["sessions"].as_array().unwrap().iter()
            .find(|s| s["id"] == agy_id).unwrap()["effort"].as_str().map(str::to_string);
        let mut deltas = String::new();
        let mut kinds = Vec::new();
        let sent = host.handle_ipc(Request::Send {
            agent: PreviewAgent::Antigravity,
            id: agy_id.clone(),
            request: req_id,
            text: "Reply with exactly OK".into(),
            selection: ExpectedSelection { model: gemini_model.clone(), effort: effort.clone() },
        }, |ev| {
            let k = ev["kind"].as_str().unwrap_or("").to_string();
            if k == "delta" {
                deltas.push_str(ev["payload"].as_str().unwrap_or(""));
            }
            kinds.push(k);
        }).expect("agy send gemini");
        println!("AGY_GEMINI_SEND: model={gemini_model} kinds={kinds:?} text={deltas:?} notSent={}", sent.get("notSent").is_some());
        assert!(sent.get("notSent").is_none(), "expected real send, got {sent}");

        if let Some(c_model) = claude_model {
            let sel_c = host.handle(Request::Select {
                agent: PreviewAgent::Antigravity,
                id: agy_id.clone(),
                key: model_key,
                value: c_model.clone(),
            }, |_| {}).expect("agy select claude");
            let c_req = sel_c["agents"]["antigravity"]["next"].as_str().unwrap().to_string();
            let c_eff = sel_c["sessions"].as_array().unwrap().iter()
                .find(|s| s["id"] == agy_id).unwrap()["effort"].as_str().map(str::to_string);
            let blocked = host.handle_ipc(Request::Send {
                agent: PreviewAgent::Antigravity,
                id: agy_id.clone(),
                request: c_req,
                text: "Should be blocked".into(),
                selection: ExpectedSelection { model: c_model.clone(), effort: c_eff },
            }, |_| {}).expect("blocked receipt");
            println!("AGY_CLAUDE_GUARD: model={c_model} receipt={blocked}");
            assert!(blocked.get("notSent").is_some(), "Claude/GPT 0% group must be blocked!");
        }

        host.handle(Request::Disconnect { agent: PreviewAgent::Antigravity }, |_| {}).expect("agy disconnect 1");
        assert!(!marker_exists(&preview_root, PreviewAgent::Antigravity));
        let reconn = host.handle(Request::Connect { agent: PreviewAgent::Antigravity }, |_| {}).expect("agy reconnect");
        assert_eq!(reconn["agents"]["antigravity"]["connected"], true);
        let resumed = host.handle(Request::Resume { agent: PreviewAgent::Antigravity, id: agy_id }, |_| {});
        println!("AGY_RESUME_RESULT: {resumed:?}");
        host.handle(Request::Disconnect { agent: PreviewAgent::Antigravity }, |_| {}).expect("agy disconnect 2");
        assert!(!marker_exists(&preview_root, PreviewAgent::Antigravity));

        // 2. DSH isolated
        let dsh_conn = host.handle(Request::Connect { agent: PreviewAgent::Dsh }, |_| {}).expect("dsh connect");
        assert_eq!(dsh_conn["agents"]["dsh"]["connected"], true);
        let dsh_new = host.handle(Request::New { agent: PreviewAgent::Dsh }, |_| {}).expect("dsh new");
        let dsh_id = dsh_new["createdSessionId"].as_str().unwrap().to_string();
        host.handle(Request::Disconnect { agent: PreviewAgent::Dsh }, |_| {}).expect("dsh disconnect 1");
        assert!(!marker_exists(&preview_root, PreviewAgent::Dsh));
        host.handle(Request::Connect { agent: PreviewAgent::Dsh }, |_| {}).expect("dsh reconnect");
        let dsh_res = host.handle(Request::Resume { agent: PreviewAgent::Dsh, id: dsh_id }, |_| {});
        println!("DSH_RESUME_RESULT: ok={}", dsh_res.is_ok());
        host.handle(Request::Disconnect { agent: PreviewAgent::Dsh }, |_| {}).expect("dsh disconnect 2");
        assert!(!marker_exists(&preview_root, PreviewAgent::Dsh));

        // 3. MiniMax Code isolated (--profile libravion-iso)
        let mm = host.handle(Request::Connect { agent: PreviewAgent::MiniMaxCode }, |_| {}).expect("minimax connect");
        println!("MINIMAX_STATE: connected={} authState={}", mm["agents"]["minimax-code"]["connected"], mm["agents"]["minimax-code"]["authState"]);
        host.handle(Request::Disconnect { agent: PreviewAgent::MiniMaxCode }, |_| {}).expect("minimax disconnect");
        assert!(!marker_exists(&preview_root, PreviewAgent::MiniMaxCode));

        // 4. Cursor Agent
        let cur = host.handle(Request::Connect { agent: PreviewAgent::CursorAgent }, |_| {}).expect("cursor connect");
        println!(
            "CURSOR_STATE: connected={} authState={} list={} resume={} verifiedProduct={}",
            cur["agents"]["cursor-agent"]["connected"],
            cur["agents"]["cursor-agent"]["authState"],
            cur["agents"]["cursor-agent"]["hello"]["sessionList"],
            cur["agents"]["cursor-agent"]["hello"]["sessionResume"],
            cur["agents"]["cursor-agent"]["install"]["verifiedProduct"],
        );
        host.handle(Request::Disconnect { agent: PreviewAgent::CursorAgent }, |_| {}).expect("cursor disconnect");
        assert!(!marker_exists(&preview_root, PreviewAgent::CursorAgent));
    }

    #[test]
    #[ignore = "live on-machine probe touching MiniMax isolated profile and Cursor CLI"]
    fn live_main_bridge_minimax_and_cursor() {
        use crate::native_preview::{Host, Request};
        let data = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let preview_root = data.path().join("native-preview");
        let mut ledger = OptInLedger {
            schema: 1,
            agents: BTreeMap::new(),
        };
        for agent in [PreviewAgent::MiniMaxCode, PreviewAgent::CursorAgent] {
            let (fp, path) = verify_runtime(agent).unwrap_or_else(|e| panic!("verify {:?}: {e}", agent));
            println!("VERIFIED {:?}: fp={} path={path}", agent, &fp[..16]);
            ledger.agents.insert(
                agent.key().into(),
                OptInEntry {
                    enabled: true,
                    mode: "isolated".into(),
                    pinned_fingerprint: fp,
                    authorized_at: now_secs(),
                },
            );
        }
        write_opt_in(data.path(), &ledger).unwrap();
        let host = Host::new(preview_root.clone())
            .with_no_provider(false)
            .with_mac_opt_in_root(data.path().to_path_buf());

        let mm = host.handle(Request::Connect { agent: PreviewAgent::MiniMaxCode }, |_| {}).expect("minimax connect");
        println!(
            "MINIMAX_STATE: connected={} authState={} sessionList={} sessionResume={}",
            mm["agents"]["minimax-code"]["connected"],
            mm["agents"]["minimax-code"]["authState"],
            mm["agents"]["minimax-code"]["hello"]["sessionList"],
            mm["agents"]["minimax-code"]["hello"]["sessionResume"],
        );
        host.handle(Request::Disconnect { agent: PreviewAgent::MiniMaxCode }, |_| {}).expect("minimax disconnect");
        assert!(!marker_exists(&preview_root, PreviewAgent::MiniMaxCode));

        let cur = host.handle(Request::Connect { agent: PreviewAgent::CursorAgent }, |_| {}).expect("cursor connect");
        println!(
            "CURSOR_STATE: connected={} authState={} protocol={} list={} resume={} verifiedProduct={}",
            cur["agents"]["cursor-agent"]["connected"],
            cur["agents"]["cursor-agent"]["authState"],
            cur["agents"]["cursor-agent"]["hello"]["protocolVersion"],
            cur["agents"]["cursor-agent"]["hello"]["sessionList"],
            cur["agents"]["cursor-agent"]["hello"]["sessionResume"],
            cur["agents"]["cursor-agent"]["install"]["verifiedProduct"],
        );
        host.handle(Request::Disconnect { agent: PreviewAgent::CursorAgent }, |_| {}).expect("cursor disconnect");
        assert!(!marker_exists(&preview_root, PreviewAgent::CursorAgent));
    }
}

#[cfg(test)]
impl super::Host {
    pub(crate) fn check_relay_subscription(&self, model: &str) -> Result<()> {
        let inner = self.inner.lock().map_err(|_| "Unavailable ACP registry")?;
        let connection = inner.connections.get(PreviewAgent::Antigravity.key())
            .ok_or("Missing subscription connection")?;
        check_agy_quota_value(&self.personal_quota(connection)?, model)?;
        Ok(())
    }
}

#[cfg(test)]
pub(crate) fn relay_test_host(root: &Path) -> Result<super::Host> {
    // The isolated session book must not manufacture a personal opt-in.
    // Use the same saved consent and runtime pin as the installed client.
    let agent = PreviewAgent::Antigravity;
    let installed = mac_desktop::root().ok_or("Missing authorized profile")?;
    let entry = opted_in_entry(installed, agent).ok_or("Antigravity is not enabled")?;
    let (pinned, _) = verify_runtime(agent)?;
    if entry.mode != "personal" {
        return Err("Antigravity personal-mode consent is missing".into());
    }
    if entry.pinned_fingerprint != pinned {
        return Err("Antigravity binary changed. Reverify in Agent & Accounts before any turn.".into());
    }
    if marker_exists(&installed.join("mac-personal-acp"), agent)
        || marker_exists(&installed.join("workspace-v1/native-preview"), agent)
        || super::mac_antigravity::exit_marker_exists(&installed.join("workspace-v1/native-preview"))
    {
        return Err("Antigravity has unresolved process ownership".into());
    }
    Ok(super::Host::new(root.join("native-preview")))
}

#[cfg(test)]
#[test]
fn unreadable_authorization_is_not_a_missing_ledger() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let path = opt_in_path(dir.path());
    let target = dir.path().join("original");
    fs::write(&target, b"fixture").unwrap();
    symlink(&target, &path).unwrap();
    assert_eq!(read_opt_in(dir.path()).schema, 0);
    let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
    let path = opt_in_path(dir.path());
    fs::write(&path, b"fixture").unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0)).unwrap();
    let schema = read_opt_in(dir.path()).schema;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(schema, 0);
}

#[cfg(test)]
#[test]
#[ignore = "Requires live local Google-signed agy 1.6.7 and existing Gemini OAuth subscription"]
fn live_agy_1_6_7_gemini_end_to_end_validation() {
    use crate::native_preview::{Host, Request};
    use std::sync::{Arc, Mutex};

    let req = |v: Value| serde_json::from_value::<Request>(v).expect("valid Request JSON");
    let temp = tempfile::tempdir_in(Path::new("/private/tmp").canonicalize().unwrap()).unwrap();
    let data_root = temp.path().join("data");
    let preview_root = temp.path().join("native-preview");
    fs::create_dir_all(&data_root).unwrap();

    // 1. Auto-discovery & official publisher verification.
    let (digest, path_label) = verify_runtime(PreviewAgent::Antigravity).expect("verify agy 1.6.7");
    assert_eq!(digest, "dc6d00ab3927a299eb2acaab8495966a5546b2b03301f11f4ef174e44ce16aa5");
    println!("CHECK 1 PASS: verified agy 1.6.7 at {path_label} ({}...)", &digest[..16]);

    // 2. Stale 1.6.6 binding must fail closed.
    let stale_ledger = OptInLedger {
        schema: 1,
        agents: BTreeMap::from([(
            "antigravity".into(),
            OptInEntry {
                enabled: true,
                mode: "personal".into(),
                pinned_fingerprint: "af5cb9c6a6a336a42dbaa3333a123dafc7f2bfc2403c030a88a95295007057fc".into(),
                authorized_at: now_secs(),
            },
        )]),
    };
    write_opt_in(&data_root, &stale_ledger).unwrap();
    let host = Host::new(preview_root.clone()).with_mac_opt_in_root(data_root.clone());
    assert!(
        host.handle(req(json!({"op":"connect","agent":"antigravity"})), |_| {}).is_err(),
        "stale 1.6.6 binding must be rejected"
    );
    assert!(host.close());
    println!("CHECK 2 PASS: stale 1.6.6 binding rejected");

    // 3. Re-bind to verified 1.6.7 & connect.
    let fresh_entry = OptInEntry {
        enabled: true,
        mode: "personal".into(),
        pinned_fingerprint: digest.clone(),
        authorized_at: now_secs(),
    };
    let fresh_ledger = OptInLedger {
        schema: 1,
        agents: BTreeMap::from([("antigravity".into(), fresh_entry.clone())]),
    };
    write_opt_in(&data_root, &fresh_ledger).unwrap();
    let host = Host::new(preview_root.clone()).with_mac_opt_in_root(data_root.clone());
    let connected = host
        .handle(req(json!({"op":"connect","agent":"antigravity"})), |_| {})
        .expect("connect agy 1.6.7");
    let agy_state = &connected["agents"]["antigravity"];
    assert_eq!(agy_state["connected"], true);
    let agy_version = agy_state["version"].as_str().expect("non-null agy version");
    assert!(!agy_version.is_empty() && agy_version != "unknown", "unexpected version: {agy_version}");
    println!("CHECK 3 PASS: rebound & connected, version={agy_version}");

    // 4. Quota guard check BEFORE any prompt send (must allow Gemini, block Claude Opus 5.5).
    let usage = read_agy_quota_json(&fresh_entry, || true).expect("read agy usage");
    let gemini_quota = check_agy_quota_value(&usage, "gemini-4-hydrogen").expect("gemini quota allowed");
    let claude_err = check_agy_quota_value(&usage, "claude-opus-5-5").expect_err("claude 0% must block");
    println!("CHECK 4 PASS: quota guard OK | gemini={gemini_quota} | claude_blocked={claude_err}");

    // 5. Open session, inspect dynamic models/efforts/modes, select cheapest Gemini + low effort.
    let opened = host
        .handle(req(json!({"op":"new","agent":"antigravity"})), |_| {})
        .expect("new session");
    let sid = opened["sessions"]
        .as_array()
        .and_then(|arr| arr.last())
        .and_then(|s| s["id"].as_str())
        .expect("session id")
        .to_owned();
    let catalog = &opened["agents"]["antigravity"]["catalog"];
    let models = catalog["models"].as_array().expect("models");
    let chosen_model = models
        .iter()
        .find_map(|m| m["value"].as_str().filter(|v| *v == "gemini-4-hydrogen"))
        .or_else(|| models.iter().find_map(|m| m["value"].as_str().filter(|v| *v == "gemini-4-neon")))
        .expect("gemini model")
        .to_owned();
    let has_modes = catalog["modes"].as_array().is_some_and(|m| !m.is_empty());
    let has_claude = models.iter().any(|m| m["value"].as_str() == Some("claude-opus-5-5"));
    assert!(has_claude, "expected claude-opus-5-5 in dynamic model catalog");
    assert!(has_modes, "expected native modes in dynamic catalog");
    let sel_m = host
        .handle(req(json!({"op":"select","agent":"antigravity","id":sid,"key":"model","value":chosen_model})), |_| {})
        .expect("select model");
    let effort_key = sel_m["sessions"]
        .as_array()
        .and_then(|arr| arr.iter().find(|s| s["id"] == sid))
        .and_then(|s| s["config"]["effortConfigId"].as_str())
        .unwrap_or("thought_level")
        .to_owned();
    let _ = host
        .handle(req(json!({"op":"select","agent":"antigravity","id":sid,"key":effort_key,"value":"low"})), |_| {})
        .expect("select low effort");
    let status = host.handle(req(json!({"op":"status"})), |_| {}).unwrap();
    let next1 = status["agents"]["antigravity"]["next"].as_str().expect("next request id").to_owned();
    let modes_summary: Vec<&str> = catalog["modes"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|m| m["value"].as_str())
        .collect();
    println!("CHECK 5 PASS: session={sid} model={chosen_model} effort=low modes={modes_summary:?} models_count={}", models.len());

    // 6. Real Turn 1 with streaming capture.
    let stream_events = Arc::new(Mutex::new(Vec::<Value>::new()));
    let cap = stream_events.clone();
    let turn1 = host
        .handle(
            req(json!({
                "op":"send","agent":"antigravity","id":sid,"request":next1,
                "text":"Reply with only the exact token LIBRAVION_LIVE_OK_731 and nothing else.",
                "selection":{"model":chosen_model,"effort":"low"}
            })),
            |ev| cap.lock().unwrap().push(ev),
        )
        .expect("turn 1 send");
    let t1_turn = turn1["sessions"]
        .as_array()
        .and_then(|arr| arr.iter().find(|s| s["id"] == sid))
        .and_then(|s| s["history"].as_array())
        .and_then(|ts| ts.last());
    let t1_text = t1_turn
        .and_then(|t| t["outcome"]["text"].as_str())
        .unwrap_or("");
    let t1_stop = t1_turn
        .and_then(|t| t["outcome"]["stopReason"].as_str())
        .unwrap_or("");
    let t1_state = t1_turn
        .and_then(|t| t["state"].as_str())
        .unwrap_or("");
    let captured = stream_events.lock().unwrap();
    let stream_count = captured.len();
    let stream_kinds: Vec<String> = captured
        .iter()
        .map(|ev| ev["kind"].as_str().unwrap_or("?").to_owned())
        .collect();
    let has_reasoning_activity = captured.iter().any(|ev| ev.get("reasoningChunks").is_some());
    drop(captured);
    assert!(
        t1_text.contains("LIBRAVION_LIVE_OK_731"),
        "unexpected turn1 state={t1_state:?} stop={t1_stop:?} reply={t1_text:?} stream_kinds={stream_kinds:?}"
    );
    println!("CHECK 6 PASS: turn1 state={t1_state} stop={t1_stop} streaming_events={stream_count} reasoning_activity={has_reasoning_activity} kinds={stream_kinds:?} reply={t1_text:?}");

    // 7. Same-session continuous Turn 2.
    let next2 = turn1["agents"]["antigravity"]["next"].as_str().expect("next2 request id").to_owned();
    let turn2 = host
        .handle(
            req(json!({
                "op":"send","agent":"antigravity","id":sid,"request":next2,
                "text":"Repeat only the exact token you just sent.",
                "selection":{"model":chosen_model,"effort":"low"}
            })),
            |_| {},
        )
        .expect("turn 2 send");
    let t2_turn = turn2["sessions"]
        .as_array()
        .and_then(|arr| arr.iter().find(|s| s["id"] == sid))
        .and_then(|s| s["history"].as_array())
        .and_then(|ts| ts.last());
    let t2_text = t2_turn
        .and_then(|t| t["outcome"]["text"].as_str())
        .unwrap_or("");
    let t2_stop = t2_turn
        .and_then(|t| t["outcome"]["stopReason"].as_str())
        .unwrap_or("");
    assert!(t2_text.contains("LIBRAVION_LIVE_OK_731"), "unexpected turn2 stop={t2_stop:?} reply={t2_text:?}");
    println!("CHECK 7 PASS: turn2 stop={t2_stop} reply={t2_text:?}");

    // 8. Disconnect, verify clean exit, reopen fresh Host and verify saved history.
    let disc = host
        .handle(req(json!({"op":"disconnect","agent":"antigravity"})), |_| {})
        .expect("disconnect");
    assert_eq!(disc["agents"]["antigravity"]["connected"], false);
    assert!(host.close());
    assert!(!marker_exists(&preview_root, PreviewAgent::Antigravity));
    drop(host);

    let reopened_host = Host::new(preview_root.clone()).with_mac_opt_in_root(data_root.clone());
    let reopened = reopened_host.handle(req(json!({"op":"status"})), |_| {}).unwrap();
    let saved_turns = reopened["sessions"]
        .as_array()
        .and_then(|arr| arr.iter().find(|s| s["id"] == sid))
        .and_then(|s| s["history"].as_array())
        .cloned()
        .unwrap_or_default();
    assert_eq!(saved_turns.len(), 2, "expected 2 persisted turns after reopen");
    println!("CHECK 8 PASS: reopened fresh Host, persisted_turns={}", saved_turns.len());

    // 9A. Pre-dispatch cancel during synchronous quota preflight (must NOT send prompt or write history).
    let rc = reopened_host
        .handle(req(json!({"op":"connect","agent":"antigravity"})), |_| {})
        .expect("reconnect");
    let _ = rc;
    let new_sid = reopened_host
        .handle(req(json!({"op":"new","agent":"antigravity"})), |_| {})
        .expect("new cancel session")["sessions"]
        .as_array()
        .and_then(|arr| arr.last())
        .and_then(|s| s["id"].as_str())
        .unwrap()
        .to_owned();
    let _ = reopened_host.handle(req(json!({"op":"select","agent":"antigravity","id":new_sid,"key":"model","value":chosen_model})), |_| {}).unwrap();
    let _ = reopened_host.handle(req(json!({"op":"select","agent":"antigravity","id":new_sid,"key":effort_key,"value":"low"})), |_| {}).unwrap();
    let next_pre = reopened_host.handle(req(json!({"op":"status"})), |_| {}).unwrap()["agents"]["antigravity"]["next"].as_str().unwrap().to_owned();
    let host_arc = Arc::new(reopened_host);
    let pre_sender = host_arc.clone();
    let pre_sid = new_sid.clone();
    let pre_req = next_pre.clone();
    let pre_model = chosen_model.clone();
    let pre_worker = std::thread::spawn(move || {
        pre_sender.handle_ipc(
            serde_json::from_value::<Request>(json!({
                "op":"send","agent":"antigravity","id":pre_sid,"request":pre_req,
                "text":"PREFLIGHT_CANCEL_MUST_NOT_DISPATCH",
                "selection":{"model":pre_model,"effort":"low"}
            })).unwrap(),
            |_| {},
        )
    });
    std::thread::sleep(Duration::from_millis(120));
    let pre_cancel = host_arc.handle(req(json!({"op":"cancel","agent":"antigravity","id":new_sid,"request":next_pre})), |_| {});
    let pre_send = pre_worker.join().unwrap();
    let pre_receipt_ok = pre_send.as_ref().ok().is_some_and(|v| v.get("notSent").is_some())
        || pre_send.as_ref().err().is_some_and(|e| e.contains("已取消"));
    let pre_history_len = host_arc.handle(req(json!({"op":"status"})), |_| {}).unwrap()["sessions"]
        .as_array()
        .and_then(|arr| arr.iter().find(|s| s["id"] == new_sid))
        .and_then(|s| s["history"].as_array())
        .map(|h| h.len())
        .unwrap_or(99);
    assert!(pre_cancel.is_ok(), "CHECK 9A cancel RPC failed: {pre_cancel:?}");
    assert!(pre_receipt_ok, "CHECK 9A expected notSent/cancelled receipt, got: {pre_send:?}");
    assert_eq!(pre_history_len, 0, "CHECK 9A must not persist or dispatch cancelled preflight turn");
    println!("CHECK 9A PASS: preflight cancel ok, receipt=notSent, history_len=0");

    // 9B. Real in-flight provider cancel after "registered" event.
    let next3 = host_arc.handle(req(json!({"op":"status"})), |_| {}).unwrap()["agents"]["antigravity"]["next"].as_str().unwrap().to_owned();
    let (reg_tx, reg_rx) = std::sync::mpsc::channel::<String>();
    let sender = host_arc.clone();
    let sid_c = new_sid.clone();
    let req_c = next3.clone();
    let model_c = chosen_model.clone();
    let worker = std::thread::spawn(move || {
        sender.handle(
            serde_json::from_value::<Request>(json!({
                "op":"send","agent":"antigravity","id":sid_c,"request":req_c,
                "text":"Count slowly from 1 to 100, writing one number per line with a short word after each number.",
                "selection":{"model":model_c,"effort":"low"}
            })).unwrap(),
            |ev| {
                if let Some(k) = ev["kind"].as_str() {
                    let _ = reg_tx.send(k.to_owned());
                }
            },
        )
    });
    let mut saw_registered = false;
    while let Ok(k) = reg_rx.recv_timeout(Duration::from_secs(15)) {
        if k == "registered" {
            saw_registered = true;
            break;
        }
    }
    assert!(saw_registered, "CHECK 9B did not observe registered event before cancel");
    std::thread::sleep(Duration::from_millis(300));
    let cancel_res = host_arc.handle(req(json!({"op":"cancel","agent":"antigravity","id":new_sid,"request":next3})), |_| {});
    let dup_cancel = host_arc.handle(req(json!({"op":"cancel","agent":"antigravity","id":new_sid,"request":next3})), |_| {});
    let send_res = worker.join().unwrap();
    let cancel_outcome = send_res.as_ref().ok().and_then(|v| {
        v["sessions"]
            .as_array()
            .and_then(|arr| arr.iter().find(|s| s["id"] == new_sid))
            .and_then(|s| s["history"].as_array())
            .and_then(|ts| ts.last())
            .map(|t| (
                t["state"].as_str().unwrap_or("").to_owned(),
                t["cancelRegistered"].as_bool().unwrap_or(false),
                t["outcome"]["stopReason"].as_str().unwrap_or("").to_owned(),
            ))
    });
    assert!(cancel_res.is_ok(), "CHECK 9B in-flight cancel RPC failed: {cancel_res:?}");
    assert!(dup_cancel.is_err(), "CHECK 9B duplicate cancel must be rejected");
    println!("CHECK 9B PASS: cancel_rpc_ok=true dup_rejected=true send_ok={} outcome={cancel_outcome:?}", send_res.is_ok());
    let _ = host_arc.handle(req(json!({"op":"disconnect","agent":"antigravity"})), |_| {});
    assert!(host_arc.close());
    assert!(!marker_exists(&preview_root, PreviewAgent::Antigravity));
    println!("CHECK 9C PASS: clean disconnect after cancel, no orphan exit marker");
}

#[cfg(test)]
#[test]
#[ignore = "Requires live local Google-signed agy 1.6.7 and existing Gemini OAuth subscription"]
fn live_agy_1_6_7_cancel_9a_9b_only() {
    use crate::native_preview::{Host, Request};
    use std::sync::Arc;

    let req = |v: Value| serde_json::from_value::<Request>(v).expect("valid Request JSON");
    let temp = tempfile::tempdir_in(Path::new("/private/tmp").canonicalize().unwrap()).unwrap();
    let data_root = temp.path().join("data");
    let preview_root = temp.path().join("native-preview");
    fs::create_dir_all(&data_root).unwrap();

    let (digest, _) = verify_runtime(PreviewAgent::Antigravity).expect("verify agy 1.6.7");
    let fresh_entry = OptInEntry {
        enabled: true,
        mode: "personal".into(),
        pinned_fingerprint: digest,
        authorized_at: now_secs(),
    };
    write_opt_in(&data_root, &OptInLedger {
        schema: 1,
        agents: BTreeMap::from([("antigravity".into(), fresh_entry)]),
    }).unwrap();

    let host_arc = Arc::new(Host::new(preview_root.clone()).with_mac_opt_in_root(data_root));
    let connected = host_arc.handle(req(json!({"op":"connect","agent":"antigravity"})), |_| {}).expect("connect");
    let version = connected["agents"]["antigravity"]["version"].as_str().expect("version");
    assert!(!version.is_empty() && version != "unknown");
    let opened = host_arc.handle(req(json!({"op":"new","agent":"antigravity"})), |_| {}).expect("new");
    let sid = opened["sessions"].as_array().and_then(|a| a.last()).and_then(|s| s["id"].as_str()).unwrap().to_owned();
    let chosen_model = opened["agents"]["antigravity"]["catalog"]["models"].as_array().unwrap()
        .iter().find_map(|m| m["value"].as_str().filter(|v| *v == "gemini-4-hydrogen"))
        .unwrap_or("gemini-4-hydrogen").to_owned();
    let sel_m = host_arc.handle(req(json!({"op":"select","agent":"antigravity","id":sid,"key":"model","value":chosen_model})), |_| {}).unwrap();
    let effort_key = sel_m["sessions"].as_array().and_then(|a| a.iter().find(|s| s["id"] == sid))
        .and_then(|s| s["config"]["effortConfigId"].as_str()).unwrap_or("thought_level").to_owned();
    let _ = host_arc.handle(req(json!({"op":"select","agent":"antigravity","id":sid,"key":effort_key,"value":"low"})), |_| {}).unwrap();

    // 9A: cancel immediately during consent/codesign/quota preflight.
    let next_pre = host_arc.handle(req(json!({"op":"status"})), |_| {}).unwrap()["agents"]["antigravity"]["next"].as_str().unwrap().to_owned();
    let pre_sender = host_arc.clone();
    let pre_sid = sid.clone();
    let pre_req = next_pre.clone();
    let pre_model = chosen_model.clone();
    let pre_worker = std::thread::spawn(move || {
        pre_sender.handle_ipc(
            serde_json::from_value::<Request>(json!({
                "op":"send","agent":"antigravity","id":pre_sid,"request":pre_req,
                "text":"PREFLIGHT_CANCEL_MUST_NOT_DISPATCH",
                "selection":{"model":pre_model,"effort":"low"}
            })).unwrap(),
            |_| {},
        )
    });
    std::thread::sleep(Duration::from_millis(120));
    let pre_cancel = host_arc.handle(req(json!({"op":"cancel","agent":"antigravity","id":sid,"request":next_pre})), |_| {});
    let pre_send = pre_worker.join().unwrap();
    let pre_receipt_ok = pre_send.as_ref().ok().is_some_and(|v| v.get("notSent").is_some())
        || pre_send.as_ref().err().is_some_and(|e| e.contains("已取消"));
    let pre_history_len = host_arc.handle(req(json!({"op":"status"})), |_| {}).unwrap()["sessions"]
        .as_array().and_then(|a| a.iter().find(|s| s["id"] == sid))
        .and_then(|s| s["history"].as_array()).map(|h| h.len()).unwrap_or(99);
    assert!(pre_cancel.is_ok(), "CHECK 9A cancel RPC failed: {pre_cancel:?}");
    assert!(pre_receipt_ok, "CHECK 9A unexpected receipt: {pre_send:?}");
    assert_eq!(pre_history_len, 0, "CHECK 9A must not persist or dispatch cancelled preflight turn");
    println!("CHECK 9A PASS: version={version} cancel_rpc_ok=true receipt=notSent history_len=0");

    // 9B: real in-flight provider cancel after "registered".
    let next3 = host_arc.handle(req(json!({"op":"status"})), |_| {}).unwrap()["agents"]["antigravity"]["next"].as_str().unwrap().to_owned();
    let (reg_tx, reg_rx) = std::sync::mpsc::channel::<String>();
    let sender = host_arc.clone();
    let sid_c = sid.clone();
    let req_c = next3.clone();
    let model_c = chosen_model.clone();
    let worker = std::thread::spawn(move || {
        sender.handle(
            serde_json::from_value::<Request>(json!({
                "op":"send","agent":"antigravity","id":sid_c,"request":req_c,
                "text":"Count slowly from 1 to 100, writing one number per line with a short word after each number.",
                "selection":{"model":model_c,"effort":"low"}
            })).unwrap(),
            |ev| {
                if let Some(k) = ev["kind"].as_str() {
                    let _ = reg_tx.send(k.to_owned());
                }
            },
        )
    });
    let mut saw_registered = false;
    while let Ok(k) = reg_rx.recv_timeout(Duration::from_secs(30)) {
        if k == "registered" {
            saw_registered = true;
            break;
        }
    }
    assert!(saw_registered, "CHECK 9B did not observe registered event");
    std::thread::sleep(Duration::from_millis(300));
    let cancel_res = host_arc.handle(req(json!({"op":"cancel","agent":"antigravity","id":sid,"request":next3})), |_| {});
    let dup_cancel = host_arc.handle(req(json!({"op":"cancel","agent":"antigravity","id":sid,"request":next3})), |_| {});
    let send_res = worker.join().unwrap();
    let cancel_outcome = send_res.as_ref().ok().and_then(|v| {
        v["sessions"].as_array().and_then(|a| a.iter().find(|s| s["id"] == sid))
            .and_then(|s| s["history"].as_array()).and_then(|ts| ts.last())
            .map(|t| (
                t["state"].as_str().unwrap_or("").to_owned(),
                t["cancelRegistered"].as_bool().unwrap_or(false),
                t["outcome"]["stopReason"].as_str().unwrap_or("").to_owned(),
                t["outcome"]["businessResult"].as_str().unwrap_or("").to_owned(),
                t["outcome"]["stopConfirmed"].as_bool().unwrap_or(false),
            ))
    });
    assert!(cancel_res.is_ok(), "CHECK 9B cancel RPC failed: {cancel_res:?}");
    assert!(dup_cancel.is_err(), "CHECK 9B duplicate cancel must fail");
    println!("CHECK 9B PASS: cancel_rpc_ok=true dup_rejected=true send_ok={} outcome={cancel_outcome:?}", send_res.is_ok());

    let _ = host_arc.handle(req(json!({"op":"disconnect","agent":"antigravity"})), |_| {});
    assert!(host_arc.close());
    assert!(!marker_exists(&preview_root, PreviewAgent::Antigravity));
    println!("CHECK 9C PASS: clean disconnect after cancel, no orphan exit marker");
}
