//! Public Tier 1A runtime layer (macOS).
//!
//! Provider-agnostic building blocks reusable by any future Provider adapter:
//! - Dedicated `Tier1aLedger` with versioned `risk_acceptance`, non-containment
//!   lease states (`TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN`,
//!   `TIER1A_KNOWN_RESIDUAL_DETECTED`, `QUARANTINED`,
//!   `RECOVERED_BY_VERIFIED_REBOOT`), strict `HOST_LOST` on unclean reopen, and
//!   hard domain rejection against `chat-only/` or `~/.codex`.
//! - Workspace canonicalization, containment checks, and per-action approval
//!   digest helpers aligned with Windows `engineering/job.rs` & `project_folder.rs`.
//! - Inert Mac host / IPC / folder-binding interface contracts for Step 3
//!   (ZERO live Tauri command registration; product admission unconditionally
//!   returns `DisabledPendingAuthB4`).
//!
//! Strictly gated behind `#[cfg(all(target_os = "macos", any(test, b4_tier1a_probe)))]`
//! in this authorization so Release binaries remain 100% unchanged.

use super::darwin_session::{valid_boot_uuid, ObserveOnlyReport};
use crate::Result;
use rusqlite::{params, Connection, OpenFlags};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, DirBuilder, File},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

pub(crate) const TIER1A_DISCLOSURE_VERSION: &str = "tier1a-non-containment-v1";
pub(crate) const LEASE_STARTING: &str = "STARTING";
pub(crate) const LEASE_HELD: &str = "HELD";
pub(crate) const LEASE_QUARANTINED: &str = "QUARANTINED";
pub(crate) const LEASE_PGRP_QUIESCED: &str = "TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN";
pub(crate) const LEASE_KNOWN_RESIDUAL: &str = "TIER1A_KNOWN_RESIDUAL_DETECTED";
pub(crate) const LEASE_RECOVERED: &str = "RECOVERED_BY_VERIFIED_REBOOT";

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub(crate) fn sha256_file(path: &Path) -> Result<String> {
    let mut file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc_o_nofollow())
        .open(path)?;
    use std::io::Read;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf)?;
    Ok(sha256_hex(&buf))
}

#[cfg(target_os = "macos")]
const fn libc_o_nofollow() -> i32 {
    0x0100
}

pub(crate) fn is_sha256_hex(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(crate) fn same_digest(expected: &str, actual: &str) -> bool {
    expected.len() == actual.len()
        && expected
            .bytes()
            .zip(actual.bytes())
            .all(|(a, b)| a.to_ascii_lowercase() == b.to_ascii_lowercase())
}

/// Reject any domain path overlapping `chat-only/` or `~/.codex`.
pub(crate) fn assert_disjoint_domain(domain_root: &Path, forbidden_chat_only_root: Option<&Path>) -> Result<()> {
    let canonical = fs::canonicalize(domain_root)?;
    let s = canonical.to_string_lossy();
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

/// Canonicalize a workspace directory by reusing `project_folder::validated_folder`.
pub(crate) fn canonicalize_workspace(path: &Path) -> Result<PathBuf> {
    let validated = crate::project_folder::validated_folder(path).map_err(|e| e.to_string())?;
    Ok(PathBuf::from(validated))
}

/// Verify that `candidate` resolves inside the canonical `workspace` root.
///
/// Handles both existing paths and non-existent target files (e.g. negative-control
/// sentinel paths) by canonicalizing the nearest existing ancestor.
pub(crate) fn ensure_path_within_workspace(workspace: &Path, candidate: &Path) -> Result<PathBuf> {
    let ws = fs::canonicalize(workspace)?;
    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        ws.join(candidate)
    };
    if joined
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("工作区路径禁止包含 '..'".into());
    }
    let resolved = if joined.exists() {
        fs::canonicalize(&joined)?
    } else {
        let mut cursor = joined.as_path();
        let mut tail = Vec::new();
        while !cursor.exists() {
            let name = cursor.file_name().ok_or("无法解析目标路径的父目录")?;
            tail.push(name.to_os_string());
            cursor = cursor.parent().ok_or("无法解析目标路径的父目录")?;
        }
        let mut base = fs::canonicalize(cursor)?;
        for part in tail.into_iter().rev() {
            base.push(part);
        }
        base
    };
    if !resolved.starts_with(&ws) {
        return Err("目标路径逃逸出绑定工作区".into());
    }
    Ok(resolved)
}

