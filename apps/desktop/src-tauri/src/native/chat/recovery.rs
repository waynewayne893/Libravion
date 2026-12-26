//! Debug-only verified-reboot recovery entry.
//!
//! The ledger's existing `Ledger::reconcile` remains the only state transition.
//! This module adds a typed request, trusted boot/pin acquisition, target
//! checks, an idempotent no-op for a replayed successful recovery, and a
//! controlled command-line entry. It never starts Codex or exposes SQLite to
//! callers.
use super::*;
use crate::native::chat::h1_probe::build_scope;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RecoveryRequest {
    pub base: PathBuf,
    pub expected_generation: i64,
    pub expected_scope_sha256: String,
    pub expected_ledger_sha256: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub(super) struct RecoveryOutcome {
    pub outcome: &'static str,
    pub recovered_now: bool,
    pub already_recovered: bool,
    pub generation: i64,
    pub original_boot: String,
    pub verified_boot: String,
    pub lease_before: String,
    pub lease_after: String,
    pub reason: Option<String>,
    pub root: String,
    pub grp: String,
    pub descendants: String,
    pub pipes: i64,
    pub recovery_new_boot: Option<String>,
    pub request_count: i64,
    pub request_unknown: i64,
    pub ledger_sha256_before: String,
    pub ledger_sha256_after: String,
    pub scope_sha256: String,
    pub pin_sha256: String,
    pub stored_pin_sha256: String,
    pub pin_match: String,
    pub stored_device: Option<u64>,
    pub current_device: u64,
    pub current_volume_uuid: String,
    pub device_uniform: bool,
    pub device_entries: usize,
    pub historical_volume_uuid_verified: bool,
}

#[derive(Debug, Clone)]
struct RuntimeState {
    boot: String,
    lease: String,
    reason: Option<String>,
    root: String,
    grp: String,
    descendants: String,
    pipes: i64,
    scope: String,
    pin: String,
}

fn is_sha256_hex(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn sha256_hex(bytes: &[u8]) -> String {
    trust::hex(&Sha256::digest(bytes))
}

fn sha256_file(path: &Path) -> Result<String> {
    Ok(sha256_hex(&fs::read(path)?))
}

fn read_state(ledger: &Ledger, generation: i64) -> Result<RuntimeState> {
    match ledger.db.query_row(
        "SELECT boot,lease,reason,root,grp,descendants,pipes,scope,pin FROM runtime WHERE generation=?1",
        [generation],
        |r| {
            Ok(RuntimeState {
                boot: r.get(0)?,
                lease: r.get(1)?,
                reason: r.get(2)?,
                root: r.get(3)?,
                grp: r.get(4)?,
                descendants: r.get(5)?,
                pipes: r.get(6)?,
                scope: r.get(7)?,
                pin: r.get(8)?,
            })
        },
    ) {
        Ok(value) => Ok(value),
        Err(_) => Err("目标 ledger 缺少指定的 runtime 记录".into()),
    }
}

fn read_recovery_boot(ledger: &Ledger, generation: i64) -> Result<Option<String>> {
    match ledger
        .db
        .query_row("SELECT new_boot FROM recovery WHERE generation=?1", [generation], |r| r.get(0))
    {
        Ok(value) => Ok(Some(value)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(_) => Err("无法读取目标 ledger 的恢复记录".into()),
    }
}

fn read_approval_pin(ledger: &Ledger) -> Result<String> {
    match ledger
        .db
        .query_row("SELECT pin FROM approval WHERE id=1", [], |r| r.get(0))
    {
        Ok(value) => Ok(value),
        Err(_) => Err("目标 ledger 缺少 approval".into()),
    }
}

fn read_counts(ledger: &Ledger) -> Result<(i64, i64)> {
    let requests: i64 = ledger
        .db
        .query_row("SELECT COUNT(*) FROM request", [], |r| r.get(0))?;
    let unknown: i64 = ledger.db.query_row(
        "SELECT COUNT(*) FROM request WHERE business='UNKNOWN'",
        [],
        |r| r.get(0),
    )?;
    Ok((requests, unknown))
}

/// The production entry. There is no boot parameter: `boot()` reads the
/// current system boot session and `trust::inspect` reads the pinned runtime.
pub(super) fn recover_after_verified_reboot(request: &RecoveryRequest) -> Result<RecoveryOutcome> {
    let trusted_boot = boot()?;
    let (_, pin, audit) = trust::inspect(Path::new(trust::INSTALL))?;
    recover_with_trusted_values(request, &trusted_boot, &pin, &audit)
}

#[cfg(test)]
pub(super) fn recover_for_test(
    request: &RecoveryRequest,
    trusted_boot: &str,
    pin: &str,
) -> Result<RecoveryOutcome> {
    recover_with_trusted_values(
        request,
        trusted_boot,
        pin,
        &trust::DeviceAudit::default(),
    )
}

#[cfg(test)]
pub(super) fn recover_for_test_with_audit(
    request: &RecoveryRequest,
    trusted_boot: &str,
    pin: &str,
    audit: &trust::DeviceAudit,
) -> Result<RecoveryOutcome> {
    recover_with_trusted_values(request, trusted_boot, pin, audit)
}

/// Private core with only already-trusted boot and pin inputs. The CLI and
/// production entry above never accept either value from a caller.
fn recover_with_trusted_values(
    request: &RecoveryRequest,
    trusted_boot: &str,
    pin: &str,
    audit: &trust::DeviceAudit,
) -> Result<RecoveryOutcome> {
    if !valid_boot(trusted_boot) {
        return Err("缺少有效的系统启动代次".into());
    }
    if request.expected_generation <= 0 {
        return Err("目标 generation 无效".into());
    }
    if !is_sha256_hex(&request.expected_scope_sha256)
        || !is_sha256_hex(&request.expected_ledger_sha256)
    {
        return Err("目标 ledger 摘要格式无效".into());
    }

    let base = home::validate_path(&request.base, None)?;
    let ledger_path = base.join("chat-only/lease.sqlite3");
    let ledger_sha_before = sha256_file(&ledger_path)?;
    let mut ledger = Ledger::open(&base)?;
    let latest: i64 = ledger
        .db
        .query_row("SELECT COALESCE(MAX(generation),0) FROM runtime", [], |r| r.get(0))?;
    if latest != request.expected_generation {
        return Err("目标 ledger generation 不匹配".into());
    }
    let state_before = read_state(&ledger, latest)?;

    let home = home::ExclusiveHome::prepare(&base, None)?;
    let scope = build_scope(&base, &home)?;
    let scope_sha256 = sha256_hex(scope.as_bytes());
    if !scope_sha256.eq_ignore_ascii_case(&request.expected_scope_sha256) {
        return Err("目标 ledger scope 摘要不匹配".into());
    }
    if state_before.scope != scope {
        return Err("目标 ledger 保存的 scope 不匹配".into());
    }
    let approval_pin = read_approval_pin(&ledger)?;
    if approval_pin != state_before.pin {
        return Err("目标 ledger 运行时身份不匹配".into());
    }
    // The stored pin and the freshly verified pin are compared under the
    // frozen trust contract. Every rejection keeps the same wording so the
    // audit trail does not depend on the reason.
    let pin_match = trust::compare_pins(&approval_pin, pin)
        .map_err(|_| "目标 ledger 运行时身份不匹配".to_string())?;

    match state_before.lease.as_str() {
        "QUARANTINED" => {
            if state_before.boot.eq_ignore_ascii_case(trusted_boot) {
                return Err("未核验到新的系统代次".into());
            }
            if !ledger_sha_before.eq_ignore_ascii_case(&request.expected_ledger_sha256) {
                return Err("目标 ledger 文件摘要不匹配".into());
            }
            if read_recovery_boot(&ledger, latest)?.is_some() {
                return Err("QUARANTINED ledger 已有恢复记录，拒绝覆盖".into());
            }

            // Reuse the existing atomic transaction; do not edit SQLite here.
            // The stored pin is passed on so the exact equality guard inside
            // the ledger still matches the recorded row.
            ledger.reconcile(trusted_boot, &approval_pin, &scope)?;

            let state_after = read_state(&ledger, latest)?;
            let recorded_boot = read_recovery_boot(&ledger, latest)?;
            if state_after.lease != "RECOVERED_BY_VERIFIED_REBOOT"
                || recorded_boot.as_deref() != Some(trusted_boot)
            {
                return Err("恢复事务未产生目标审计状态".into());
            }
            if state_after.boot != state_before.boot
                || state_after.scope != state_before.scope
                || state_after.pin != state_before.pin
                || state_after.reason != state_before.reason
                || state_after.root != state_before.root
                || state_after.grp != state_before.grp
                || state_after.descendants != state_before.descendants
                || state_after.pipes != state_before.pipes
            {
                return Err("恢复事务改变了不允许修改的历史字段".into());
            }
            let (request_count, request_unknown) = read_counts(&ledger)?;
            let ledger_sha_after = sha256_file(&ledger_path)?;
            Ok(outcome(
                "recovered",
                true,
                false,
                latest,
                &state_before,
                &state_after,
                recorded_boot,
                request_count,
                request_unknown,
                &ledger_sha_before,
                &ledger_sha_after,
                &scope_sha256,
                pin,
                &approval_pin,
                &pin_match,
                audit,
            ))
        }
        "RECOVERED_BY_VERIFIED_REBOOT" => {
            let recorded_boot = read_recovery_boot(&ledger, latest)?
                .ok_or("已恢复 ledger 缺少 recovery 记录")?;
            if !recorded_boot.eq_ignore_ascii_case(trusted_boot) {
                return Err("ledger 已由不同 boot 恢复，拒绝重复处理".into());
            }
            if state_before.boot.eq_ignore_ascii_case(trusted_boot) {
                return Err("恢复记录与历史 boot 冲突".into());
            }
            let (request_count, request_unknown) = read_counts(&ledger)?;
            let ledger_sha_after = sha256_file(&ledger_path)?;
            Ok(outcome(
                "already_recovered",
                false,
                true,
                latest,
                &state_before,
                &state_before,
                Some(recorded_boot),
                request_count,
                request_unknown,
                &ledger_sha_before,
                &ledger_sha_after,
                &scope_sha256,
                pin,
                &approval_pin,
                &pin_match,
                audit,
            ))
        }
        _ => Err("目标 ledger 当前租约状态不允许恢复".into()),
    }
}

#[allow(clippy::too_many_arguments)]
fn outcome(
    label: &'static str,
    recovered_now: bool,
    already_recovered: bool,
    generation: i64,
    before: &RuntimeState,
    after: &RuntimeState,
    recovery_new_boot: Option<String>,
    request_count: i64,
    request_unknown: i64,
    ledger_sha256_before: &str,
    ledger_sha256_after: &str,
    scope_sha256: &str,
    pin: &str,
    stored_pin: &str,
    pin_match: &trust::PinMatch,
    audit: &trust::DeviceAudit,
) -> RecoveryOutcome {
    let (match_label, stored_device, historical_volume_uuid_verified) =
        match pin_match {
            trust::PinMatch::Identical => ("identical", None, true),
            trust::PinMatch::LegacyDeviceRenumbered { stored_dev, .. } => (
                "legacy-device-renumbering-compatibility",
                Some(*stored_dev),
                false,
            ),
        };
    RecoveryOutcome {
        outcome: label,
        recovered_now,
        already_recovered,
        generation,
        original_boot: before.boot.clone(),
        verified_boot: recovery_new_boot.clone().unwrap_or_default(),
        lease_before: before.lease.clone(),
        lease_after: after.lease.clone(),
        reason: before.reason.clone(),
        root: before.root.clone(),
        grp: before.grp.clone(),
        descendants: before.descendants.clone(),
        pipes: before.pipes,
        recovery_new_boot,
        request_count,
        request_unknown,
        ledger_sha256_before: ledger_sha256_before.to_owned(),
        ledger_sha256_after: ledger_sha256_after.to_owned(),
        scope_sha256: scope_sha256.to_owned(),
        pin_sha256: sha256_hex(pin.as_bytes()),
        stored_pin_sha256: sha256_hex(stored_pin.as_bytes()),
        pin_match: match_label.to_owned(),
        stored_device,
        current_device: audit.st_dev,
        current_volume_uuid: audit.volume_uuid.clone(),
        device_uniform: audit.uniform,
        device_entries: audit.entries,
        historical_volume_uuid_verified,
    }
}

#[derive(Debug, Clone)]
pub(super) struct RecoveryCli {
    pub request: RecoveryRequest,
    pub out: PathBuf,
}

pub(super) fn parse_cli_args(args: &[String]) -> Result<RecoveryCli> {
    if args.get(1).map(String::as_str) != Some("--recover") {
        return Err("恢复诊断入口必须以 --recover 开始".into());
    }
    let mut base: Option<PathBuf> = None;
    let mut expected_generation: Option<i64> = None;
    let mut expected_scope: Option<String> = None;
    let mut expected_ledger: Option<String> = None;
    let mut out: Option<PathBuf> = None;
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--base" => {
                i += 1;
                base = Some(PathBuf::from(args.get(i).ok_or("缺少 --base 参数值")?));
            }
            "--expected-generation" => {
                i += 1;
                expected_generation = Some(
                    args.get(i)
                        .ok_or("缺少 --expected-generation 参数值")?
                        .parse()
                        .map_err(|_| "--expected-generation 必须是整数")?,
                );
            }
            "--expected-scope-sha256" => {
                i += 1;
                expected_scope = Some(args.get(i).ok_or("缺少 --expected-scope-sha256 参数值")?.clone());
            }
            "--expected-ledger-sha256" => {
                i += 1;
                expected_ledger = Some(args.get(i).ok_or("缺少 --expected-ledger-sha256 参数值")?.clone());
            }
            "--out" => {
                i += 1;
                out = Some(PathBuf::from(args.get(i).ok_or("缺少 --out 参数值")?));
            }
            other => return Err(format!("未知或未授权参数：{other}").into()),
        }
        i += 1;
    }
    Ok(RecoveryCli {
        request: RecoveryRequest {
            base: base.ok_or("必须提供 --base <abs-path>")?,
            expected_generation: expected_generation.ok_or("必须提供 --expected-generation")?,
            expected_scope_sha256: expected_scope.ok_or("必须提供 --expected-scope-sha256")?,
            expected_ledger_sha256: expected_ledger.ok_or("必须提供 --expected-ledger-sha256")?,
        },
        out: out.ok_or("必须提供 --out <abs-path>")?,
    })
}

#[cfg(h1_handshake_probe)]
pub(crate) fn run_cli() -> Result<()> {
    use std::fs::OpenOptions;
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;

    let args: Vec<String> = std::env::args().collect();
    let cli = parse_cli_args(&args)?;
    if !cli.out.is_absolute() {
        return Err("RECOVERY --out 必须为绝对路径".into());
    }
    if fs::symlink_metadata(&cli.out).is_ok() {
        return Err("RECOVERY --out 已存在，拒绝覆盖".into());
    }
    let outcome = recover_after_verified_reboot(&cli.request)?;
    let bytes = serde_json::to_vec_pretty(&outcome)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(0x20000000 | 4)
        .open(&cli.out)?;
    file.write_all(&bytes)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    println!(
        "RECOVERY_PROBE_DONE outcome={} generation={} originalBoot={} verifiedBoot={} leaseBefore={} leaseAfter={} recoveryNewBoot={} requestUnknown={}",
        outcome.outcome,
        outcome.generation,
        outcome.original_boot,
        outcome.verified_boot,
        outcome.lease_before,
        outcome.lease_after,
        outcome.recovery_new_boot.as_deref().unwrap_or("none"),
        outcome.request_unknown,
    );
    Ok(())
}
