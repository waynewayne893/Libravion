//! Windows runtime discovery and isolated session helpers.
//!
//! Read-only inventory of existing Codex / DSH / Antigravity / MiniMax /
//! Grok Build install locations. Connection, recovery and process ownership
//! stay on the existing native Registry and native_preview Host. This module
//! never starts a provider, never reads credentials, and never writes the
//! update trust chain.
//!
//! Mainline wiring (shared `main.rs`, Windows only):
//! `desktop_environment` currently returns `Null` off macOS. Replace that
//! arm with `windows_runtime::snapshot(&windows_runtime::IsolatedRoots::from_env()?)`.
//! Do not change `native_preview/mod.rs` for this inventory.

#![allow(dead_code)]

use crate::agent_adapter::dsh_acp::DshInstallProbe;
use crate::native_preview::{
    agy_command_path_in, mcode_command_in, probe_cursor_install_in, CursorCliKind, Host,
    PreviewAgent,
};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

const NPM_CODEX: &str = concat!(
    "node_modules/@openai/codex/node_modules/@openai/",
    "codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
);

#[derive(Clone, Debug)]
pub(crate) struct IsolatedRoots {
    pub local_app_data: PathBuf,
    pub user_profile: PathBuf,
    pub data_root: PathBuf,
    pub path_dirs: Vec<PathBuf>,
    pub explicit_codex: Option<PathBuf>,
    pub dsh_root: Option<PathBuf>,
}

impl IsolatedRoots {
    pub(crate) fn from_env() -> Result<Self, String> {
        let local = std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .ok_or_else(|| "LOCALAPPDATA 未设置".to_string())?;
        let profile = std::env::var_os("USERPROFILE")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .ok_or_else(|| "USERPROFILE 未设置".to_string())?;
        let data_root = std::env::var_os("LIBRAVION_DATA_ROOT")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| local.join(crate::app_data::DATA_DIR_NAME));
        let path_dirs = std::env::var_os("PATH")
            .map(|paths| std::env::split_paths(&paths).collect())
            .unwrap_or_default();
        Ok(Self {
            local_app_data: local,
            user_profile: profile,
            data_root,
            path_dirs,
            explicit_codex: std::env::var_os("LIBRAVION_CODEX_EXE").map(PathBuf::from),
            dsh_root: std::env::var_os("LIBRAVION_DSH_ROOT").map(PathBuf::from),
        })
    }

    #[cfg(test)]
    pub(crate) fn isolated(base: &Path) -> Self {
        Self {
            local_app_data: base.join("Local AppData"),
            user_profile: base.join("用户 Profile"),
            data_root: base.join("Libravion 隔离 数据"),
            path_dirs: vec![base.join("Program Files").join("nodejs")],
            explicit_codex: None,
            dsh_root: None,
        }
    }
}

fn is_reparse(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    use std::os::windows::fs::MetadataExt;
    meta.file_attributes() & 0x400 != 0
}

fn usable_file(path: &Path) -> bool {
    if is_reparse(path) {
        return false;
    }
    fs::metadata(path)
        .map(|meta| meta.is_file() && meta.len() > 0)
        .unwrap_or(false)
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Same admission rule as `Registry::discover` on Windows: absolute, present,
/// named `codex.exe`. Multiple leftover desktop installs stay undiscovered.
pub(crate) fn discover_codex(roots: &IsolatedRoots) -> Option<PathBuf> {
    if let Some(explicit) = &roots.explicit_codex {
        return (explicit.is_absolute()
            && usable_file(explicit)
            && explicit.file_name().is_some_and(|name| name == "codex.exe"))
        .then(|| explicit.clone());
    }
    desktop_codex(&roots.local_app_data).or_else(|| {
        roots
            .path_dirs
            .iter()
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(NPM_CODEX))
            .find(|path| usable_file(path) && path.file_name().is_some_and(|name| name == "codex.exe"))
    })
}

fn desktop_codex(local_app_data: &Path) -> Option<PathBuf> {
    let root = local_app_data.join("OpenAI").join("Codex").join("bin");
    if !root.is_absolute() {
        return None;
    }
    let mut choices = fs::read_dir(root)
        .ok()?
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.path().join("codex.exe"))
        .filter(|path| usable_file(path));
    let exe = choices.next()?;
    choices.next().is_none().then_some(exe)
}

fn dsh_probe(roots: &IsolatedRoots) -> DshInstallProbe {
    if let Some(root) = &roots.dsh_root {
        return DshInstallProbe::probe_root(root);
    }
    let root = roots
        .local_app_data
        .join("Programs")
        .join("DeepSeek Harness")
        .join("resources")
        .join("app.asar")
        .join("dsh");
    DshInstallProbe::probe_root(&root)
}

