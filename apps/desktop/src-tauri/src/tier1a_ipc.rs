//! Non-live desktop IPC surface for macOS Stage 01 disclosure acknowledgement,
//! read-only status inspection, update interlock checks, and verified-reboot
//! recovery (`LIBRAVION-STAGE01-ACCEPTANCE-FIX-001`: F-01, F-02, F-03, F-05).
//!
//! Security boundaries:
//! - Strictly macOS-only (`F-05`). Non-macOS targets fail closed without
//!   creating or modifying any macOS-specific directory or ledger.
//! - Offline UI disclosure acknowledgements live in a separate
//!   `tier1a-ui-ack-v1/acknowledgement.json` store and NEVER create, open for
//!   write, or overwrite formal authorization records in `tier1a-v1/lease.sqlite3`
//!   (`F-03`).
//! - Reboot recovery enforces the full accepted contract: real
//!   `kern.bootsessionuuid` change, exclusive `flock` ownership, full ledger
//!   integrity, historical + current `pin_sha256` and `config_sha256` match, and
//!   verified host evidence files (`F-01`).
//! - Update interlock inspects `tier1a-v1/lease.sqlite3` strictly read-only and
//!   fails closed on `STARTING`, `HELD`, `QUARANTINED`,
//!   `TIER1A_KNOWN_RESIDUAL_DETECTED`, unknown states, running requests,
//!   corruption, symlinks, permission drift, or lock contention (`F-02`).
//! - Admission stays unconditionally closed (`"disabled_pending_auth_b4"`) and
//!   `liveLaunchAllowed` is unconditionally `false`.

use crate::{Core, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Manager, State};

pub(crate) const DISCLOSURE_VERSION: &str = "tier1a-non-containment-v1";
pub(crate) const ADMISSION_STATUS_CLOSED: &str = "disabled_pending_auth_b4";
pub(crate) const OFFLINE_UI_ACK_KIND: &str = "offline_ui_acknowledgement_only";
pub(crate) const OFFLINE_UI_ACK_SCHEMA: u32 = 1;
pub(crate) const VERIFIED_PIN_SCHEMA: u32 = 1;
pub(crate) const LEASE_QUARANTINED: &str = "QUARANTINED";
pub(crate) const LEASE_KNOWN_RESIDUAL: &str = "TIER1A_KNOWN_RESIDUAL_DETECTED";
pub(crate) const LEASE_PGRP_QUIESCED: &str = "TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN";
pub(crate) const LEASE_RECOVERED: &str = "RECOVERED_BY_VERIFIED_REBOOT";
const PLATFORM_UNSUPPORTED_MSG: &str =
    "Tier 1A 宿主能力仅支持 macOS 平台，当前平台禁止创建或修改 macOS 专属账本";