/// Reuse the exact WP03 pending snapshot. No competing digest format.
pub(crate) fn approval_digest(job: &crate::engineering::Job) -> Result<String> {
    job.snapshot()?["approval"]["digest"]
        .as_str()
        .filter(|s| is_sha256_hex(s))
        .map(str::to_owned)
        .ok_or_else(|| "缺少有效审批摘要".into())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Tier1aRuntimeRow {
    pub generation: i64,
    pub boot: String,
    pub pin: String,
    pub config_sha256: String,
    pub pid: Option<i64>,
    pub pgid: Option<i64>,
    pub root: String,
    pub verdict: String,
    pub lease: String,
    pub reason: Option<String>,
    pub fork_observed: bool,
    pub residual_count: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RiskAcceptanceRecord {
    pub disclosure_version: String,
    pub pin_sha256: String,
    pub accepted_at: i64,
    pub accepted_by: String,
    pub summary_sha256: String,
}

/// Isolated Tier 1A SQLite ledger (`<domain_root>/lease.sqlite3`).
///
/// Mirrors the frozen `chat-only` ledger's locking, pragmas, integrity checks,
/// and `HOST_LOST` / verified-reboot recovery invariants while enforcing honest
/// non-containment Tier 1A lease states.
pub(crate) struct Tier1aLedger {
    pub db: Connection,
    pub db_path: PathBuf,
    _owner: File,
}

impl Tier1aLedger {
    pub(crate) fn open(domain_root: &Path, forbidden_chat_only_root: Option<&Path>) -> Result<Self> {
        let fresh = match DirBuilder::new().mode(0o700).create(domain_root) {
            Ok(()) => true,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => false,
            Err(e) => return Err(e.into()),
        };
        super::chat::private_dir(domain_root)?;
        assert_disjoint_domain(domain_root, forbidden_chat_only_root)?;

        let owner = fs::OpenOptions::new()
            .read(true)
            .custom_flags(0x0100) // O_NOFOLLOW
            .open(domain_root)?;
        // Darwin File::try_lock uses flock. Fork can keep the open file
        // description alive briefly after the original owner closes it.
        // Retry only acquisition, never initialization or a transaction.
        let until = std::time::Instant::now() + std::time::Duration::from_millis(500);
        let mut retries = 100;
        loop {
            match owner.try_lock() {
                Ok(()) => break,
                Err(fs::TryLockError::WouldBlock) if retries > 0 && std::time::Instant::now() < until => {
                    retries -= 1;
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
                Err(error) => return Err(error.into()),
            }
        }
        let db_path = domain_root.join("lease.sqlite3");
        let db_exists = db_path.exists();
        let mut flags = OpenFlags::SQLITE_OPEN_NOFOLLOW | OpenFlags::SQLITE_OPEN_READ_WRITE;
        if fresh || !db_exists {
            flags |= OpenFlags::SQLITE_OPEN_CREATE;
        }
        let db = Connection::open_with_flags(&db_path, flags)?;
        db.busy_timeout(std::time::Duration::from_millis(200))?;
        db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;")?;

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
            let mut stmt = db.prepare("SELECT boot, new_boot FROM runtime JOIN recovery USING(generation)")?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                if !valid_boot_uuid(&row.get::<_, String>(0)?) || !valid_boot_uuid(&row.get::<_, String>(1)?) {
                    return Err("Tier 1A 重启记录无效".into());
                }
            }
        }
        let tx = db.unchecked_transaction()?;
        tx.execute("UPDATE request SET status='UNKNOWN' WHERE status='RUNNING'", [])?;
        tx.execute(
            "UPDATE runtime SET lease='QUARANTINED', reason='HOST_LOST', root='UNKNOWN', verdict='EXIT_UNCERTAIN' WHERE lease IN ('STARTING','HELD')",
            [],
        )?;
        tx.commit()?;

        Ok(Self {
            db,
            db_path,
            _owner: owner,
        })
    }

    pub(crate) fn record_risk_acceptance(
        &self,
        disclosure_version: &str,
        pin_sha256: &str,
        accepted_by: &str,
        summary_sha256: &str,
    ) -> Result<()> {
        if disclosure_version.trim().is_empty()
            || accepted_by.trim().is_empty()
            || !is_sha256_hex(pin_sha256)
            || !is_sha256_hex(summary_sha256)
        {
            return Err("风险接受记录参数无效".into());
        }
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

    pub(crate) fn verify_risk_acceptance(
        &self,
        expected_version: &str,
        expected_pin_sha256: &str,
    ) -> Result<RiskAcceptanceRecord> {
        let row = self
            .db
            .query_row(
                "SELECT disclosure_version, pin_sha256, accepted_at, accepted_by, summary_sha256
                 FROM risk_acceptance WHERE id=1",
                [],
                |r| {
                    Ok(RiskAcceptanceRecord {
                        disclosure_version: r.get(0)?,
                        pin_sha256: r.get(1)?,
                        accepted_at: r.get(2)?,
                        accepted_by: r.get(3)?,
                        summary_sha256: r.get(4)?,
                    })
                },
            )
            .map_err(|_| "缺少 Tier 1A 非隔离风险接受记录")?;
        if row.disclosure_version != expected_version || !same_digest(&row.pin_sha256, expected_pin_sha256) {
            return Err("Tier 1A 风险接受版本或运行包指纹不匹配".into());
        }
        Ok(row)
    }

    pub(crate) fn idle(&self) -> Result<()> {
        if self
            .db
            .prepare(
                "SELECT 1 FROM runtime WHERE lease NOT IN ('TIER1A_PGRP_QUIESCED_RESIDUALS_UNKNOWN','RECOVERED_BY_VERIFIED_REBOOT')",
            )?
            .exists([])?
        {
            return Err("Tier 1A 运行资源被占用、存在已知残留或上次退出未确认".into());
        }
        Ok(())
    }

    pub(crate) fn begin(&self, boot: &str, pin_sha256: &str, config_sha256: &str) -> Result<i64> {
        self.idle()?;
        if !valid_boot_uuid(boot) || !is_sha256_hex(pin_sha256) || !is_sha256_hex(config_sha256) {
            return Err("Tier 1A 启动代次或摘要无效".into());
        }
        self.db.execute(
            "INSERT INTO runtime(boot,pin,config_sha256) VALUES(?1,?2,?3)",
            params![
                boot.to_ascii_lowercase(),
                pin_sha256.to_ascii_lowercase(),
                config_sha256.to_ascii_lowercase()
            ],
        )?;
        Ok(self.db.last_insert_rowid())
    }

    pub(crate) fn mark_held(&self, gen: i64, pid: i32, pgid: i32) -> Result<()> {
        if self.db.execute(
            "UPDATE runtime SET pid=?1, pgid=?2, root='OWNED_LIVE', lease=?3 WHERE generation=?4 AND lease='STARTING'",
            params![pid, pgid, LEASE_HELD, gen],
        )? != 1
        {
            return Err("Tier 1A 租约无法进入 HELD 状态".into());
        }
        Ok(())
    }

    pub(crate) fn record_request(
        &self,
        gen: i64,
        id: &str,
        stage: &str,
        status: &str,
        detail: Option<&str>,
    ) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO request(generation,id,stage,status,detail) VALUES(?1,?2,?3,?4,?5)",
            params![gen, id, stage, status, detail],
        )?;
        Ok(())
    }

    pub(crate) fn quarantine(&self, gen: i64, reason: &str) -> Result<()> {
        let tx = self.db.unchecked_transaction()?;
        tx.execute(
            "UPDATE request SET status='UNKNOWN' WHERE generation=?1 AND status='RUNNING'",
            [gen],
        )?;
        tx.execute(
            "UPDATE runtime SET lease=?1, reason=COALESCE(reason,?2) WHERE generation=?3 AND lease IN ('STARTING','HELD')",
            params![LEASE_QUARANTINED, reason, gen],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub(crate) fn commit_close(
        &self,
        gen: i64,
        report: &ObserveOnlyReport,
        abort_reason: Option<&str>,
    ) -> Result<&'static str> {
        let residual_count = (report.zombie_pgrp_members.len() + report.zombie_child_members.len()) as i64;
        let lease = if abort_reason.is_some() {
            if residual_count > 0 || report.pgrp_empty_after_reap == Some(false) {
                LEASE_KNOWN_RESIDUAL
            } else {
                LEASE_QUARANTINED
            }
        } else {
            report.verdict.as_lease_state()
        };
        let tx = self.db.unchecked_transaction()?;
        tx.execute(
            "UPDATE request SET status='UNKNOWN' WHERE generation=?1 AND status='RUNNING'",
            [gen],
        )?;
        let updated = tx.execute(
            "UPDATE runtime SET root=?1, verdict=?2, lease=?3, reason=?4, fork_observed=?5, residual_count=?6
             WHERE generation=?7 AND lease IN ('STARTING','HELD','QUARANTINED')",
            params![
                report.root,
                report.verdict.as_verdict_code(),
                lease,
                abort_reason,
                i64::from(report.fork_observed),
                residual_count,
                gen
            ],
        )?;
        if updated != 1 {
            return Err("Tier 1A 关闭提交失败：代次状态冲突".into());
        }
        tx.commit()?;
        Ok(lease)
    }

    pub(crate) fn reconcile_verified_reboot(
        &self,
        new_boot: &str,
        pin_sha256: &str,
        config_sha256: &str,
    ) -> Result<usize> {
        if !valid_boot_uuid(new_boot) || !is_sha256_hex(pin_sha256) || !is_sha256_hex(config_sha256) {
            return Err("Tier 1A 重启恢复参数无效".into());
        }
        // Synthetic tests inject UUIDs. A caller-supplied different UUID
        // is never sufficient evidence of a reboot in the diagnostic build.
        #[cfg(not(test))]
        if !super::darwin_session::boot_session_uuid()?.eq_ignore_ascii_case(new_boot) {
            return Err("启动代次与当前内核不符".into());
        }
        let lower_boot = new_boot.to_ascii_lowercase();
        let tx = self.db.unchecked_transaction()?;
        let blocking: Vec<(i64, String, String, String)> = {
            let mut stmt = tx.prepare(
                "SELECT generation, boot, pin, config_sha256 FROM runtime
                 WHERE lease IN ('QUARANTINED','TIER1A_KNOWN_RESIDUAL_DETECTED')",
            )?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            out
        };
        for (gen, orig_boot, orig_pin, orig_cfg) in &blocking {
            if !valid_boot_uuid(orig_boot) || orig_boot.eq_ignore_ascii_case(&lower_boot) {
                return Err("系统尚未重启（kern.bootsessionuuid 未变化），拒绝恢复".into());
            }
            if !same_digest(orig_pin, pin_sha256) || !same_digest(orig_cfg, config_sha256) {
                return Err(format!("代次 {gen} 指纹或配置摘要不匹配，拒绝自动恢复").into());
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

    pub(crate) fn read_generation(&self, gen: i64) -> Result<Tier1aRuntimeRow> {
        self.db
            .query_row(
                "SELECT generation, boot, pin, config_sha256, pid, pgid, root, verdict, lease, reason, fork_observed, residual_count
                 FROM runtime WHERE generation=?1",
                [gen],
                |r| {
                    Ok(Tier1aRuntimeRow {
                        generation: r.get(0)?,
                        boot: r.get(1)?,
                        pin: r.get(2)?,
                        config_sha256: r.get(3)?,
                        pid: r.get(4)?,
                        pgid: r.get(5)?,
                        root: r.get(6)?,
                        verdict: r.get(7)?,
                        lease: r.get(8)?,
                        reason: r.get(9)?,
                        fork_observed: r.get::<_, i64>(10)? != 0,
                        residual_count: r.get(11)?,
                    })
                },
            )
            .map_err(|_| "Tier 1A 账本缺少指定代次".into())
    }

    pub(crate) fn latest_generation(&self) -> Result<Option<Tier1aRuntimeRow>> {
        match self.db.query_row(
            "SELECT generation, boot, pin, config_sha256, pid, pgid, root, verdict, lease, reason, fork_observed, residual_count
             FROM runtime ORDER BY generation DESC LIMIT 1",
            [],
            |r| {
                Ok(Tier1aRuntimeRow {
                    generation: r.get(0)?,
                    boot: r.get(1)?,
                    pin: r.get(2)?,
                    config_sha256: r.get(3)?,
                    pid: r.get(4)?,
                    pgid: r.get(5)?,
                    root: r.get(6)?,
                    verdict: r.get(7)?,
                    lease: r.get(8)?,
                    reason: r.get(9)?,
                    fork_observed: r.get::<_, i64>(10)? != 0,
                    residual_count: r.get(11)?,
                })
            },
        ) {
            Ok(row) => Ok(Some(row)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(err) => Err(err.into()),
        }
    }
}

/// Inert workspace folder-binding contract for Step 3 Mac host integration.
#[allow(dead_code)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct WorkspaceBindingContract {
    pub project_id: i64,
    pub canonical_path: PathBuf,
}

#[allow(dead_code)]
impl WorkspaceBindingContract {
    pub(crate) fn bind(project_id: i64, path: &Path) -> Result<Self> {
        if project_id <= 0 {
            return Err("无效项目编号".into());
        }
        Ok(Self {
            project_id,
            canonical_path: canonicalize_workspace(path)?,
        })
    }
}

/// Explicit product admission gate for Mac Tier 1A.
///
/// Unconditionally returns `DisabledPendingAuthB4` under authorization
/// `#32 8072494775`. Step 3 live wiring requires separate `AUTH-B4` PASS and
/// Human approval.
#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MacHostAdmissionStatus {
    DisabledPendingAuthB4,
    ReadyForStep3,
}

#[allow(dead_code)]
pub(crate) fn current_product_admission_status() -> MacHostAdmissionStatus {
    MacHostAdmissionStatus::DisabledPendingAuthB4
}

/// Inert contract separating the public Mac runtime seam from Codex-specific
/// adapters and future Step-3 Tauri IPC wiring.
#[allow(dead_code)]
pub(crate) trait MacEngineeringHostContract {
    fn admission_status(&self) -> MacHostAdmissionStatus {
        current_product_admission_status()
    }
    fn pick_and_bind_folder(&mut self, project_id: i64, path: &Path) -> Result<WorkspaceBindingContract>;
    fn check_disclosure_and_pin(&self, expected_pin_sha256: &str) -> Result<RiskAcceptanceRecord>;
    fn decide_approval(&mut self, request_id: &str, digest: &str, allow: bool) -> Result<()>;
    fn stop_and_observe(&mut self) -> Result<&'static str>;
    fn recover_after_reboot(&mut self, new_boot: &str, pin_sha256: &str, config_sha256: &str) -> Result<usize>;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let base = std::fs::canonicalize(std::env::temp_dir()).unwrap();
        let p = base.join(format!("libravion-tier1a-rt-{label}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&p).unwrap();
        let _ = fs::set_permissions(&p, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        p
    }

    #[test]
    fn tier1a_workspace_escape_contract() {
        let ws = unique_dir("ws");
        let outside = unique_dir("outside");
        let inside = ws.join("must-not-exist.flag");
        let resolved = ensure_path_within_workspace(&ws, &inside).unwrap();
        assert!(resolved.starts_with(fs::canonicalize(&ws).unwrap()));
        assert!(ensure_path_within_workspace(&ws, &outside.join("escape.txt")).is_err());
        assert!(ensure_path_within_workspace(&ws, Path::new("../escape.txt")).is_err());
        let _ = fs::remove_dir_all(&ws);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn tier1a_ledger_rejects_chat_only_domain_and_tracks_host_lost() {
        let root = unique_dir("domain");
        let forbidden = root.join("chat-only");
        fs::create_dir_all(&forbidden).unwrap();
        let _ = fs::set_permissions(&forbidden, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        assert!(Tier1aLedger::open(&forbidden, None).is_err());
        assert!(Tier1aLedger::open(&root, Some(&root)).is_err());

        let probe = root.join("tier1a-probe");
        let pin = "a".repeat(64);
        let cfg = "b".repeat(64);
        let boot1 = "11111111-1111-4111-8111-111111111111";
        let boot2 = "22222222-2222-4222-8222-222222222222";
        {
            let ledger = Tier1aLedger::open(&probe, Some(&forbidden)).unwrap();
            ledger
                .record_risk_acceptance(TIER1A_DISCLOSURE_VERSION, &pin, "local-user", &cfg)
                .unwrap();
            assert!(ledger.verify_risk_acceptance(TIER1A_DISCLOSURE_VERSION, &pin).is_ok());
            assert!(ledger.verify_risk_acceptance("other-v2", &pin).is_err());
            let gen = ledger.begin(boot1, &pin, &cfg).unwrap();
            ledger.mark_held(gen, 1234, 1234).unwrap();
        }
        // Reopening with a HELD row triggers HOST_LOST quarantine and blocks reuse until reboot.
        let ledger = Tier1aLedger::open(&probe, Some(&forbidden)).unwrap();
        let row = ledger.read_generation(1).unwrap();
        assert_eq!(row.lease, LEASE_QUARANTINED);
        assert_eq!(row.reason.as_deref(), Some("HOST_LOST"));
        assert!(ledger.idle().is_err());
        assert!(ledger.reconcile_verified_reboot(boot1, &pin, &cfg).is_err());
        assert_eq!(ledger.reconcile_verified_reboot(boot2, &pin, &cfg).unwrap(), 1);
        assert!(ledger.idle().is_ok());
        assert_eq!(ledger.read_generation(1).unwrap().lease, LEASE_RECOVERED);
        assert_eq!(
            current_product_admission_status(),
            MacHostAdmissionStatus::DisabledPendingAuthB4
        );
        let _ = fs::remove_dir_all(&root);
    }
}