fn grok_dirs(roots: &IsolatedRoots) -> Vec<PathBuf> {
    let mut dirs = roots.path_dirs.clone();
    dirs.push(roots.user_profile.join(".grok").join("bin"));
    dirs.push(roots.user_profile.join(".local").join("bin"));
    dirs.push(roots.local_app_data.join("grok"));
    dirs.push(roots.local_app_data.join("Programs").join("grok"));
    dirs
}

fn cursor_dirs(roots: &IsolatedRoots) -> Vec<PathBuf> {
    let mut dirs = roots.path_dirs.clone();
    dirs.push(roots.user_profile.join(".local").join("bin"));
    dirs.push(roots.local_app_data.join("cursor-agent"));
    dirs.push(roots.local_app_data.join("Programs").join("cursor-agent"));
    dirs
}

fn dedicated_agent_dirs(roots: &IsolatedRoots) -> Vec<PathBuf> {
    vec![
        roots.local_app_data.join("cursor-agent"),
        roots.local_app_data.join("Programs").join("cursor-agent"),
    ]
}

fn agent_view(available: bool, path: Option<String>, reason: Option<String>) -> Value {
    json!({
        "available": available,
        "path": path,
        "reason": reason,
        "startsProcess": false,
    })
}

/// Read-only Windows inventory. Discovery never launches a CLI.
pub(crate) fn snapshot(roots: &IsolatedRoots) -> Value {
    let (codex_path, codex_reason) = match discover_codex(roots) {
        Some(path) => (Some(display(&path)), None),
        None => (None, Some("未找到唯一可用的 Windows Codex 运行时".into())),
    };
    let dsh = dsh_probe(roots);
    let dsh_ready = dsh.installed
        && dsh
            .executable_path
            .as_deref()
            .is_some_and(|path| usable_file(Path::new(path)))
        && dsh
            .cli_path
            .as_deref()
            .is_some_and(|path| usable_file(Path::new(path)));
    let agy = agy_command_path_in(&roots.local_app_data);
    let mcode = mcode_command_in(&roots.local_app_data);
    let grok = probe_cursor_install_in(
        &grok_dirs(roots),
        &cursor_dirs(roots),
        &dedicated_agent_dirs(roots),
        &[],
    );
    json!({
        "platform": "windows",
        "offline": crate::provider_stats::no_provider_mode(),
        "dataRoot": display(&roots.data_root),
        "previewRoot": display(&roots.data_root.join("native-preview")),
        "codex": agent_view(codex_path.is_some(), codex_path, codex_reason),
        "dsh": agent_view(
            dsh_ready,
            dsh.executable_path.clone(),
            if dsh_ready { None } else { Some(dsh.detail) },
        ),
        "antigravity": agent_view(
            agy.is_some(),
            agy.as_ref().map(|path| display(path)),
            agy.is_none().then(|| "未找到可用的 Antigravity CLI（agy.exe）".into()),
        ),
        "minimaxCode": agent_view(
            mcode.is_some(),
            mcode.as_ref().map(|(_, cli)| display(cli)),
            mcode.is_none().then(|| "未找到可用的 MiniMax Code CLI".into()),
        ),
        "grokBuild": agent_view(
            grok.standalone_cli.is_some(),
            grok.standalone_cli.clone(),
            grok.blocked_reason.clone(),
        ),
        "grokKind": grok.cli_kind.map(CursorCliKind::as_str),
        "jobObject": true,
        "sessionHost": "native_preview",
        "nativeConnection": "native::Registry",
    })
}

pub(crate) fn session_host(roots: &IsolatedRoots) -> Host {
    Host::new(roots.data_root.join("native-preview"))
}

