//! Support code for the B-1 measurement controller: identity, inventory,
//! snapshot and the configuration contract.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const ALLOWED_RPC: [&str; 6] = [
    "initialize",
    "session/new",
    "session/list",
    "session/close",
    "session/resume",
    "session/cancel",
];

pub const PROFILE_ARTIFACTS: [&str; 4] = [
    "package.json",
    "cordis.patch.yml",
    "cordis.yml",
    "pnpm-workspace.yaml",
];

pub fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn digest_file(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    Ok(digest_bytes(&bytes))
}

pub fn digest_bytes(bytes: &[u8]) -> String {
    let mut sha = Sha256::new();
    sha.update(bytes);
    sha.finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn git_output(source: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(source)
        .args(args)
        .output()
        .map_err(|e| format!("git {args:?} failed: {e}"))?;
    if !out.status.success() {
        return Err(format!("git {args:?} failed: {}", String::from_utf8_lossy(&out.stderr)));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Full installation inventory: every file below `root` with its relative
/// path and SHA-256. No wildcard and no exemption is allowed.
pub fn inventory(root: &Path) -> Result<BTreeMap<String, String>, String> {
    let mut out = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = std::fs::read_dir(&dir)
            .map_err(|e| format!("cannot read {}: {e}", dir.display()))?;
        for entry in entries {
            let entry = entry.map_err(|e| format!("cannot read an entry: {e}"))?;
            let path = entry.path();
            let meta = entry
                .metadata()
                .map_err(|e| format!("cannot stat {}: {e}", path.display()))?;
            if meta.is_dir() {
                stack.push(path);
                continue;
            }
            let rel = path
                .strip_prefix(root)
                .map_err(|_| "path escaped the inventory root".to_string())?
                .to_string_lossy()
                .replace('\\', "/");
            out.insert(rel, digest_file(&path)?);
        }
    }
    Ok(out)
}

/// The reparse point flag and the hard link count of a file, read through a
/// trusted handle.
pub fn file_identity(path: &Path) -> Result<(bool, u64), String> {
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let file = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(7)
        .custom_flags(0x00200000) // FILE_FLAG_OPEN_REPARSE_POINT
        .open(path)
        .map_err(|e| format!("cannot open {}: {e}", path.display()))?;
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle() as HANDLE, &mut info) };
    if ok == 0 {
        return Err(format!("cannot read the identity of {}", path.display()));
    }
    Ok((info.dwFileAttributes & 0x400 != 0, info.nNumberOfLinks as u64))
}

/// The directory snapshot: relative path, kind, size, SHA-256, the reparse
/// point flag and the hard link count.
pub fn snapshot(root: &Path) -> Result<Value, String> {
    let mut entries: Vec<Value> = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let listing = std::fs::read_dir(&dir)
            .map_err(|e| format!("cannot read {}: {e}", dir.display()))?;
        for entry in listing {
            let entry = entry.map_err(|e| format!("cannot read an entry: {e}"))?;
            let path = entry.path();
            let meta = std::fs::symlink_metadata(&path)
                .map_err(|e| format!("cannot stat {}: {e}", path.display()))?;
            let (reparse, links) = if meta.is_file() {
                file_identity(&path)?
            } else {
                (false, 1)
            };
            let rel = path
                .strip_prefix(root)
                .map_err(|_| "path escaped the snapshot root".to_string())?
                .to_string_lossy()
                .replace('\\', "/");
            let mut item = json!({
                "path": rel,
                "directory": meta.is_dir(),
                "size": meta.len(),
                "reparse_point": reparse,
                "links": links,
            });
            if meta.is_file() {
                item["sha256"] = json!(digest_file(&path)?);
            }
            entries.push(item);
            if meta.is_dir() {
                stack.push(path);
            }
        }
    }
    entries.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
    Ok(json!({
        "root": root.to_string_lossy(),
        "entry_count": entries.len(),
        "reparse_points": entries
            .iter()
            .filter(|e| e["reparse_point"] == json!(true))
            .map(|e| e["path"].clone())
            .collect::<Vec<_>>(),
        "multi_link_files": entries
            .iter()
            .filter(|e| e["links"].as_u64().unwrap_or(1) > 1)
            .map(|e| e["path"].clone())
            .collect::<Vec<_>>(),
        "entries": entries,
    }))
}

/// The controller configuration.
#[derive(Clone, Debug)]
pub struct ControllerConfig {
    pub source: PathBuf,
    pub candidate_sha: String,
    pub candidate_tree: String,
    pub authorization_started: u64,
    pub authorization_expires: u64,
    pub install: PathBuf,
    pub expected_dependencies: BTreeMap<String, String>,
    pub workspace: PathBuf,
    pub sessions: PathBuf,
    pub agents_home: PathBuf,
    pub dsh_home: PathBuf,
    pub overlay: PathBuf,
    pub peer_command: String,
    pub peer_args: Vec<String>,
    pub peer_env: BTreeMap<String, String>,
    pub evidence: PathBuf,
    pub expect_integrity: String,
}

impl ControllerConfig {
    pub fn from_value(value: &Value) -> Result<Self, String> {
        let text = |key: &str| -> Result<String, String> {
            value
                .get(key)
                .and_then(Value::as_str)
                .map(str::to_string)
                .ok_or_else(|| format!("the controller config needs {key}"))
        };
        let number = |key: &str| -> Result<u64, String> {
            value
                .get(key)
                .and_then(Value::as_u64)
                .ok_or_else(|| format!("the controller config needs {key}"))
        };
        let root = |key: &str| -> Result<PathBuf, String> { Ok(PathBuf::from(text(key)?)) };
        let map = |key: &str| -> Result<BTreeMap<String, String>, String> {
            let raw = value
                .get(key)
                .and_then(Value::as_object)
                .ok_or_else(|| format!("the controller config needs the object {key}"))?;
            let mut out = BTreeMap::new();
            for (key, value) in raw {
                out.insert(
                    key.clone(),
                    value
                        .as_str()
                        .ok_or_else(|| format!("{key} must be a string"))?
                        .to_string(),
                );
            }
            Ok(out)
        };
        let peer_env = value
            .get("peer_env")
            .and_then(Value::as_object)
            .map(|raw| {
                raw.iter()
                    .filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string())))
                    .collect()
            })
            .unwrap_or_default();
        Ok(Self {
            source: root("source")?,
            candidate_sha: text("candidate_sha")?,
            candidate_tree: text("candidate_tree")?,
            authorization_started: number("authorization_started")?,
            authorization_expires: number("authorization_expires")?,
            install: root("install")?,
            expected_dependencies: map("expected_dependencies")?,
            workspace: root("workspace")?,
            sessions: root("sessions")?,
            agents_home: root("agents_home")?,
            dsh_home: root("dsh_home")?,
            overlay: root("overlay")?,
            peer_command: text("peer_command")?,
            peer_args: value
                .get("peer_args")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default(),
            peer_env,
            evidence: root("evidence")?,
            expect_integrity: value
                .get("expect_integrity")
                .and_then(Value::as_str)
                .unwrap_or("medium")
                .to_string(),
        })
    }
}
