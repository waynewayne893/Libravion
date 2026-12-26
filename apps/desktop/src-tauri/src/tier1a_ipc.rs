//! Non-live desktop IPC surface for Stage 01 disclosure, snapshot inspection,
//! directory identity mapping, and verified-reboot recovery.
//!
//! Strictly keeps admission closed (`"disabled_pending_auth_b4"`) and
//! `liveLaunchAllowed = false`. Contains zero live Provider launch paths.

use crate::{Core, Result};
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, DirBuilder, File},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, State};

#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};

pub(crate) const DISCLOSURE_VERSION: &str = "tier1a-non-containment-v1";
pub(crate) const ADMISSION_STATUS_CLOSED: &str = "disabled_pending_auth_b4";
pub(crate) const LEASE_QUARANTINED: &str = "QUARANTINED";
pub(crate) const LEASE_KNOWN_RESIDUAL: &str = "TIER1A_KNOWN_RESIDUAL_DETECTED";
pub(crate) const LEASE_RECOVERED: &str = "RECOVERED_BY_VERIFIED_REBOOT";

const CANONICAL_DISCLOSURE_SUMMARY: &str = concat!(
    "version=tier1a-non-containment-v1;",
    "mode=non-containment;",
    "safeguards=SG-01,SG-02,SG-03,SG-04,SG-05,SG-06,SG-07,SG-08,SG-09,SG-10;",
    "residual_risks=RR-A1,RR-A2,RR-A3,RR-A4,RR-A5,RR-A6;",
    "deferred_debt=TD-01,TD-02,TD-03,TD-04,TD-05,TD-06"
);

#[cfg(target_os = "macos")]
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

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn same_digest(expected: &str, actual: &str) -> bool {
    expected.len() == actual.len()
        && expected
            .bytes()
            .zip(actual.bytes())
            .all(|(a, b)| a.to_ascii_lowercase() == b.to_ascii_lowercase())
}

pub(crate) fn host_non_live_pin_sha256() -> String {
    let material = format!(
        "libravion-tier1a-non-live-host-pin-v1:{}:{DISCLOSURE_VERSION}",
        env!("CARGO_PKG_VERSION")
    );
    sha256_hex(material.as_bytes())
}

pub(crate) fn host_disclosure_summary_sha256() -> String {
    sha256_hex(CANONICAL_DISCLOSURE_SUMMARY.as_bytes())
}