pub(crate) fn preview_agent(name: &str) -> Option<PreviewAgent> {
    match name {
        "dsh" => Some(PreviewAgent::Dsh),
        "antigravity" => Some(PreviewAgent::Antigravity),
        "minimax-code" => Some(PreviewAgent::MiniMaxCode),
        "cursor-agent" => Some(PreviewAgent::CursorAgent),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_preview::Request;
    use serde_json::json;
    use std::fs;

    fn write(path: &Path, body: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, body).unwrap();
    }

    fn parse(value: Value) -> Request {
        serde_json::from_value(value).expect("preview request")
    }

    fn call(host: &Host, value: Value) -> Result<Value, String> {
        host.handle(parse(value), |_| {})
    }

    fn node() -> PathBuf {
        std::env::split_paths(&std::env::var_os("PATH").unwrap())
            .map(|dir| dir.join("node.exe"))
            .find(|path| path.is_file())
            .expect("node.exe on PATH")
    }

    fn peer() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/native-preview-peer.mjs")
    }

    fn isolated_base(label: &str) -> PathBuf {
        let base = std::env::temp_dir().join(format!(
            "Libravion 隔离 数据 {label} {}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        base
    }

    fn seed_codex(roots: &IsolatedRoots) -> PathBuf {
        let exe = roots
            .local_app_data
            .join("OpenAI")
            .join("Codex")
            .join("bin")
            .join("0.179.0")
            .join("codex.exe");
        write(&exe, "synthetic-codex");
        exe
    }

    fn seed_agy(roots: &IsolatedRoots) -> PathBuf {
        let exe = roots.local_app_data.join("agy").join("bin").join("agy.exe");
        write(&exe, "synthetic-agy");
        exe
    }

    fn seed_mcode(roots: &IsolatedRoots) {
        let cli = roots
            .local_app_data
            .join("MiniMaxCode")
            .join("cli");
        write(&cli.join("node.exe"), "synthetic-node");
        write(
            &cli.join("node_modules")
                .join("@minimax-ai")
                .join("code")
                .join("cli.js"),
            "synthetic-cli",
        );
    }

    fn seed_grok(roots: &IsolatedRoots) -> PathBuf {
        let exe = roots.local_app_data.join("Programs").join("grok").join("grok.exe");
        write(&exe, "synthetic-grok");
        exe
    }

    fn seed_dsh(roots: &IsolatedRoots) -> PathBuf {
        let install = roots
            .local_app_data
            .join("Programs")
            .join("DeepSeek Harness");
        write(&install.join("DeepSeek Harness.exe"), "synthetic-dsh");
        let dsh = install.join("resources").join("app").join("dsh");
        write(
            &dsh.join("node_modules")
                .join("@deepseek-ai")
                .join("dsh-desktop-host")
                .join("lib")
                .join("cli.js"),
            "synthetic-dsh-cli",
        );
        write(
            &dsh.join("package.json"),
            r#"{"name":"dsh","version":"0.0.0-fixture"}"#,
        );
        dsh
    }

    fn legacy_book() -> Value {
        json!({"schema":1,"sessions":[{
            "id":"local", "agent":"dsh", "title":"旧记录 中文", "nativeSessionId":"ns", "projectId":7,
            "cwd":"C:\\Libravion 隔离 数据\\项目", "createdAt":1, "model":null, "effort":null, "config":null,
            "turns":[{"request":"turn", "prompt":"hello", "state":"completed",
                "outcome":{"runtimeId":"rt","sessionId":"ns","requestId":"turn","jsonRpcId":1,
                    "text":"world","messageId":null,"stopReason":"end_turn","businessResult":"text",
                    "usageUpdates":[],"textChunks":1,"permissionRequested":false,"stopConfirmed":false},
                "cancelRegistered":false,"reconciled":false}]
        }]})
    }

    #[test]
    fn discovery_accepts_spaced_chinese_roots_and_rejects_empty_or_ambiguous_codex() {
        let base = isolated_base("发现");
        let mut roots = IsolatedRoots::isolated(&base);
        fs::create_dir_all(&roots.local_app_data).unwrap();
        fs::create_dir_all(&roots.data_root).unwrap();
        assert!(roots.data_root.to_string_lossy().contains(' '));
        assert!(roots.data_root.to_string_lossy().contains("隔离"));

        let empty = snapshot(&roots);
        assert_eq!(empty["codex"]["available"], false);
        assert_eq!(empty["dsh"]["available"], false);
        assert_eq!(empty["antigravity"]["available"], false);
        assert_eq!(empty["startsProcess"], Value::Null);
        assert_eq!(empty["codex"]["startsProcess"], false);

        let first = seed_codex(&roots);
        seed_agy(&roots);
        seed_mcode(&roots);
        seed_grok(&roots);
        let dsh = seed_dsh(&roots);
        roots.dsh_root = Some(dsh);
        let found = snapshot(&roots);
        assert_eq!(found["codex"]["available"], true);
        assert_eq!(found["codex"]["path"], display(&first));
        assert_eq!(found["antigravity"]["available"], true);
        assert_eq!(found["minimaxCode"]["available"], true);
        assert_eq!(found["grokBuild"]["available"], true);
        assert_eq!(found["jobObject"], true);

        write(
            &roots
                .local_app_data
                .join("OpenAI/Codex/bin/0.180.0/codex.exe"),
            "second-codex",
        );
        assert!(discover_codex(&roots).is_none(), "two desktop Codex installs must stay undiscovered");

        write(&roots.local_app_data.join("agy/bin/agy.exe"), "");
        assert!(agy_command_path_in(&roots.local_app_data).is_none());
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn missing_runtime_connect_fails_and_status_refresh_does_not_start() {
        let base = isolated_base("连接失败");
        let roots = IsolatedRoots::isolated(&base);
        fs::create_dir_all(roots.data_root.join("native-preview")).unwrap();
        let host = session_host(&roots).with_test_peer(node(), peer(), "fail-agy");
        let failed = call(&host, json!({"op":"connect","agent":"antigravity"}));
        assert!(failed.is_err(), "{failed:?}");
        let status = call(&host, json!({"op":"status"})).unwrap();
        assert_eq!(status["agents"]["antigravity"]["connected"], false);
        assert!(status["agents"]["antigravity"]["lastError"].is_string());
        let refreshed = call(&host, json!({"op":"status"})).unwrap();
        assert_eq!(
            refreshed["agents"]["antigravity"]["startAttempts"],
            status["agents"]["antigravity"]["startAttempts"]
        );
        assert_eq!(refreshed["agents"]["antigravity"]["connected"], false);
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn session_recovery_and_legacy_records_survive_reopen_on_spaced_chinese_root() {
        let base = isolated_base("会话恢复");
        let roots = IsolatedRoots::isolated(&base);
        let preview = roots.data_root.join("native-preview");
        fs::create_dir_all(&preview).unwrap();
        write(
            &preview.join("preview.json"),
            &serde_json::to_string(&legacy_book()).unwrap(),
        );

        let host = session_host(&roots);
        let status = call(&host, json!({"op":"status"})).unwrap();
        let sessions = status["sessions"].as_array().unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0]["title"], "旧记录 中文");
        assert_eq!(sessions[0]["id"], "local");
        drop(host);

        let restored = session_host(&roots);
        let again = call(&restored, json!({"op":"status"})).unwrap();
        assert_eq!(again["sessions"][0]["title"], "旧记录 中文");
        assert_eq!(again["sessions"][0]["nativeSessionId"], "ns");
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn connected_session_can_be_listed_after_host_reopen() {
        let base = isolated_base("恢复连接");
        let roots = IsolatedRoots::isolated(&base);
        fs::create_dir_all(roots.data_root.join("native-preview")).unwrap();
        let host = session_host(&roots).with_test_peer(node(), peer(), "normal");
        call(&host, json!({"op":"connect","agent":"dsh"})).unwrap();
        let created = call(&host, json!({"op":"new","agent":"dsh"})).unwrap();
        let id = created["sessions"][0]["id"].as_str().unwrap().to_string();
        drop(host);

        let restored = session_host(&roots).with_test_peer(node(), peer(), "normal");
        let status = call(&restored, json!({"op":"status"})).unwrap();
        assert!(status["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["id"] == id));
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn offline_mode_refuses_connect_without_creating_provider_state() {
        if std::env::var("LIBRAVION_WINDOWS_OFFLINE_CHILD").is_err() {
            let exe = std::env::current_exe().unwrap();
            let output = std::process::Command::new(exe)
                .args([
                    "--exact",
                    "windows_runtime::tests::offline_mode_refuses_connect_without_creating_provider_state",
                    "--nocapture",
                ])
                .env("LIBRAVION_WINDOWS_OFFLINE_CHILD", "1")
                .env("LIBRAVION_GUI_NO_PROVIDER", "1")
                .output()
                .expect("spawn offline child");
            assert!(
                output.status.success(),
                "offline child failed: stdout={} stderr={}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr),
            );
            return;
        }
        let base = isolated_base("离线");
        let roots = IsolatedRoots::isolated(&base);
        fs::create_dir_all(&roots.data_root).unwrap();
        let snap = snapshot(&roots);
        assert_eq!(snap["offline"], true);
        let host = session_host(&roots);
        let status = call(&host, json!({"op":"status"})).unwrap();
        assert_eq!(status["noProviderMode"], true);
        assert!(call(&host, json!({"op":"connect","agent":"dsh"})).is_err());
        assert_eq!(status["providerStarts"]["dsh"], 0);
        assert_eq!(status["providerStarts"]["codex"], 0);
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn preview_agent_keys_stay_on_the_existing_session_host() {
        assert_eq!(preview_agent("dsh"), Some(PreviewAgent::Dsh));
        assert_eq!(preview_agent("antigravity"), Some(PreviewAgent::Antigravity));
        assert!(preview_agent("codex").is_none());
    }
}