const CANONICAL_DISCLOSURE_CONTENT: &str = include_str!("tier1a_disclosure_canonical.txt");

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn is_sha256_hex(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn same_digest(expected: &str, actual: &str) -> bool {
    expected.len() == actual.len()
        && expected
            .bytes()
            .zip(actual.bytes())
            .all(|(a, b)| a.to_ascii_lowercase() == b.to_ascii_lowercase())
}

pub(crate) fn host_disclosure_content_sha256() -> String {
    sha256_hex(CANONICAL_DISCLOSURE_CONTENT.as_bytes())
}

/// F-05 explicit runtime platform gate.
pub(crate) fn assert_macos_tier1a_platform(is_macos: bool) -> Result<()> {
    if !is_macos {
        return Err(PLATFORM_UNSUPPORTED_MSG.into());
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tier1aHostSnapshot {
    pub admission_status: &'static str,
    pub live_launch_allowed: bool,
    pub disclosure_version: &'static str,
    pub disclosure_accepted: bool,
    pub bound_project_id: Option<i64>,
    pub bound_volume_uuid: Option<String>,
    pub bound_inode: Option<u64>,
    pub latest_lease: Option<String>,
    pub latest_verdict: Option<String>,
    pub reboot_recovery_required: bool,
    pub known_residual_blocked: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tier1aDisclosureAcceptInput {
    pub disclosure_version: String,
    pub accepted_by: String,
    pub accepted_at: String,
    pub content_sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tier1aRebootRecoveryResult {
    pub recovered_count: usize,
    pub snapshot: Tier1aHostSnapshot,
}

pub struct Tier1aSurfaceState {
    #[allow(dead_code)]
    data_root: PathBuf,
    #[allow(dead_code)]
    domain_root: PathBuf,
    #[allow(dead_code)]
    ui_ack_root: PathBuf,
    #[allow(dead_code)]
    forbidden_chat_only_root: Option<PathBuf>,
    #[allow(dead_code)]
    guard: Mutex<()>,
}

impl Tier1aSurfaceState {
    #[allow(dead_code)]
    pub fn new(domain_root: PathBuf, forbidden_chat_only_root: Option<PathBuf>) -> Self {
        let parent = domain_root
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| domain_root.clone());
        let data_root = parent
            .parent()
            .and_then(Path::parent)
            .map(Path::to_path_buf)
            .unwrap_or_else(|| parent.clone());
        Self {
            data_root,
            ui_ack_root: parent.join("tier1a-ui-ack-v1"),
            domain_root,
            forbidden_chat_only_root,
            guard: Mutex::new(()),
        }
    }

    pub fn from_data_root(data_root: &Path) -> Self {
        let base = data_root.join("providers").join("codex");
        Self {
            data_root: data_root.to_path_buf(),
            domain_root: base.join("tier1a-v1"),
            ui_ack_root: base.join("tier1a-ui-ack-v1"),
            forbidden_chat_only_root: Some(base.join("state-v1").join("chat-only")),
            guard: Mutex::new(()),
        }
    }

    #[cfg(not(target_os = "macos"))]
    pub(crate) fn status_with_bound(
        &self,
        _bound: Option<(i64, String, u64)>,
    ) -> Result<Tier1aHostSnapshot> {
        assert_macos_tier1a_platform(false)?;
        unreachable!()
    }

    #[cfg(not(target_os = "macos"))]
    pub(crate) fn record_disclosure_with_bound(
        &self,
        _input: &Tier1aDisclosureAcceptInput,
        _bound: Option<(i64, String, u64)>,
    ) -> Result<Tier1aHostSnapshot> {
        assert_macos_tier1a_platform(false)?;
        unreachable!()
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn check_update_interlock(_data_root: &Path) -> std::result::Result<(), String> {
    // F-05: Mac-only ledger interlock is a strict no-op outside macOS so
    // Windows retains its existing update and workspace guards unchanged.
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn active_update_blockers(_data_root: &Path) -> Vec<String> {
    Vec::new()
}

// =============================================================================
// macOS implementation (strictly isolated via #[cfg(target_os = "macos")])
// =============================================================================
#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use rusqlite::{params, Connection, OpenFlags};
    use std::fs::{self, DirBuilder, File, OpenOptions};
    use std::io::{Read, Write};
    use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
    use std::time::{SystemTime, UNIX_EPOCH};

    const O_NOFOLLOW: i32 = 0x0100;
    const UI_ACK_FILE: &str = "acknowledgement.json";
    const LEDGER_FILE: &str = "lease.sqlite3";
    const VERIFIED_PIN_FILE: &str = "verified-pin.json";
    const CONFIG_REL_PATH: (&str, &str) = ("codex-home", "config.toml");

    extern "C" {
        fn geteuid() -> u32;
        fn sysctlbyname(
            name: *const i8,
            old: *mut std::ffi::c_void,
            len: *mut usize,
            new: *mut std::ffi::c_void,
            size: usize,
        ) -> i32;
    }

    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    pub(super) struct OfflineUiAcknowledgement {
        pub schema: u32,
        pub kind: String,
        pub disclosure_version: String,
        pub content_sha256: String,
        pub host_identity_sha256: String,
        pub accepted_by: String,
        pub accepted_at: String,
        pub recorded_at_unix: u64,
    }

    #[derive(Clone, Debug, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    pub(super) struct VerifiedPinEvidence {
        pub schema: u32,
        pub pin_sha256: String,
        pub expected_config_sha256: String,
    }

    pub(super) fn valid_boot_uuid(id: &str) -> bool {
        id.len() == 36
            && id.bytes().enumerate().all(|(i, b)| {
                if [8, 13, 18, 23].contains(&i) {
                    b == b'-'
                } else {
                    b.is_ascii_hexdigit()
                }
            })
            && id.bytes().any(|b| b != b'-' && b != b'0')
    }

    pub(super) fn current_boot_uuid() -> Result<String> {
        let mut buf = [0u8; 37];
        let mut len = buf.len();
        // SAFETY: fixed NUL-terminated sysctl key, bounded output buffer, read-only.
        let rc = unsafe {
            sysctlbyname(
                b"kern.bootsessionuuid\0".as_ptr().cast(),
                buf.as_mut_ptr().cast(),
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        };
        if rc != 0 || len == 0 {
            return Err("无法读取系统启动会话标识".into());
        }
        let slice = &buf[..len.min(buf.len())];
        let trimmed = slice
            .iter()
            .position(|&b| b == 0)
            .map_or(slice, |idx| &slice[..idx]);
        let uuid = std::str::from_utf8(trimmed)
            .map_err(|_| "系统启动会话标识编码无效")?
            .to_ascii_lowercase();
        if !valid_boot_uuid(&uuid) {
            return Err("系统启动会话标识格式无效".into());
        }
        Ok(uuid)
    }

    pub(super) fn current_euid() -> u32 {
        // SAFETY: geteuid is always safe to call.
        unsafe { geteuid() }
    }

    pub(super) fn host_identity_sha256(bound: Option<&(i64, String, u64)>) -> String {
        let bound_part = match bound {
            Some((pid, uuid, inode)) => format!("{pid}:{uuid}:{inode}"),
            None => "unbound".to_owned(),
        };
        let material = format!(
            "v1|pkg={}|commit={}|uid={}|bound={bound_part}",
            env!("CARGO_PKG_VERSION"),
            crate::updates::build_commit(),
            current_euid(),
        );
        sha256_hex(material.as_bytes())
    }

    pub(super) fn ensure_private_dir(path: &Path) -> Result<()> {
        let meta = fs::symlink_metadata(path)?;
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("隔离状态目录必须是普通目录".into());
        }
        if (meta.mode() & 0o777) != 0o700 {
            return Err("隔离状态目录权限必须为 0700".into());
        }
        if meta.uid() != current_euid() {
            return Err("隔离状态目录属主不匹配".into());
        }
        Ok(())
    }

    fn ensure_private_regular_file(path: &Path, require_0600: bool) -> Result<Vec<u8>> {
        let meta = fs::symlink_metadata(path)?;
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err("证据文件必须是普通文件（禁止符号链接）".into());
        }
        if meta.uid() != current_euid() {
            return Err("证据文件属主不匹配".into());
        }
        if require_0600 && (meta.mode() & 0o777) != 0o600 {
            return Err("证据文件权限必须为 0600".into());
        }
        if meta.len() > 256 * 1024 {
            return Err("证据文件大小超出安全上限".into());
        }
        let mut file = OpenOptions::new()
            .read(true)
            .custom_flags(O_NOFOLLOW)
            .open(path)?;
        let mut buf = Vec::new();
        file.read_to_end(&mut buf)?;
        Ok(buf)
    }

    /// Inspect every existing component under `root` without resolving symlinks.
    /// Returns `Ok(true)` if the full path exists without any symlinks,
    /// `Ok(false)` if any component is missing, and `Err` if any component is a
    /// symlink or cannot be inspected.
    fn check_no_symlink_components(root: &Path, rel: &[&str]) -> Result<bool> {
        let mut cur = root.to_path_buf();
        for part in rel {
            cur.push(part);
            match fs::symlink_metadata(&cur) {
                Ok(meta) => {
                    if meta.file_type().is_symlink() {
                        return Err("检测到受保护状态路径包含符号链接，已 fail-closed 阻断".into());
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
                Err(e) => return Err(format!("无法核验受保护状态路径：{e}").into()),
            }
        }
        Ok(true)
    }

    pub(super) fn ensure_disjoint_path(
        target: &Path,
        extra_forbidden: &[&Path],
    ) -> Result<()> {
        let canonical = fs::canonicalize(target)?;
        let s = canonical.to_string_lossy().replace('\\', "/");
        if s.ends_with("/chat-only") || s.contains("/chat-only/") {
            return Err("目标目录不得指向或位于 chat-only 目录内".into());
        }
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            let desktop_codex = home.join(".codex");
            if let Ok(dc) = fs::canonicalize(&desktop_codex) {
                if canonical.starts_with(&dc) || dc.starts_with(&canonical) {
                    return Err("目标目录不得与 ~/.codex 重叠".into());
                }
            }
        }
        for forbidden in extra_forbidden {
            let fc = fs::canonicalize(forbidden).unwrap_or_else(|_| forbidden.to_path_buf());
            if canonical.starts_with(&fc) || fc.starts_with(&canonical) {
                return Err("目标目录不得与受保护隔离域重叠".into());
            }
        }
        Ok(())
    }

    pub(super) fn create_private_dir_chain(path: &Path) -> Result<()> {
        let mut missing = Vec::new();
        let mut cursor = path;
        while !cursor.exists() {
            missing.push(cursor.to_path_buf());
            let Some(parent) = cursor.parent() else {
                break;
            };
            cursor = parent;
        }
        for dir in missing.into_iter().rev() {
            match DirBuilder::new().mode(0o700).create(&dir) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e.into()),
            }
            let meta = fs::symlink_metadata(&dir)?;
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err("隔离路径包含符号链接或非目录".into());
            }
        }
        Ok(())
    }

    fn write_private_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
        let parent = path.parent().ok_or("缺少父目录")?;
        let tmp = path.with_file_name(format!(
            ".tmp-{}-{}.json",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(O_NOFOLLOW)
            .open(&tmp)?;
        if let Err(e) = file.write_all(bytes).and_then(|()| file.sync_all()) {
            let _ = fs::remove_file(&tmp);
            return Err(e.into());
        }
        drop(file);
        if let Err(e) = fs::rename(&tmp, path) {
            let _ = fs::remove_file(&tmp);
            return Err(e.into());
        }
        let dir = OpenOptions::new()
            .read(true)
            .custom_flags(O_NOFOLLOW)
            .open(parent)?;
        dir.sync_all()?;
        Ok(())
    }

    pub(super) fn ui_ack_path(ui_ack_root: &Path) -> PathBuf {
        ui_ack_root.join(UI_ACK_FILE)
    }

    pub(super) fn read_valid_offline_ack(
        ui_ack_root: &Path,
        domain_root: &Path,
        forbidden_chat_only_root: Option<&Path>,
        bound: Option<&(i64, String, u64)>,
    ) -> bool {
        if !ui_ack_root.exists() {
            return false;
        }
        if ensure_private_dir(ui_ack_root).is_err() {
            return false;
        }
        let mut forbidden: Vec<&Path> = vec![domain_root];
        if let Some(chat) = forbidden_chat_only_root {
            forbidden.push(chat);
        }
        if ensure_disjoint_path(ui_ack_root, &forbidden).is_err() {
            return false;
        }
        let path = ui_ack_path(ui_ack_root);
        let Ok(bytes) = ensure_private_regular_file(&path, true) else {
            return false;
        };
        let Ok(ack) = serde_json::from_slice::<OfflineUiAcknowledgement>(&bytes) else {
            return false;
        };
        ack.schema == OFFLINE_UI_ACK_SCHEMA
            && ack.kind == OFFLINE_UI_ACK_KIND
            && ack.disclosure_version == DISCLOSURE_VERSION
            && same_digest(&ack.content_sha256, &host_disclosure_content_sha256())
            && same_digest(&ack.host_identity_sha256, &host_identity_sha256(bound))
            && !ack.accepted_by.trim().is_empty()
            && !ack.accepted_at.trim().is_empty()
    }

    pub(super) fn write_offline_ack(
        ui_ack_root: &Path,
        domain_root: &Path,
        forbidden_chat_only_root: Option<&Path>,
        input: &Tier1aDisclosureAcceptInput,
        bound: Option<&(i64, String, u64)>,
    ) -> Result<OfflineUiAcknowledgement> {
        if input.disclosure_version != DISCLOSURE_VERSION {
            return Err("披露版本不匹配，请重新阅读最新披露".into());
        }
        let accepted_by = input.accepted_by.trim();
        if accepted_by.is_empty() || accepted_by.chars().count() > 128 {
            return Err("接受者标识无效".into());
        }
        let accepted_at = input.accepted_at.trim();
        if accepted_at.is_empty() || accepted_at.chars().count() > 64 {
            return Err("接受时间字段无效".into());
        }
        let expected_content = host_disclosure_content_sha256();
        if !is_sha256_hex(&input.content_sha256)
            || !same_digest(&input.content_sha256, &expected_content)
        {
            return Err("披露内容摘要不匹配（内容已变化），请刷新并重新确认".into());
        }
        create_private_dir_chain(ui_ack_root)?;
        ensure_private_dir(ui_ack_root)?;
        let mut forbidden: Vec<&Path> = vec![domain_root];
        if let Some(chat) = forbidden_chat_only_root {
            forbidden.push(chat);
        }
        ensure_disjoint_path(ui_ack_root, &forbidden)?;
        let ack = OfflineUiAcknowledgement {
            schema: OFFLINE_UI_ACK_SCHEMA,
            kind: OFFLINE_UI_ACK_KIND.to_owned(),
            disclosure_version: DISCLOSURE_VERSION.to_owned(),
            content_sha256: expected_content,
            host_identity_sha256: host_identity_sha256(bound),
            accepted_by: accepted_by.to_owned(),
            accepted_at: accepted_at.to_owned(),
            recorded_at_unix: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
        };
        let bytes = serde_json::to_vec_pretty(&ack)?;
        write_private_atomic(&ui_ack_path(ui_ack_root), &bytes)?;
        Ok(ack)
    }

    fn open_domain_lock(domain_root: &Path, blocking_retries: usize) -> Result<File> {
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(O_NOFOLLOW)
            .open(domain_root)?;
        if blocking_retries == 0 {
            match file.try_lock() {
                Ok(()) => return Ok(file),
                Err(fs::TryLockError::WouldBlock) => {
                    return Err("Tier 1A 账本正被其他进程占用（锁争用），拒绝绕过".into());
                }
                Err(e) => return Err(format!("无法获取 Tier 1A 账本锁：{e}").into()),
            }
        }
        let until = std::time::Instant::now() + std::time::Duration::from_millis(500);
        let mut left = blocking_retries;
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(file),
                Err(fs::TryLockError::WouldBlock)
                    if left > 0 && std::time::Instant::now() < until =>
                {
                    left -= 1;
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
                Err(fs::TryLockError::WouldBlock) => {
                    return Err("Tier 1A 账本正被其他进程占用（锁争用），保持隔离".into());
                }
                Err(e) => return Err(format!("无法获取 Tier 1A 账本锁：{e}").into()),
            }
        }
    }

    fn verify_ledger_integrity(db: &Connection) -> Result<()> {
        if db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? != 1 {
            return Err("Tier 1A 账本 schema 版本不匹配".into());
        }
        if db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? != "ok" {
            return Err("Tier 1A 账本完整性校验失败".into());
        }
        if db.prepare("PRAGMA foreign_key_check")?.exists([])? {
            return Err("Tier 1A 账本外键完整性校验失败".into());
        }
        {
            let mut stmt = db.prepare(
                "SELECT generation, boot, pin, config_sha256, verdict, lease, residual_count
                 FROM runtime",
            )?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let boot: String = row.get(1)?;
                let pin: String = row.get(2)?;
                let cfg: String = row.get(3)?;
                let verdict: String = row.get(4)?;
                let lease: String = row.get(5)?;
                let residual_count: i64 = row.get(6)?;
                if !valid_boot_uuid(&boot) || !is_sha256_hex(&pin) || !is_sha256_hex(&cfg) {
                    return Err("Tier 1A 账本存在无效启动代次或摘要".into());
                }
                if !matches!(
                    lease.as_str(),
                    "STARTING"
                        | "HELD"
                        | "QUARANTINED"
                        | "TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN"
                        | "TIER1A_KNOWN_RESIDUAL_DETECTED"
                        | "RECOVERED_BY_VERIFIED_REBOOT"
                ) {
                    return Err(format!("Tier 1A 账本存在未知租约状态：{lease}").into());
                }
                if lease == LEASE_PGRP_QUIESCED
                    && (verdict != "PGRP_CONFIRMED_RESIDUALS_UNKNOWN" || residual_count != 0)
                {
                    return Err("Tier 1A 账本静默租约记录与判定不一致".into());
                }
            }
        }
        if db
            .prepare(
                "SELECT 1 FROM runtime WHERE lease='RECOVERED_BY_VERIFIED_REBOOT'
                 AND NOT EXISTS(
                   SELECT 1 FROM recovery r
                   WHERE r.generation=runtime.generation AND lower(r.new_boot)<>lower(boot)
                 )",
            )?
            .exists([])?
        {
            return Err("Tier 1A 账本缺少合法的重启恢复凭证".into());
        }
        {
            let mut stmt = db
                .prepare("SELECT boot, new_boot FROM runtime JOIN recovery USING(generation)")?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let orig_boot: String = row.get(0)?;
                let new_boot: String = row.get(1)?;
                if !valid_boot_uuid(&orig_boot)
                    || !valid_boot_uuid(&new_boot)
                    || orig_boot.eq_ignore_ascii_case(&new_boot)
                {
                    return Err("Tier 1A 重启恢复记录无效".into());
                }
            }
        }
        Ok(())
    }

    pub(super) fn read_only_ledger_state(
        domain_root: &Path,
        forbidden_chat_only_root: Option<&Path>,
    ) -> Result<(Option<String>, Option<String>)> {
        if !domain_root.exists() {
            return Ok((None, None));
        }
        ensure_private_dir(domain_root)?;
        let mut forbidden = Vec::new();
        if let Some(chat) = forbidden_chat_only_root {
            forbidden.push(chat);
        }
        ensure_disjoint_path(domain_root, &forbidden)?;
        let db_path = domain_root.join(LEDGER_FILE);
        let meta = match fs::symlink_metadata(&db_path) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((None, None)),
            Err(e) => return Err(e.into()),
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err("Tier 1A 账本必须是普通文件".into());
        }
        let _owner = open_domain_lock(domain_root, 0)?;
        let db = Connection::open_with_flags(
            &db_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        db.busy_timeout(std::time::Duration::from_millis(200))?;
        db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
        verify_ledger_integrity(&db)?;
        match db.query_row(
            "SELECT lease, verdict FROM runtime ORDER BY generation DESC LIMIT 1",
            [],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        ) {
            // Project unclean STARTING/HELD as HOST_LOST without mutating disk.
            Ok((lease, _)) if matches!(lease.as_str(), "STARTING" | "HELD") => {
                Ok((Some(LEASE_QUARANTINED.to_owned()), Some("HOST_LOST".to_owned())))
            }
            Ok((lease, verdict)) => Ok((Some(lease), Some(verdict))),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok((None, None)),
            Err(e) => Err(e.into()),
        }
    }

    pub(super) fn load_verified_recovery_evidence(domain_root: &Path) -> Result<(String, String)> {
        ensure_private_dir(domain_root)?;
        let pin_path = domain_root.join(VERIFIED_PIN_FILE);
        let pin_bytes = ensure_private_regular_file(&pin_path, true)
            .map_err(|_| "缺少可核验的恢复证据 verified-pin.json，保持隔离")?;
        let pin: VerifiedPinEvidence = serde_json::from_slice(&pin_bytes)
            .map_err(|_| "恢复证据 verified-pin.json 损坏或包含未知字段，保持隔离")?;
        if pin.schema != VERIFIED_PIN_SCHEMA
            || !is_sha256_hex(&pin.pin_sha256)
            || !is_sha256_hex(&pin.expected_config_sha256)
        {
            return Err("恢复证据 verified-pin.json 字段无效，保持隔离".into());
        }
        let cfg_dir = domain_root.join(CONFIG_REL_PATH.0);
        let cfg_meta = fs::symlink_metadata(&cfg_dir)
            .map_err(|_| "缺少可核验的 codex-home 目录，保持隔离")?;
        if cfg_meta.file_type().is_symlink() || !cfg_meta.is_dir() {
            return Err("codex-home 目录不能是符号链接，保持隔离".into());
        }
        let cfg_path = cfg_dir.join(CONFIG_REL_PATH.1);
        let cfg_bytes = ensure_private_regular_file(&cfg_path, false)
            .map_err(|_| "缺少可核验的 config.toml，保持隔离")?;
        let actual_config_sha256 = sha256_hex(&cfg_bytes);
        if !same_digest(&pin.expected_config_sha256, &actual_config_sha256) {
            return Err("当前 config.toml 摘要与恢复证据不一致（配置漂移），保持隔离".into());
        }
        Ok((pin.pin_sha256.to_ascii_lowercase(), actual_config_sha256))
    }

    pub(super) fn blocking_recovery_count_readonly(
        domain_root: &Path,
        forbidden_chat_only_root: Option<&Path>,
    ) -> Result<usize> {
        if !domain_root.exists() {
            return Ok(0);
        }
        ensure_private_dir(domain_root)?;
        let mut forbidden = Vec::new();
        if let Some(chat) = forbidden_chat_only_root {
            forbidden.push(chat);
        }
        ensure_disjoint_path(domain_root, &forbidden)?;
        let db_path = domain_root.join(LEDGER_FILE);
        if !db_path.exists() {
            return Ok(0);
        }
        let _owner = open_domain_lock(domain_root, 0)?;
        let db = Connection::open_with_flags(
            &db_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        db.busy_timeout(std::time::Duration::from_millis(200))?;
        db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
        verify_ledger_integrity(&db)?;
        let count: i64 = db.query_row(
            "SELECT COUNT(*) FROM runtime
             WHERE lease IN ('STARTING','HELD','QUARANTINED','TIER1A_KNOWN_RESIDUAL_DETECTED')",
            [],
            |r| r.get(0),
        )?;
        Ok(count.max(0) as usize)
    }

    /// F-01 trusted reboot recovery enforcing full accepted contract.
    pub(super) fn reconcile_verified_reboot(
        domain_root: &Path,
        forbidden_chat_only_root: Option<&Path>,
        new_boot: &str,
        current_pin_sha256: &str,
        current_config_sha256: &str,
        enforce_live_boot_uuid: bool,
    ) -> Result<usize> {
        if !valid_boot_uuid(new_boot) {
            return Err("重启核验 boot UUID 格式无效，保持隔离".into());
        }
        if !is_sha256_hex(current_pin_sha256) || !is_sha256_hex(current_config_sha256) {
            return Err("恢复核验 pin/config SHA-256 缺失或无效，保持隔离".into());
        }
        let lower_boot = new_boot.to_ascii_lowercase();
        if enforce_live_boot_uuid {
            let live_boot = current_boot_uuid()?;
            if !live_boot.eq_ignore_ascii_case(&lower_boot) {
                return Err("传入的启动会话标识与真实系统不符，拒绝恢复".into());
            }
        }
        if !domain_root.exists() {
            return Ok(0);
        }
        ensure_private_dir(domain_root)?;
        let mut forbidden = Vec::new();
        if let Some(chat) = forbidden_chat_only_root {
            forbidden.push(chat);
        }
        ensure_disjoint_path(domain_root, &forbidden)?;
        let db_path = domain_root.join(LEDGER_FILE);
        let meta = match fs::symlink_metadata(&db_path) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
            Err(e) => return Err(e.into()),
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            return Err("Tier 1A 账本必须是普通文件，保持隔离".into());
        }
        let _owner = open_domain_lock(domain_root, 0)?;
        let db = Connection::open_with_flags(
            &db_path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        db.busy_timeout(std::time::Duration::from_millis(200))?;
        db.execute_batch(
            "PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;",
        )?;
        verify_ledger_integrity(&db)?;

        let tx = db.unchecked_transaction()?;
        tx.execute(
            "UPDATE request SET status='UNKNOWN' WHERE status='RUNNING'",
            [],
        )?;
        tx.execute(
            "UPDATE runtime SET lease='QUARANTINED', reason='HOST_LOST', root='UNKNOWN', verdict='EXIT_UNCERTAIN' WHERE lease IN ('STARTING','HELD')",
            [],
        )?;
        let blocking: Vec<(i64, String, String, String)> = {
            let mut stmt = tx.prepare(
                "SELECT generation, boot, pin, config_sha256 FROM runtime
                 WHERE lease IN ('QUARANTINED','TIER1A_KNOWN_RESIDUAL_DETECTED')
                 ORDER BY generation",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            out
        };
        if blocking.is_empty() {
            tx.commit()?;
            return Ok(0);
        }
        for (gen, orig_boot, orig_pin, orig_cfg) in &blocking {
            if !valid_boot_uuid(orig_boot) || orig_boot.eq_ignore_ascii_case(&lower_boot) {
                return Err("系统尚未重启（kern.bootsessionuuid 未变化），拒绝恢复".into());
            }
            if !is_sha256_hex(orig_pin) || !same_digest(orig_pin, current_pin_sha256) {
                return Err(format!("代次 {gen} pin 指纹不匹配，拒绝恢复并保持隔离").into());
            }
            if !is_sha256_hex(orig_cfg) || !same_digest(orig_cfg, current_config_sha256) {
                return Err(format!("代次 {gen} config SHA-256 不匹配，拒绝恢复并保持隔离").into());
            }
        }
        for (gen, _, _, _) in &blocking {
            tx.execute(
                "INSERT INTO recovery(generation, new_boot) VALUES(?1, ?2)",
                params![gen, lower_boot],
            )?;
            tx.execute(
                "UPDATE runtime SET lease=?1 WHERE generation=?2",
                params![LEASE_RECOVERED, gen],
            )?;
        }
        tx.commit()?;
        Ok(blocking.len())
    }

    /// F-02 read-only update interlock probe.
    pub(super) fn check_update_interlock(data_root: &Path) -> std::result::Result<(), String> {
        let domain_exists = check_no_symlink_components(data_root, &["providers", "codex", "tier1a-v1"])
            .map_err(|e| e.to_string())?;
        if !domain_exists {
            return Ok(());
        }
        let domain_root = data_root.join("providers").join("codex").join("tier1a-v1");
        ensure_private_dir(&domain_root)
            .map_err(|e| format!("更新互锁阻断：Tier 1A 隔离目录校验失败（{e}）"))?;
        // Tier1aLedger::open locks the directory before creating the database.
        // An absent database alone cannot rule out an initializing owner.
        let _owner = open_domain_lock(&domain_root, 0)
            .map_err(|e| format!("更新互锁阻断：{e}"))?;
        let db_exists = check_no_symlink_components(&domain_root, &[LEDGER_FILE])
            .map_err(|e| format!("更新互锁阻断：{e}"))?;
        for sidecar in ["lease.sqlite3-wal", "lease.sqlite3-shm", "lease.sqlite3-journal"] {
            let present = check_no_symlink_components(&domain_root, &[sidecar])
                .map_err(|e| format!("更新互锁阻断：{e}"))?;
            if present && !db_exists {
                return Err("更新互锁阻断：检测到孤立的 Tier 1A 账本附属文件".into());
            }
        }
        if !db_exists {
            return Ok(());
        }
        let db_path = domain_root.join(LEDGER_FILE);
        let db = Connection::open_with_flags(
            &db_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .map_err(|e| format!("更新互锁阻断：无法只读打开 Tier 1A 账本（{e}）"))?;
        db.busy_timeout(std::time::Duration::from_millis(200))
            .map_err(|e| format!("更新互锁阻断：{e}"))?;
        db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")
            .map_err(|e| format!("更新互锁阻断：{e}"))?;
        verify_ledger_integrity(&db)
            .map_err(|e| format!("更新互锁阻断：{e}"))?;

        let non_idle: bool = db
            .prepare(
                "SELECT 1 FROM runtime
                 WHERE lease NOT IN ('TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN','RECOVERED_BY_VERIFIED_REBOOT')",
            )
            .and_then(|mut s| s.exists([]))
            .map_err(|e| format!("更新互锁阻断：无法读取 Tier 1A 租约状态（{e}）"))?;
        if non_idle {
            return Err(
                "更新互锁阻断：检测到未恢复的 Tier 1A 运行租约、隔离或已知残留记录，禁止更新/替换/回滚"
                    .into(),
            );
        }
        let running_req: bool = db
            .prepare("SELECT 1 FROM request WHERE status='RUNNING'")
            .and_then(|mut s| s.exists([]))
            .map_err(|e| format!("更新互锁阻断：无法读取 Tier 1A 请求状态（{e}）"))?;
        if running_req {
            return Err("更新互锁阻断：检测到尚未结算的 Tier 1A 运行请求".into());
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
impl Tier1aSurfaceState {
    pub(crate) fn status_with_bound(
        &self,
        bound: Option<(i64, String, u64)>,
    ) -> Result<Tier1aHostSnapshot> {
        assert_macos_tier1a_platform(true)?;
        let _lock = self.guard.lock().map_err(|_| "状态锁不可用")?;
        let (latest_lease, latest_verdict) =
            mac::read_only_ledger_state(&self.domain_root, self.forbidden_chat_only_root.as_deref())?;
        let disclosure_accepted = mac::read_valid_offline_ack(
            &self.ui_ack_root,
            &self.domain_root,
            self.forbidden_chat_only_root.as_deref(),
            bound.as_ref(),
        );
        let known_residual_blocked =
            matches!(latest_lease.as_deref(), Some(LEASE_KNOWN_RESIDUAL));
        let reboot_recovery_required = matches!(
            latest_lease.as_deref(),
            Some(LEASE_QUARANTINED | LEASE_KNOWN_RESIDUAL)
        );
        let (bound_project_id, bound_volume_uuid, bound_inode) = match bound {
            Some((pid, uuid, inode)) => (Some(pid), Some(uuid), Some(inode)),
            None => (None, None, None),
        };
        Ok(Tier1aHostSnapshot {
            admission_status: ADMISSION_STATUS_CLOSED,
            live_launch_allowed: false,
            disclosure_version: DISCLOSURE_VERSION,
            disclosure_accepted,
            bound_project_id,
            bound_volume_uuid,
            bound_inode,
            latest_lease,
            latest_verdict,
            reboot_recovery_required,
            known_residual_blocked,
        })
    }

    pub(crate) fn record_disclosure_with_bound(
        &self,
        input: &Tier1aDisclosureAcceptInput,
        bound: Option<(i64, String, u64)>,
    ) -> Result<Tier1aHostSnapshot> {
        assert_macos_tier1a_platform(true)?;
        let _lock = self.guard.lock().map_err(|_| "状态锁不可用")?;
        mac::write_offline_ack(
            &self.ui_ack_root,
            &self.domain_root,
            self.forbidden_chat_only_root.as_deref(),
            input,
            bound.as_ref(),
        )?;
        drop(_lock);
        self.status_with_bound(bound)
    }

    pub(crate) fn recover_reboot_with_verified_evidence(
        &self,
        new_boot: &str,
        current_pin_sha256: &str,
        current_config_sha256: &str,
        bound: Option<(i64, String, u64)>,
        enforce_live_boot_uuid: bool,
    ) -> Result<Tier1aRebootRecoveryResult> {
        assert_macos_tier1a_platform(true)?;
        let _lock = self.guard.lock().map_err(|_| "状态锁不可用")?;
        let recovered_count = mac::reconcile_verified_reboot(
            &self.domain_root,
            self.forbidden_chat_only_root.as_deref(),
            new_boot,
            current_pin_sha256,
            current_config_sha256,
            enforce_live_boot_uuid,
        )?;
        drop(_lock);
        let snapshot = self.status_with_bound(bound)?;
        Ok(Tier1aRebootRecoveryResult {
            recovered_count,
            snapshot,
        })
    }

    pub(crate) fn recover_reboot_live_with_bound(
        &self,
        bound: Option<(i64, String, u64)>,
    ) -> Result<Tier1aRebootRecoveryResult> {
        assert_macos_tier1a_platform(true)?;
        let _lock = self.guard.lock().map_err(|_| "状态锁不可用")?;
        let blocking = mac::blocking_recovery_count_readonly(
            &self.domain_root,
            self.forbidden_chat_only_root.as_deref(),
        )?;
        if blocking == 0 {
            drop(_lock);
            let snapshot = self.status_with_bound(bound)?;
            return Ok(Tier1aRebootRecoveryResult {
                recovered_count: 0,
                snapshot,
            });
        }
        let boot = mac::current_boot_uuid()?;
        let (pin_sha256, config_sha256) = mac::load_verified_recovery_evidence(&self.domain_root)?;
        let recovered_count = mac::reconcile_verified_reboot(
            &self.domain_root,
            self.forbidden_chat_only_root.as_deref(),
            &boot,
            &pin_sha256,
            &config_sha256,
            true,
        )?;
        drop(_lock);
        let snapshot = self.status_with_bound(bound)?;
        Ok(Tier1aRebootRecoveryResult {
            recovered_count,
            snapshot,
        })
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn check_update_interlock(data_root: &Path) -> std::result::Result<(), String> {
    mac::check_update_interlock(data_root)
}

#[cfg(target_os = "macos")]
pub(crate) fn active_update_blockers(data_root: &Path) -> Vec<String> {
    match mac::check_update_interlock(data_root) {
        Ok(()) => Vec::new(),
        Err(reason) => vec![reason],
    }
}

#[cfg(target_os = "macos")]
fn resolve_verified_bound_project(core: &Core, project_id: Option<i64>) -> Option<(i64, String, u64)> {
    let pid = project_id?;
    let db = core.db().ok()?;
    let row: std::result::Result<(String, Option<String>, Option<String>), rusqlite::Error> =
        db.0.query_row(
            "SELECT canonical_path, volume_id, directory_id FROM project_folders WHERE project_id=?1",
            [pid],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        );
    let Ok((canonical_path, Some(volume_id), Some(directory_id))) = row else {
        return None;
    };
    let Ok(actual) = crate::project_folder::darwin_directory_identity(Path::new(&canonical_path))
    else {
        return None;
    };
    if actual.volume_uuid != volume_id || actual.inode.to_string() != directory_id {
        return None;
    }
    Some((pid, actual.volume_uuid, actual.inode))
}

#[tauri::command]
pub fn tier1a_host_status(
    window: tauri::WebviewWindow,
    project_id: Option<i64>,
    state: State<'_, Tier1aSurfaceState>,
) -> crate::Ipc<Tier1aHostSnapshot> {
    crate::only_main_window(&window)?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (project_id, state);
        return Err(PLATFORM_UNSUPPORTED_MSG.into());
    }
    #[cfg(target_os = "macos")]
    {
        let core = window.state::<Core>();
        let bound = resolve_verified_bound_project(&core, project_id);
        state.status_with_bound(bound).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn tier1a_record_disclosure(
    window: tauri::WebviewWindow,
    acceptance: Tier1aDisclosureAcceptInput,
    project_id: Option<i64>,
    state: State<'_, Tier1aSurfaceState>,
) -> crate::Ipc<Tier1aHostSnapshot> {
    crate::only_main_window(&window)?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (acceptance, project_id, state);
        return Err(PLATFORM_UNSUPPORTED_MSG.into());
    }
    #[cfg(target_os = "macos")]
    {
        let core = window.state::<Core>();
        let bound = resolve_verified_bound_project(&core, project_id);
        state
            .record_disclosure_with_bound(&acceptance, bound)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn tier1a_recover_reboot(
    window: tauri::WebviewWindow,
    project_id: Option<i64>,
    state: State<'_, Tier1aSurfaceState>,
) -> crate::Ipc<Tier1aRebootRecoveryResult> {
    crate::only_main_window(&window)?;
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (project_id, state);
        return Err(PLATFORM_UNSUPPORTED_MSG.into());
    }
    #[cfg(target_os = "macos")]
    {
        let core = window.state::<Core>();
        let bound = resolve_verified_bound_project(&core, project_id);
        state
            .recover_reboot_live_with_bound(bound)
            .map_err(|e| e.to_string())
    }
}

#[cfg(all(target_os = "macos", test))]
mod tests {
    use super::*;
    use crate::native::tier1a_runtime::Tier1aLedger;
    use serde_json::json;
    use std::fs;
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = fs::canonicalize(std::env::temp_dir()).unwrap();
        let p = base.join(format!(
            "libravion-t1a-fix-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&p).unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o700)).unwrap();
        p
    }

    fn seed_ledger_held(surface: &Tier1aSurfaceState, boot: &str, pin: &str, cfg: &str) {
        mac::create_private_dir_chain(surface.domain_root.parent().unwrap()).unwrap();
        let ledger =
            Tier1aLedger::open(&surface.domain_root, surface.forbidden_chat_only_root.as_deref())
                .unwrap();
        let gen = ledger.begin(boot, pin, cfg).unwrap();
        ledger.mark_held(gen, 4242, 4242).unwrap();
    }

    fn write_recovery_evidence(domain_root: &Path, pin: &str, cfg_bytes: &[u8]) {
        let cfg_dir = domain_root.join("codex-home");
        fs::create_dir_all(&cfg_dir).unwrap();
        fs::set_permissions(&cfg_dir, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(cfg_dir.join("config.toml"), cfg_bytes).unwrap();
        let evidence = json!({
            "schema": 1,
            "pinSha256": pin,
            "expectedConfigSha256": sha256_hex(cfg_bytes),
        });
        let p = domain_root.join("verified-pin.json");
        fs::write(&p, serde_json::to_vec(&evidence).unwrap()).unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o600)).unwrap();
    }

    #[test]
    fn f01_recovery_enforces_pin_config_boot_evidence_and_lock() {
        let root = unique_dir("f01");
        let surface = Tier1aSurfaceState::from_data_root(&root);
        let pin = "a".repeat(64);
        let cfg_bytes = b"sandbox_mode = 'read-only'\n";
        let cfg = sha256_hex(cfg_bytes);
        let bad_pin = "c".repeat(64);
        let bad_cfg = "d".repeat(64);
        let boot1 = "11111111-1111-4111-8111-111111111111";
        let boot2 = "22222222-2222-4222-8222-222222222222";

        seed_ledger_held(&surface, boot1, &pin, &cfg);

        // Read-only status projects HOST_LOST without mutating disk.
        let snap = surface.status_with_bound(None).unwrap();
        assert_eq!(snap.latest_lease.as_deref(), Some(LEASE_QUARANTINED));
        assert_eq!(snap.latest_verdict.as_deref(), Some("HOST_LOST"));
        assert!(snap.reboot_recovery_required);

        // Live recovery without verified-pin.json & config.toml MUST fail closed.
        assert!(surface.recover_reboot_live_with_bound(None).is_err());

        // Same boot rejected.
        assert!(surface
            .recover_reboot_with_verified_evidence(boot1, &pin, &cfg, None, false)
            .is_err());

        // Pin drift rejected.
        assert!(surface
            .recover_reboot_with_verified_evidence(boot2, &bad_pin, &cfg, None, false)
            .is_err());

        // Config SHA-256 drift rejected.
        assert!(surface
            .recover_reboot_with_verified_evidence(boot2, &pin, &bad_cfg, None, false)
            .is_err());

        // Missing/invalid digest rejected.
        assert!(surface
            .recover_reboot_with_verified_evidence(boot2, "", &cfg, None, false)
            .is_err());

        // Lock contention rejected and preserves quarantine.
        {
            let _held_lock = fs::File::open(&surface.domain_root).unwrap();
            _held_lock.try_lock().unwrap();
            assert!(surface
                .recover_reboot_with_verified_evidence(boot2, &pin, &cfg, None, false)
                .is_err());
        }

        // Tampered config.toml diverging from verified-pin.json MUST fail evidence check.
        write_recovery_evidence(&surface.domain_root, &pin, cfg_bytes);
        fs::write(surface.domain_root.join("codex-home/config.toml"), b"drifted = true\n").unwrap();
        assert!(mac::load_verified_recovery_evidence(&surface.domain_root).is_err());

        // Evidence file with matching config.toml that drifted from historical ledger rejected.
        write_recovery_evidence(&surface.domain_root, &pin, b"tampered = true\n");
        let (ev_pin, ev_cfg) = mac::load_verified_recovery_evidence(&surface.domain_root).unwrap();
        assert!(surface
            .recover_reboot_with_verified_evidence(boot2, &ev_pin, &ev_cfg, None, false)
            .is_err());

        // Still quarantined after every negative attempt!
        assert!(surface.status_with_bound(None).unwrap().reboot_recovery_required);

        // Exact matching evidence + new boot succeeds.
        write_recovery_evidence(&surface.domain_root, &pin, cfg_bytes);
        let (ev_pin, ev_cfg) = mac::load_verified_recovery_evidence(&surface.domain_root).unwrap();
        let recovered = surface
            .recover_reboot_with_verified_evidence(boot2, &ev_pin, &ev_cfg, None, false)
            .unwrap();
        assert_eq!(recovered.recovered_count, 1);
        assert!(!recovered.snapshot.reboot_recovery_required);
        assert_eq!(recovered.snapshot.latest_lease.as_deref(), Some(LEASE_RECOVERED));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn f01_live_boot_rejects_same_session_with_matching_evidence() {
        let root = unique_dir("f01-live-boot");
        let surface = Tier1aSurfaceState::from_data_root(&root);
        let boot = mac::current_boot_uuid().unwrap();
        let pin = "a".repeat(64);
        let cfg = b"sandbox_mode = 'read-only'\n";
        seed_ledger_held(&surface, &boot, &pin, &sha256_hex(cfg));
        write_recovery_evidence(&surface.domain_root, &pin, cfg);

        let err = surface.recover_reboot_live_with_bound(None).unwrap_err();
        assert!(err.to_string().contains("kern.bootsessionuuid 未变化"));
        assert!(surface.status_with_bound(None).unwrap().reboot_recovery_required);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn f01_live_boot_recovers_synthetic_prior_session_once() {
        let root = unique_dir("f01-prior");
        let surface = Tier1aSurfaceState::from_data_root(&root);
        let boot = mac::current_boot_uuid().unwrap();
        let mut prior = boot.clone();
        prior.replace_range(..1, if boot.starts_with('1') { "2" } else { "1" });
        let pin = "a".repeat(64);
        let cfg = b"sandbox_mode = 'read-only'\n";
        seed_ledger_held(&surface, &prior, &pin, &sha256_hex(cfg));
        write_recovery_evidence(&surface.domain_root, &pin, cfg);

        let result = surface.recover_reboot_live_with_bound(None).unwrap();
        assert_eq!(result.recovered_count, 1);
        assert_eq!(result.snapshot.latest_lease.as_deref(), Some(LEASE_RECOVERED));
        assert_eq!(surface.recover_reboot_live_with_bound(None).unwrap().recovered_count, 0);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn f02_update_interlock_checks_owner_and_sidecars_before_first_database() {
        let root = unique_dir("f02-init");
        let surface = Tier1aSurfaceState::from_data_root(&root);
        let domain = &surface.domain_root;
        mac::create_private_dir_chain(domain).unwrap();
        assert!(check_update_interlock(&root).is_ok());
        {
            let owner = fs::File::open(domain).unwrap();
            owner.try_lock().unwrap();
            assert!(check_update_interlock(&root).unwrap_err().contains("锁争用"));
            assert_eq!(active_update_blockers(&root).len(), 1);
        }
        for name in ["lease.sqlite3-wal", "lease.sqlite3-shm", "lease.sqlite3-journal"] {
            let path = domain.join(name);
            fs::write(&path, b"").unwrap();
            assert!(check_update_interlock(&root).is_err());
            fs::remove_file(&path).unwrap();
            symlink("missing", &path).unwrap();
            assert!(check_update_interlock(&root).is_err());
            fs::remove_file(path).unwrap();
        }
        assert!(check_update_interlock(&root).is_ok());
        assert_eq!(fs::read_dir(domain).unwrap().count(), 0);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn f02_update_interlock_blocks_quarantined_residual_unknown_corrupt_symlink_and_lock() {
        let root = unique_dir("f02");
        let surface = Tier1aSurfaceState::from_data_root(&root);
        let pin = "a".repeat(64);
        let cfg = "b".repeat(64);
        let boot1 = "11111111-1111-4111-8111-111111111111";
        let boot2 = "22222222-2222-4222-8222-222222222222";

        // Absent ledger -> allowed.
        assert!(check_update_interlock(&root).is_ok());
        assert!(active_update_blockers(&root).is_empty());

        // HELD / STARTING -> blocked.
        seed_ledger_held(&surface, boot1, &pin, &cfg);
        assert!(check_update_interlock(&root).is_err());
        assert_eq!(active_update_blockers(&root).len(), 1);

        // Lock contention -> blocked.
        {
            let lock_file = fs::File::open(&surface.domain_root).unwrap();
            lock_file.try_lock().unwrap();
            let err = check_update_interlock(&root).unwrap_err();
            assert!(err.contains("锁争用"));
        }

        // Recovered by verified reboot -> allowed.
        surface
            .recover_reboot_with_verified_evidence(boot2, &pin, &cfg, None, false)
            .unwrap();
        assert!(check_update_interlock(&root).is_ok());

        // Even with a valid idle database, reject dangling sidecar links.
        let journal = surface.domain_root.join("lease.sqlite3-journal");
        symlink("missing", &journal).unwrap();
        assert!(check_update_interlock(&root).unwrap_err().contains("符号链接"));
        fs::remove_file(journal).unwrap();
        assert!(check_update_interlock(&root).is_ok());

        // Known residual -> blocked.
        {
            let ledger =
                Tier1aLedger::open(&surface.domain_root, surface.forbidden_chat_only_root.as_deref())
                    .unwrap();
            let gen = ledger.begin(boot2, &pin, &cfg).unwrap();
            ledger.mark_held(gen, 5151, 5151).unwrap();
            ledger.db.execute(
                "UPDATE runtime SET lease='TIER1A_KNOWN_RESIDUAL_DETECTED' WHERE generation=?1",
                [gen],
            ).unwrap();
        }
        assert!(check_update_interlock(&root).is_err());

        // Unknown lease state -> blocked.
        {
            let db = rusqlite::Connection::open(surface.domain_root.join("lease.sqlite3")).unwrap();
            db.execute(
                "UPDATE runtime SET lease='MYSTERY_STATE' WHERE generation=(SELECT MAX(generation) FROM runtime)",
                [],
            )
            .unwrap();
        }
        assert!(check_update_interlock(&root).is_err());

        // Corrupt SQLite -> blocked.
        fs::write(surface.domain_root.join("lease.sqlite3"), b"not-a-sqlite-db").unwrap();
        assert!(check_update_interlock(&root).is_err());

        // Symlink ledger -> blocked.
        let outside = root.join("outside.sqlite3");
        fs::write(&outside, b"").unwrap();
        fs::remove_file(surface.domain_root.join("lease.sqlite3")).unwrap();
        symlink(&outside, surface.domain_root.join("lease.sqlite3")).unwrap();
        assert!(check_update_interlock(&root).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn f03_offline_ui_ack_never_touches_formal_ledger_and_detects_content_or_identity_drift() {
        let root = unique_dir("f03");
        let surface = Tier1aSurfaceState::from_data_root(&root);
        let formal_pin = "1".repeat(64);
        let formal_summary = "2".repeat(64);
        let content_sha = host_disclosure_content_sha256();
        assert_eq!(
            content_sha,
            "35571fa73ff9b2ffae7c2481e5e0f87ec6f6fd288607d46e97e98854af833724"
        );

        // First: offline UI ack does NOT create tier1a-v1/ or lease.sqlite3.
        assert!(!surface.domain_root.exists());
        let snap0 = surface.status_with_bound(None).unwrap();
        assert!(!snap0.disclosure_accepted);
        assert!(!surface.domain_root.exists());

        // Injected pinSha256/summarySha256 rejected.
        assert!(serde_json::from_value::<Tier1aDisclosureAcceptInput>(json!({
            "disclosureVersion": DISCLOSURE_VERSION,
            "acceptedBy": "local-user",
            "acceptedAt": "2026-12-26T00:00:00Z",
            "contentSha256": content_sha,
            "pinSha256": "0".repeat(64)
        }))
        .is_err());

        // Drifted contentSha256 rejected.
        assert!(surface
            .record_disclosure_with_bound(
                &Tier1aDisclosureAcceptInput {
                    disclosure_version: DISCLOSURE_VERSION.into(),
                    accepted_by: "local-user".into(),
                    accepted_at: "2026-12-26T00:00:00Z".into(),
                    content_sha256: "f".repeat(64),
                },
                None
            )
            .is_err());

        // Pre-seed formal authorization record inside tier1a-v1/lease.sqlite3.
        mac::create_private_dir_chain(surface.domain_root.parent().unwrap()).unwrap();
        let ledger_path = surface.domain_root.join("lease.sqlite3");
        {
            let ledger =
                Tier1aLedger::open(&surface.domain_root, surface.forbidden_chat_only_root.as_deref())
                    .unwrap();
            ledger
                .record_risk_acceptance(
                    DISCLOSURE_VERSION,
                    &formal_pin,
                    "formal-human-signer",
                    &formal_summary,
                )
                .unwrap();
        }
        let formal_bytes_before = fs::read(&ledger_path).unwrap();

        // Record offline UI acknowledgement bound to project 7.
        let bound_a = (7i64, "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE".to_owned(), 100u64);
        let bound_b = (7i64, "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE".to_owned(), 200u64);
        let snap_ack = surface
            .record_disclosure_with_bound(
                &Tier1aDisclosureAcceptInput {
                    disclosure_version: DISCLOSURE_VERSION.into(),
                    accepted_by: "local-user".into(),
                    accepted_at: "2026-12-26T00:00:00Z".into(),
                    content_sha256: content_sha.clone(),
                },
                Some(bound_a.clone()),
            )
            .unwrap();
        assert!(snap_ack.disclosure_accepted);
        assert!(!snap_ack.live_launch_allowed);
        assert_eq!(snap_ack.admission_status, ADMISSION_STATUS_CLOSED);
        assert!(surface.ui_ack_root.join("acknowledgement.json").is_file());

        // Formal ledger MUST remain byte-for-byte identical!
        assert_eq!(fs::read(&ledger_path).unwrap(), formal_bytes_before);

        // Identity drift (different directory inode) invalidates ack -> must re-confirm.
        assert!(!surface
            .status_with_bound(Some(bound_b))
            .unwrap()
            .disclosure_accepted);
        assert!(!surface.status_with_bound(None).unwrap().disclosure_accepted);

        // Matching bound identity stays accepted.
        assert!(surface
            .status_with_bound(Some(bound_a.clone()))
            .unwrap()
            .disclosure_accepted);

        // Content drift inside stored acknowledgement invalidates ack -> must re-confirm.
        let ack_file = surface.ui_ack_root.join("acknowledgement.json");
        let mut ack_json: serde_json::Value =
            serde_json::from_slice(&fs::read(&ack_file).unwrap()).unwrap();
        ack_json["contentSha256"] = json!("e".repeat(64));
        fs::write(&ack_file, serde_json::to_vec(&ack_json).unwrap()).unwrap();
        fs::set_permissions(&ack_file, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(!surface
            .status_with_bound(Some(bound_a))
            .unwrap()
            .disclosure_accepted);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn f05_non_macos_platform_gate_fails_closed() {
        let err = assert_macos_tier1a_platform(false).unwrap_err();
        assert!(err.to_string().contains("macOS"));
        assert!(assert_macos_tier1a_platform(true).is_ok());
    }
}