fn valid_boot_uuid(id: &str) -> bool {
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

#[cfg(target_os = "macos")]
fn current_boot_uuid() -> Result<String> {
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

#[cfg(not(target_os = "macos"))]
fn current_boot_uuid() -> Result<String> {
    Err("当前平台不支持 macOS 重启核验恢复".into())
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
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tier1aRebootRecoveryResult {
    pub recovered_count: usize,
    pub snapshot: Tier1aHostSnapshot,
}

pub struct Tier1aSurfaceState {
    domain_root: PathBuf,
    forbidden_chat_only_root: Option<PathBuf>,
    guard: Mutex<()>,
}

impl Tier1aSurfaceState {
    pub fn new(domain_root: PathBuf, forbidden_chat_only_root: Option<PathBuf>) -> Self {
        Self {
            domain_root,
            forbidden_chat_only_root,
            guard: Mutex::new(()),
        }
    }

    pub fn from_data_root(data_root: &Path) -> Self {
        let base = data_root.join("providers").join("codex");
        Self::new(
            base.join("tier1a-v1"),
            Some(base.join("state-v1").join("chat-only")),
        )
    }

    fn open_store(&self) -> Result<HostLedger> {
        HostLedger::open(&self.domain_root, self.forbidden_chat_only_root.as_deref())
    }

    pub(crate) fn status_with_bound(
        &self,
        bound: Option<(i64, String, u64)>,
    ) -> Result<Tier1aHostSnapshot> {
        let _lock = self.guard.lock().map_err(|_| "状态锁不可用")?;
        let store = self.open_store()?;
        store.snapshot(bound)
    }

    pub(crate) fn record_disclosure_with_bound(
        &self,
        input: &Tier1aDisclosureAcceptInput,
        bound: Option<(i64, String, u64)>,
    ) -> Result<Tier1aHostSnapshot> {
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
        let _lock = self.guard.lock().map_err(|_| "状态锁不可用")?;
        let store = self.open_store()?;
        store.record_risk_acceptance(
            DISCLOSURE_VERSION,
            &host_non_live_pin_sha256(),
            accepted_by,
            &host_disclosure_summary_sha256(),
        )?;
        store.snapshot(bound)
    }

    pub(crate) fn recover_reboot_with_boot_and_bound(
        &self,
        new_boot: &str,
        bound: Option<(i64, String, u64)>,
    ) -> Result<Tier1aRebootRecoveryResult> {
        let _lock = self.guard.lock().map_err(|_| "状态锁不可用")?;
        let store = self.open_store()?;
        let recovered_count = store.reconcile_verified_reboot(new_boot)?;
        let snapshot = store.snapshot(bound)?;
        Ok(Tier1aRebootRecoveryResult {
            recovered_count,
            snapshot,
        })
    }
}

#[cfg(unix)]
fn ensure_private_dir(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err("隔离状态目录必须是普通目录".into());
    }
    if (meta.mode() & 0o777) != 0o700 {
        return Err("隔离状态目录权限必须为 0700".into());
    }
    #[cfg(target_os = "macos")]
    {
        // SAFETY: geteuid is always safe to call.
        let uid = unsafe { geteuid() };
        if meta.uid() != uid {
            return Err("隔离状态目录属主不匹配".into());
        }
    }
    Ok(())
}

#[cfg(not(unix))]
fn ensure_private_dir(path: &Path) -> Result<()> {
    if !path.is_dir() {
        return Err("隔离状态目录必须是普通目录".into());
    }
    Ok(())
}

fn ensure_disjoint_domain(domain_root: &Path, forbidden_chat_only_root: Option<&Path>) -> Result<()> {
    let canonical = fs::canonicalize(domain_root)?;
    let s = canonical.to_string_lossy().replace('\\', "/");
    if s.ends_with("/chat-only") || s.contains("/chat-only/") {
        return Err("Tier 1A 域不得指向或位于 chat-only 目录内".into());
    }
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        let desktop_codex = home.join(".codex");
        if let Ok(dc) = fs::canonicalize(&desktop_codex) {
            if canonical.starts_with(&dc) || dc.starts_with(&canonical) {
                return Err("Tier 1A 域不得与 ~/.codex 重叠".into());
            }
        }
    }
    if let Some(forbidden) = forbidden_chat_only_root {
        let fc = fs::canonicalize(forbidden).unwrap_or_else(|_| forbidden.to_path_buf());
        if canonical.starts_with(&fc) || fc.starts_with(&canonical) {
            return Err("Tier 1A 域不得与受保护的 chat-only 域重叠".into());
        }
    }
    Ok(())
}

fn create_private_parents(path: &Path) -> Result<()> {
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
        #[cfg(unix)]
        match DirBuilder::new().mode(0o700).create(&dir) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
        #[cfg(not(unix))]
        match fs::create_dir(&dir) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

struct HostLedger {
    db: Connection,
    _owner: Option<File>,
}

impl HostLedger {
    fn open(domain_root: &Path, forbidden_chat_only_root: Option<&Path>) -> Result<Self> {
        let fresh = if domain_root.exists() {
            false
        } else {
            if let Some(parent) = domain_root.parent() {
                create_private_parents(parent)?;
            }
            #[cfg(unix)]
            match DirBuilder::new().mode(0o700).create(domain_root) {
                Ok(()) => true,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => false,
                Err(e) => return Err(e.into()),
            }
            #[cfg(not(unix))]
            match fs::create_dir(domain_root) {
                Ok(()) => true,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => false,
                Err(e) => return Err(e.into()),
            }
        };
        ensure_private_dir(domain_root)?;
        ensure_disjoint_domain(domain_root, forbidden_chat_only_root)?;

        #[cfg(unix)]
        let owner = {
            let file = fs::OpenOptions::new()
                .read(true)
                .custom_flags(0x0100) // O_NOFOLLOW
                .open(domain_root)?;
            let until = std::time::Instant::now() + std::time::Duration::from_millis(500);
            let mut retries = 100;
            loop {
                match file.try_lock() {
                    Ok(()) => break,
                    Err(fs::TryLockError::WouldBlock)
                        if retries > 0 && std::time::Instant::now() < until =>
                    {
                        retries -= 1;
                        std::thread::sleep(std::time::Duration::from_millis(5));
                    }
                    Err(error) => return Err(error.into()),
                }
            }
            Some(file)
        };
        #[cfg(not(unix))]
        let owner = None;

        let db_path = domain_root.join("lease.sqlite3");
        let db_exists = db_path.exists();
        #[cfg(unix)]
        let mut flags = OpenFlags::SQLITE_OPEN_NOFOLLOW | OpenFlags::SQLITE_OPEN_READ_WRITE;
        #[cfg(not(unix))]
        let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE;
        if fresh || !db_exists {
            flags |= OpenFlags::SQLITE_OPEN_CREATE;
        }
        let db = Connection::open_with_flags(&db_path, flags)?;
        db.busy_timeout(std::time::Duration::from_millis(200))?;
        db.execute_batch(
            "PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;",
        )?;

        if fresh || !db_exists {
            db.execute_batch(
                "BEGIN IMMEDIATE;
                CREATE TABLE risk_acceptance(
                  id INTEGER PRIMARY KEY CHECK(id=1),
                  disclosure_version TEXT NOT NULL,
                  pin_sha256 TEXT NOT NULL,
                  accepted_at INTEGER NOT NULL,
                  accepted_by TEXT NOT NULL,
                  summary_sha256 TEXT NOT NULL
                );
                CREATE TABLE runtime(
                  generation INTEGER PRIMARY KEY AUTOINCREMENT,
                  boot TEXT NOT NULL,
                  pin TEXT NOT NULL,
                  config_sha256 TEXT NOT NULL,
                  pid INTEGER,
                  pgid INTEGER,
                  root TEXT NOT NULL DEFAULT 'UNKNOWN',
                  verdict TEXT NOT NULL DEFAULT 'UNKNOWN',
                  lease TEXT NOT NULL DEFAULT 'STARTING',
                  reason TEXT,
                  fork_observed INTEGER NOT NULL DEFAULT 0,
                  residual_count INTEGER NOT NULL DEFAULT 0
                );
                CREATE UNIQUE INDEX tier1a_owner ON runtime((1))
                  WHERE lease NOT IN ('TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN','RECOVERED_BY_VERIFIED_REBOOT');
                CREATE TABLE request(
                  generation INTEGER NOT NULL REFERENCES runtime,
                  id TEXT PRIMARY KEY,
                  stage TEXT NOT NULL,
                  status TEXT NOT NULL DEFAULT 'RUNNING',
                  detail TEXT
                );
                CREATE TABLE recovery(
                  generation INTEGER PRIMARY KEY REFERENCES runtime,
                  new_boot TEXT NOT NULL
                );
                PRAGMA user_version=1;
                COMMIT;",
            )?;
        }

        if db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? != 1
            || db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? != "ok"
            || db.prepare("PRAGMA foreign_key_check")?.exists([])?
            || db
                .prepare(
                    "SELECT 1 FROM runtime WHERE lease NOT IN (
                        'STARTING','HELD','QUARANTINED',
                        'TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN',
                        'TIER1A_KNOWN_RESIDUAL_DETECTED',
                        'RECOVERED_BY_VERIFIED_REBOOT'
                    )
                    OR (lease='TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN' AND (verdict!='PGRP_CONFIRMED_RESIDUALS_UNKNOWN' OR residual_count!=0))
                    OR (lease='RECOVERED_BY_VERIFIED_REBOOT' AND NOT EXISTS(SELECT 1 FROM recovery r WHERE r.generation=runtime.generation AND lower(r.new_boot)<>lower(boot)))",
                )?
                .exists([])?
        {
            return Err("Tier 1A 账本完整性未确认".into());
        }

        {
            let mut stmt =
                db.prepare("SELECT boot, new_boot FROM runtime JOIN recovery USING(generation)")?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                if !valid_boot_uuid(&row.get::<_, String>(0)?)
                    || !valid_boot_uuid(&row.get::<_, String>(1)?)
                {
                    return Err("Tier 1A 重启记录无效".into());
                }
            }
        }

        let tx = db.unchecked_transaction()?;
        tx.execute(
            "UPDATE request SET status='UNKNOWN' WHERE status='RUNNING'",
            [],
        )?;
        tx.execute(
            "UPDATE runtime SET lease='QUARANTINED', reason='HOST_LOST', root='UNKNOWN', verdict='EXIT_UNCERTAIN' WHERE lease IN ('STARTING','HELD')",
            [],
        )?;
        tx.commit()?;

        Ok(Self { db, _owner: owner })
    }

    fn record_risk_acceptance(
        &self,
        disclosure_version: &str,
        pin_sha256: &str,
        accepted_by: &str,
        summary_sha256: &str,
    ) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO risk_acceptance(id,disclosure_version,pin_sha256,accepted_at,accepted_by,summary_sha256)
             VALUES(1,?1,?2,unixepoch(),?3,?4)",
            params![
                disclosure_version,
                pin_sha256.to_ascii_lowercase(),
                accepted_by,
                summary_sha256.to_ascii_lowercase()
            ],
        )?;
        Ok(())
    }

    fn disclosure_accepted(&self) -> bool {
        let expected_pin = host_non_live_pin_sha256();
        let expected_summary = host_disclosure_summary_sha256();
        let row: std::result::Result<(String, String, String), rusqlite::Error> = self.db.query_row(
            "SELECT disclosure_version, pin_sha256, summary_sha256 FROM risk_acceptance WHERE id=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        );
        match row {
            Ok((version, pin, summary)) => {
                version == DISCLOSURE_VERSION
                    && same_digest(&pin, &expected_pin)
                    && same_digest(&summary, &expected_summary)
            }
            Err(_) => false,
        }
    }

    fn latest_state(&self) -> Result<(Option<String>, Option<String>)> {
        match self.db.query_row(
            "SELECT lease, verdict FROM runtime ORDER BY generation DESC LIMIT 1",
            [],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        ) {
            Ok((lease, verdict)) => Ok((Some(lease), Some(verdict))),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok((None, None)),
            Err(err) => Err(err.into()),
        }
    }

    fn snapshot(&self, bound: Option<(i64, String, u64)>) -> Result<Tier1aHostSnapshot> {
        let (latest_lease, latest_verdict) = self.latest_state()?;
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
            disclosure_accepted: self.disclosure_accepted(),
            bound_project_id,
            bound_volume_uuid,
            bound_inode,
            latest_lease,
            latest_verdict,
            reboot_recovery_required,
            known_residual_blocked,
        })
    }

    fn reconcile_verified_reboot(&self, new_boot: &str) -> Result<usize> {
        if !valid_boot_uuid(new_boot) {
            return Err("重启核验 boot UUID 格式无效".into());
        }
        let lower_boot = new_boot.to_ascii_lowercase();
        let tx = self.db.unchecked_transaction()?;
        let blocking: Vec<(i64, String)> = {
            let mut stmt = tx.prepare(
                "SELECT generation, boot FROM runtime
                 WHERE lease IN ('QUARANTINED','TIER1A_KNOWN_RESIDUAL_DETECTED')
                 ORDER BY generation",
            )?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            out
        };
        if blocking.is_empty() {
            return Ok(0);
        }
        for (_, orig_boot) in &blocking {
            if !valid_boot_uuid(orig_boot) || orig_boot.eq_ignore_ascii_case(&lower_boot) {
                return Err("系统尚未重启（kern.bootsessionuuid 未变化），拒绝恢复".into());
            }
        }
        for (gen, _) in &blocking {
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

#[cfg(not(target_os = "macos"))]
fn resolve_verified_bound_project(_core: &Core, _project_id: Option<i64>) -> Option<(i64, String, u64)> {
    None
}

#[tauri::command]
pub fn tier1a_host_status(
    window: tauri::WebviewWindow,
    project_id: Option<i64>,
    state: State<'_, Tier1aSurfaceState>,
) -> crate::Ipc<Tier1aHostSnapshot> {
    crate::only_main_window(&window)?;
    let core = window.state::<Core>();
    let bound = resolve_verified_bound_project(&core, project_id);
    state.status_with_bound(bound).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tier1a_record_disclosure(
    window: tauri::WebviewWindow,
    acceptance: Tier1aDisclosureAcceptInput,
    project_id: Option<i64>,
    state: State<'_, Tier1aSurfaceState>,
) -> crate::Ipc<Tier1aHostSnapshot> {
    crate::only_main_window(&window)?;
    let core = window.state::<Core>();
    let bound = resolve_verified_bound_project(&core, project_id);
    state
        .record_disclosure_with_bound(&acceptance, bound)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tier1a_recover_reboot(
    window: tauri::WebviewWindow,
    project_id: Option<i64>,
    state: State<'_, Tier1aSurfaceState>,
) -> crate::Ipc<Tier1aRebootRecoveryResult> {
    crate::only_main_window(&window)?;
    let boot = current_boot_uuid().map_err(|e| e.to_string())?;
    let core = window.state::<Core>();
    let bound = resolve_verified_bound_project(&core, project_id);
    state
        .recover_reboot_with_boot_and_bound(&boot, bound)
        .map_err(|e| e.to_string())
}

#[cfg(all(target_os = "macos", test))]
mod tests {
    use super::*;
    use crate::native::tier1a_host::Tier1aHostFacade;
    use crate::native::tier1a_runtime::{MacEngineeringHostContract, Tier1aLedger};
    use serde_json::json;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = fs::canonicalize(std::env::temp_dir()).unwrap();
        let p = base.join(format!(
            "libravion-t1a-ipc-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&p).unwrap();
        let _ = fs::set_permissions(&p, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        p
    }

    #[test]
    fn snapshot_has_exact_eleven_contract_fields_and_stays_closed() {
        let root = unique_dir("snap");
        let surface = Tier1aSurfaceState::from_data_root(&root);
        let snap = surface.status_with_bound(None).unwrap();
        let v = serde_json::to_value(&snap).unwrap();
        let mut keys: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        let mut expected = vec![
            "admissionStatus",
            "liveLaunchAllowed",
            "disclosureVersion",
            "disclosureAccepted",
            "boundProjectId",
            "boundVolumeUuid",
            "boundInode",
            "latestLease",
            "latestVerdict",
            "rebootRecoveryRequired",
            "knownResidualBlocked",
        ];
        expected.sort();
        assert_eq!(keys, expected);
        assert_eq!(v["admissionStatus"], json!("disabled_pending_auth_b4"));
        assert_eq!(v["liveLaunchAllowed"], json!(false));
        assert_eq!(v["disclosureVersion"], json!("tier1a-non-containment-v1"));
        assert_eq!(v["disclosureAccepted"], json!(false));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn disclosure_uses_host_digests_and_rejects_injected_fields() {
        let root = unique_dir("disc");
        let surface = Tier1aSurfaceState::from_data_root(&root);

        // Unknown fields (pinSha256 / summarySha256) must fail deserialization.
        let forged_pin = serde_json::from_value::<Tier1aDisclosureAcceptInput>(json!({
            "disclosureVersion": DISCLOSURE_VERSION,
            "acceptedBy": "local-user",
            "acceptedAt": "2026-12-26T00:00:00Z",
            "pinSha256": "0".repeat(64)
        }));
        assert!(forged_pin.is_err());

        let forged_summary = serde_json::from_value::<Tier1aDisclosureAcceptInput>(json!({
            "disclosureVersion": DISCLOSURE_VERSION,
            "acceptedBy": "local-user",
            "acceptedAt": "2026-12-26T00:00:00Z",
            "summarySha256": "f".repeat(64)
        }));
        assert!(forged_summary.is_err());

        // Wrong version / empty acceptedBy rejected.
        assert!(surface
            .record_disclosure_with_bound(
                &Tier1aDisclosureAcceptInput {
                    disclosure_version: "wrong-v2".into(),
                    accepted_by: "local-user".into(),
                    accepted_at: "2026-12-26T00:00:00Z".into(),
                },
                None
            )
            .is_err());
        assert!(surface
            .record_disclosure_with_bound(
                &Tier1aDisclosureAcceptInput {
                    disclosure_version: DISCLOSURE_VERSION.into(),
                    accepted_by: "   ".into(),
                    accepted_at: "2026-12-26T00:00:00Z".into(),
                },
                None
            )
            .is_err());

        // Valid UI acceptance payload records host-derived digests.
        let snap = surface
            .record_disclosure_with_bound(
                &Tier1aDisclosureAcceptInput {
                    disclosure_version: DISCLOSURE_VERSION.into(),
                    accepted_by: "local-user".into(),
                    accepted_at: "2026-12-26T00:00:00Z".into(),
                },
                None,
            )
            .unwrap();
        assert!(snap.disclosure_accepted);
        assert!(!snap.live_launch_allowed);
        assert_eq!(snap.admission_status, "disabled_pending_auth_b4");

        // Cross-check exact persisted row against host facade ledger.
        let facade = Tier1aHostFacade::open(&surface.domain_root, surface.forbidden_chat_only_root.as_deref()).unwrap();
        let rec = facade.check_disclosure_and_pin(&host_non_live_pin_sha256()).unwrap();
        assert_eq!(rec.disclosure_version, DISCLOSURE_VERSION);
        assert_eq!(rec.accepted_by, "local-user");
        assert!(same_digest(&rec.summary_sha256, &host_disclosure_summary_sha256()));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn interops_with_tier1a_ledger_for_host_lost_and_reboot_recovery() {
        let root = unique_dir("reboot");
        let surface = Tier1aSurfaceState::from_data_root(&root);
        let pin = host_non_live_pin_sha256();
        let cfg = "b".repeat(64);
        let boot1 = "11111111-1111-4111-8111-111111111111";
        let boot2 = "22222222-2222-4222-8222-222222222222";

        {
            create_private_parents(surface.domain_root.parent().unwrap()).unwrap();
            let ledger = Tier1aLedger::open(&surface.domain_root, surface.forbidden_chat_only_root.as_deref()).unwrap();
            let gen = ledger.begin(boot1, &pin, &cfg).unwrap();
            ledger.mark_held(gen, 9999, 9999).unwrap();
        }
        let quarantined = surface.status_with_bound(None).unwrap();
        assert_eq!(quarantined.latest_lease.as_deref(), Some(LEASE_QUARANTINED));
        assert_eq!(quarantined.latest_verdict.as_deref(), Some("EXIT_UNCERTAIN"));
        assert!(quarantined.reboot_recovery_required);
        assert!(!quarantined.known_residual_blocked);

        // Same boot must be rejected.
        assert!(surface.recover_reboot_with_boot_and_bound(boot1, None).is_err());

        // New verified boot recovers the quarantined row.
        let recovered = surface.recover_reboot_with_boot_and_bound(boot2, None).unwrap();
        assert_eq!(recovered.recovered_count, 1);
        assert!(!recovered.snapshot.reboot_recovery_required);
        assert_eq!(recovered.snapshot.latest_lease.as_deref(), Some(LEASE_RECOVERED));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_chat_only_domain_overlap() {
        let root = unique_dir("overlap");
        let chat_only = root.join("chat-only");
        fs::create_dir_all(&chat_only).unwrap();
        let _ = fs::set_permissions(&chat_only, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        let surface = Tier1aSurfaceState::new(chat_only.clone(), Some(chat_only.clone()));
        assert!(surface.status_with_bound(None).is_err());
        let nested = Tier1aSurfaceState::new(chat_only.join("nested"), Some(chat_only));
        assert!(nested.status_with_bound(None).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn bound_project_folder_identity_maps_and_rejects_replacement() {
        let root = unique_dir("bound");
        let ws = root.join("workspace");
        let moved = root.join("workspace-moved");
        fs::create_dir_all(&ws).unwrap();

        let mut store = crate::store::Store::open(&root.join("workspace.sqlite3")).unwrap();
        store
            .edit(crate::store::Edit::Project {
                name: "Test".into(),
            })
            .unwrap();
        let binding = store.bind_project_folder(1, ws.to_str().unwrap()).unwrap();
        assert_eq!(binding.project_id, 1);

        let verify_row = |store: &crate::store::Store| -> Option<(i64, String, u64)> {
            let row: std::result::Result<(String, Option<String>, Option<String>), rusqlite::Error> =
                store.0.query_row(
                    "SELECT canonical_path, volume_id, directory_id FROM project_folders WHERE project_id=1",
                    [],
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
            Some((1, actual.volume_uuid, actual.inode))
        };

        let surface = Tier1aSurfaceState::from_data_root(&root);
        let mapped = verify_row(&store).expect("identity should verify");
        let snap = surface.status_with_bound(Some(mapped)).unwrap();
        assert_eq!(snap.bound_project_id, Some(1));
        assert!(snap.bound_volume_uuid.as_deref().is_some_and(|u| u.len() == 36));
        assert!(snap.bound_inode.is_some_and(|i| i > 0));

        // Replacing directory at the same path must fail identity mapping.
        fs::rename(&ws, &moved).unwrap();
        fs::create_dir_all(&ws).unwrap();
        assert!(verify_row(&store).is_none());

        let _ = fs::remove_dir_all(&root);
    }
}
